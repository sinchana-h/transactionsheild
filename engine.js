/* LedgerLock: a tiny in-memory MVCC transaction engine.
   Isolation modes:
   RC  - Read Committed: every read sees the latest committed value, no commit checks.
   SI  - Snapshot Isolation: reads come from the start snapshot, first-committer-wins on write-write conflicts.
         Prevents dirty reads and lost updates, but still allows write skew.
   SSI - Serializable: SI plus read-set validation at commit. If anything this transaction read
         was changed by a transaction that committed after our snapshot, we abort. This removes write skew. */
(function (g) {
  "use strict";

  class Engine {
    constructor(initial) {
      this.clock = 0;
      this.nextId = 1;
      this.store = new Map();
      for (const k of Object.keys(initial)) this.store.set(k, [{ v: initial[k], ts: 0 }]);
    }
    latest(k) { const a = this.store.get(k); return a[a.length - 1]; }
    atSnapshot(k, ts) {
      const a = this.store.get(k);
      for (let i = a.length - 1; i >= 0; i--) if (a[i].ts <= ts) return a[i];
      return a[0];
    }
    value(k) { return this.latest(k).v; }
    begin(mode) {
      return { id: this.nextId++, mode, start: this.clock, reads: new Set(), writes: new Map() };
    }
    read(t, k) {
      if (t.writes.has(k)) return t.writes.get(k);
      t.reads.add(k);
      return (t.mode === "RC" ? this.latest(k) : this.atSnapshot(k, t.start)).v;
    }
    write(t, k, v) { t.writes.set(k, v); }
    commit(t) {
      if (t.mode !== "RC") {
        for (const k of t.writes.keys())
          if (this.latest(k).ts > t.start) return { ok: false, reason: "write-write conflict on " + k };
      }
      if (t.mode === "SSI") {
        for (const k of t.reads)
          if (this.latest(k).ts > t.start) return { ok: false, reason: "value read earlier (" + k + ") changed before commit" };
      }
      const ts = ++this.clock;
      for (const [k, v] of t.writes) this.store.get(k).push({ v, ts });
      return { ok: true, ts };
    }
  }

  /* A "job" is: withdraw/ship `amt` from `mine`, allowed only while mine + other stays >= 0.
     It runs as 5 separate steps so a scheduler can interleave jobs. step 9 = finished. */
  function makeJob(mine, other, amt, tries) {
    return { mine, other, amt, step: 0, tries: tries || 0, tx: null, mv: 0, ov: 0, status: "running" };
  }

  function advance(e, j, mode) {
    switch (j.step) {
      case 0:
        j.tx = e.begin(mode); j.step = 1;
        return { kind: "begin", text: "BEGIN, snapshot at version " + j.tx.start };
      case 1:
        j.mv = e.read(j.tx, j.mine); j.step = 2;
        return { kind: "read", text: "READ " + j.mine + " = " + j.mv };
      case 2:
        j.ov = e.read(j.tx, j.other); j.step = 3;
        return { kind: "read", text: "READ " + j.other + " = " + j.ov };
      case 3: {
        const total = j.mv + j.ov;
        if (total - j.amt < 0) {
          j.step = 9; j.status = "declined";
          return { kind: "decline", text: "CHECK " + total + " - " + j.amt + " < 0, so DECLINED" };
        }
        e.write(j.tx, j.mine, j.mv - j.amt); j.step = 4;
        return { kind: "write", text: "CHECK " + total + " - " + j.amt + " >= 0, so WRITE " + j.mine + " = " + (j.mv - j.amt) };
      }
      case 4: {
        const r = e.commit(j.tx);
        j.step = 9;
        if (r.ok) { j.status = "committed"; return { kind: "commit", text: "COMMIT at version " + r.ts }; }
        j.status = "aborted";
        return { kind: "abort", text: "ABORT: " + r.reason };
      }
      default:
        return { kind: "begin", text: "" };
    }
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Randomly interleave many jobs over many account pairs, retry aborted jobs up to 5 times. */
  function stress(mode, cfg, seed) {
    const rnd = mulberry32(seed);
    const init = {};
    for (let i = 0; i < cfg.pairs; i++) { init["A" + i] = 60; init["B" + i] = 60; }
    const e = new Engine(init);
    const queue = [];
    for (let i = 0; i < cfg.n; i++) {
      const p = Math.floor(rnd() * cfg.pairs), flip = rnd() < 0.5;
      queue.push(makeJob((flip ? "A" : "B") + p, (flip ? "B" : "A") + p, 50 + Math.floor(rnd() * 51), 0));
    }
    const live = [];
    const s = { committed: 0, declined: 0, aborts: 0, gaveUp: 0 };
    while (queue.length || live.length) {
      while (live.length < cfg.conc && queue.length) live.push(queue.shift());
      const idx = Math.floor(rnd() * live.length), j = live[idx];
      advance(e, j, mode);
      if (j.step === 9) {
        live.splice(idx, 1);
        if (j.status === "committed") s.committed++;
        else if (j.status === "declined") s.declined++;
        else {
          s.aborts++;
          if (j.tries < 5) queue.push(makeJob(j.mine, j.other, j.amt, j.tries + 1)); else s.gaveUp++;
        }
      }
    }
    let bad = 0, overdraft = 0;
    for (let i = 0; i < cfg.pairs; i++) {
      const sum = e.value("A" + i) + e.value("B" + i);
      if (sum < 0) { bad++; overdraft += -sum; }
    }
    s.violations = bad; s.overdraft = overdraft; s.pairs = cfg.pairs;
    return s;
  }

  g.LedgerLock = { Engine, makeJob, advance, stress };
})(window);
