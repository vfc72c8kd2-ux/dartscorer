/*
 * Offline-Puffer für den Scorer.
 *
 * Jede Eingabe (Aufnahme oder Undo) landet zuerst als "Operation" im
 * localStorage und wird dann der Reihe nach an den Server geschickt.
 * Der angezeigte Spielstand = letzter Server-Stand + noch offene Operationen,
 * berechnet mit derselben Spiellogik wie auf dem Server (shared/game.js).
 *
 * - Jede Aufnahme trägt eine Geräte-ID (client_id): wird sie nach einem
 *   Verbindungsabbruch doppelt gesendet, ignoriert der Server die Wiederholung.
 * - Jede Aufnahme trägt die zuletzt bekannte Server-Aufnahme (base): hat
 *   jemand anderes das Spiel inzwischen verändert, meldet der Server 409.
 * - Netzwerkfehler, 5xx, 401 (Login abgelaufen) und 429 → später erneut versuchen.
 *   Andere Fehler (z. B. Konflikt) → offene Eingaben dieses Spiels verwerfen
 *   und den Server-Stand übernehmen.
 */
'use strict';

const Outbox = (() => {
  const KEY = 'dm_outbox_v1';
  const listeners = new Set();
  let store = load();          // { [matchId]: { server: Match, ops: Op[], touched: number } }
  let flushing = false;
  let retryTimer = null;
  let retryDelay = 1000;
  let inflight = null;         // gerade gesendete Operation (darf lokal nicht entfernt werden)
  let status = { online: navigator.onLine, authRequired: false, lastError: null };

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  }
  function save() {
    // Alte Einträge ohne offene Operationen aufräumen (max. 15 behalten)
    const ids = Object.keys(store).sort((a, b) => store[b].touched - store[a].touched);
    ids.slice(15).forEach((id) => { if (!store[id].ops.length) delete store[id]; });
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* Speicher voll/gesperrt */ }
  }
  // Zähler je Spiel: steigt bei jeder Eingabe und jeder Antwort auf eine Eingabe (siehe setServer)
  const revs = {};
  const bump = (id) => { revs[id] = (revs[id] || 0) + 1; };
  const rev = (id) => revs[id] || 0;
  function emit(matchId, info) { listeners.forEach((fn) => fn(matchId, info)); }

  function uid() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  const lastServerId = (m) => (m.visits.length ? m.visits[m.visits.length - 1].id : 0);

  /**
   * Server-Stand übernehmen (nur wenn nichts mehr offen ist, sonst würde er Eingaben überdecken).
   * since: Zähler rev(id) vor der Anfrage. Wurde seitdem etwas eingegeben, ist die Antwort veraltet und wird
   * verworfen – sonst spränge der Stand bei langsamem WLAN zurück und die nächste Aufnahme ginge verloren.
   */
  function setServer(match, { since } = {}) {
    const e = store[match.id];
    if (e && e.ops.length) return false;
    if (e && since !== undefined && since !== rev(match.id)) return false;
    // Vorhandenen Eintrag behalten: Die laufende Übertragung (flush) arbeitet mit demselben Objekt
    if (e) { e.server = match; e.touched = Date.now(); } else store[match.id] = { server: match, ops: [], touched: Date.now() };
    save();
    return true;
  }

  function entry(matchId) { return store[matchId] || null; }

  const sameVisit = (v, ref) => (ref.client_id ? v.client_id === ref.client_id : v.id === ref.visit_id);

  /** Lokaler Stand: Server-Aufnahmen + offene Operationen. */
  function view(matchId) {
    const e = store[matchId];
    if (!e) return null;
    const m = e.server;
    const visits = m.visits.map((v) => ({ ...v }));
    for (const op of e.ops) {
      if (op.type === 'visit') {
        const st = Game.computeState(m, visits);
        try {
          const v = Game.buildVisit(m, st, op);
          visits.push({ ...v, id: null, client_id: op.client_id, pending: true });
        } catch { /* ungültig geworden – Server entscheidet */ }
      } else if (op.type === 'undo') {
        visits.pop();
      } else if (op.type === 'edit') {
        const i = visits.findIndex((v) => sameVisit(v, op));
        try { Object.assign(visits[i], Game.editVisit(m, visits, i, op.score)); } catch { /* Server entscheidet */ }
      }
    }
    return { ...m, visits, state: Game.computeState(m, visits), pending: e.ops.length };
  }

  function addVisit(matchId, score, darts, extra = {}) {
    const e = store[matchId];
    const op = { type: 'visit', client_id: uid(), score, darts: darts ?? null, ...extra };
    e.ops.push(op);
    bump(matchId);
    e.touched = Date.now();
    save();
    emit(matchId);
    flush();
    return op.client_id;
  }

  /** Checkout als Bull-Finish markieren – noch nicht gesendet: direkt an der Aufnahme, sonst eigene Operation. */
  function flagBull(matchId, clientId) {
    const e = store[matchId];
    if (!e) return;
    const pending = e.ops.find((o) => o.type === 'visit' && o.client_id === clientId);
    if (pending && pending !== inflight) pending.bull_finish = 1;
    else e.ops.push({ type: 'flag', client_id: clientId, bull_finish: 1 });
    e.touched = Date.now();
    save();
    flush();
  }

  /** Doppel: Werfer einer Aufnahme festlegen – noch nicht gesendet: direkt an der Aufnahme, sonst eigene Operation. */
  function setThrower(matchId, clientId, playerId) {
    const e = store[matchId];
    if (!e) return;
    const pending = e.ops.find((o) => o.type === 'visit' && o.client_id === clientId);
    if (pending && pending !== inflight) pending.thrower = playerId;
    else e.ops.push({ type: 'thrower', client_id: clientId, player_id: playerId });
    e.touched = Date.now();
    save();
    flush();
  }

  /** Ältere Aufnahme im laufenden Leg korrigieren; ref = { client_id, id } der Aufnahme. Wirft, wenn es nicht passt. */
  function edit(matchId, ref, score) {
    const e = store[matchId];
    const v = view(matchId);
    const op = { type: 'edit', client_id: ref.client_id || null, visit_id: ref.id, score: Number(score) };
    Game.editVisit(e.server, v.visits, v.visits.findIndex((x) => sameVisit(x, op)), score);
    e.ops.push(op);
    bump(matchId);
    e.touched = Date.now();
    save();
    emit(matchId);
    flush();
  }

  function undo(matchId) {
    const e = store[matchId];
    const v = view(matchId);
    const last = v.visits[v.visits.length - 1];
    if (!last) throw new Error('Keine Aufnahme zum Rückgängigmachen.');
    const lastOp = e.ops[e.ops.length - 1];
    if (last.pending && lastOp && lastOp.type === 'visit' && lastOp.client_id === last.client_id && lastOp !== inflight) {
      e.ops.pop(); // noch nicht gesendet → einfach entfernen
    } else {
      e.ops.push({ type: 'undo', expect: last.id, expect_client: last.client_id || null });
    }
    bump(matchId);
    e.touched = Date.now();
    save();
    emit(matchId);
    flush();
  }

  /** Spiel abgebrochen: noch nicht gesendete Eingaben verwerfen und den Eintrag entfernen. */
  function discard(matchId) {
    const e = store[matchId];
    if (!e) return;
    e.ops = e.ops.filter((o) => o === inflight);
    if (!e.ops.length) delete store[matchId];
    save();
  }

  function pendingCount() {
    return Object.values(store).reduce((n, e) => n + e.ops.length, 0);
  }

  async function request(method, url, body) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    let res;
    try {
      res = await fetch(url, {
        method, signal: ctrl.signal,
        headers: { 'X-DM': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      const e = new Error('Keine Verbindung zum Server.');
      e.network = true;
      throw e;
    } finally { clearTimeout(t); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || `Fehler ${res.status}`); e.status = res.status; throw e; }
    return data;
  }

  const retryable = (e) => e.network || e.status >= 500 || e.status === 401 || e.status === 429 || e.status === 403 && /Ungültige Anfrage/.test(e.message);

  async function flush() {
    if (flushing) return;
    flushing = true;
    clearTimeout(retryTimer);
    try {
      for (const id of Object.keys(store)) {
        const e = store[id];
        while (e.ops.length) {
          const op = e.ops[0];
          inflight = op;
          try {
            let m;
            if (op.type === 'visit') {
              m = await request('POST', `/api/games/${id}/visits`, { score: op.score, darts: op.darts, bust: op.bust, bull: op.bull, winner: op.winner, bull_finish: op.bull_finish, thrower: op.thrower, client_id: op.client_id, base: lastServerId(e.server) });
            } else if (op.type === 'flag') {
              m = await request('PUT', `/api/games/${id}/bullfinish`, { client_id: op.client_id, value: 1 });
            } else if (op.type === 'thrower') {
              m = await request('PUT', `/api/games/${id}/thrower`, { client_id: op.client_id, player_id: op.player_id });
            } else if (op.type === 'edit') {
              m = await request('PUT', `/api/games/${id}/visits`, { client_id: op.client_id, visit_id: op.visit_id, score: op.score });
            } else {
              const qs = new URLSearchParams();
              if (op.expect_client) qs.set('expect_client', op.expect_client);
              else if (op.expect != null) qs.set('expect', op.expect);
              m = await request('DELETE', `/api/games/${id}/visits/last?${qs}`);
            }
            if (e.ops[0] === op) e.ops.shift();
            bump(id);
            e.server = m;
            e.touched = Date.now();
            save();
            setStatus({ online: true, authRequired: false, lastError: null });
            retryDelay = 1000;
            emit(Number(id));
          } catch (err) {
            if (retryable(err)) {
              setStatus({ online: !err.network, authRequired: err.status === 401, lastError: err.message });
              scheduleRetry();
              return;
            }
            // Konflikt / ungültig: offene Eingaben dieses Spiels verwerfen
            const dropped = e.ops.length;
            e.ops = [];
            bump(id);
            try { e.server = await request('GET', `/api/games/${id}`); } catch { /* später */ }
            save();
            emit(Number(id), { conflict: err.message, dropped });
          } finally {
            inflight = null;
          }
        }
      }
    } finally {
      flushing = false;
    }
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(flush, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 15000);
  }

  function setStatus(s) {
    const changed = JSON.stringify(s) !== JSON.stringify(status);
    status = s;
    if (changed) emit(null);
  }

  window.addEventListener('online', () => { retryDelay = 1000; flush(); });
  window.addEventListener('offline', () => setStatus({ ...status, online: false }));
  window.addEventListener('beforeunload', (ev) => { if (pendingCount()) { ev.preventDefault(); ev.returnValue = ''; } });
  // Beim Laden: Reste aus einer früheren Sitzung übertragen
  setTimeout(flush, 0);

  return {
    view, entry, rev, setServer, addVisit, edit, undo, flagBull, setThrower, discard, flush, pendingCount,
    get status() { return status; },
    retryNow() { retryDelay = 1000; flush(); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    _reset() { store = {}; save(); },
  };
})();
