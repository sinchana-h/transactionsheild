(function () {
  "use strict";
  const { Engine, makeJob, advance, stress } = window.LedgerLock;
  const $ = (id) => document.getElementById(id);

  const SCENARIOS = {
    bank: { a: "Account A", b: "Account B", actor: "Teller", verb: "withdraws", rule: "Shared credit limit: A + B must stay at or above 0",
            fmt: (v) => (v < 0 ? "-$" : "$") + Math.abs(v) },
    stock: { a: "East warehouse", b: "West warehouse", actor: "Order", verb: "ships", rule: "Total stock: East + West must stay at or above 0",
             fmt: (v) => v + " units" }
  };
  const MODES = {
    RC: "Read Committed",
    SI: "Snapshot Isolation",
    SSI: "Serializable"
  };
  const MODE_NOTE = {
    RC: "Every read sees the latest committed value. Nothing is checked at commit.",
    SI: "Reads come from a fixed snapshot. Only write-write conflicts are caught, so two writes to different rows both succeed.",
    SSI: "Snapshot reads plus a check at commit: if anything this transaction read has changed, it aborts and retries."
  };

  let sc = SCENARIOS.bank, mode = "SSI", demo = null, timer = null;

  function name(k) { return k === "A" ? sc.a : sc.b; }

  function resetDemo() {
    clearInterval(timer); timer = null;
    demo = {
      e: new Engine({ A: 60, B: 60 }),
      jobs: [makeJob("A", "B", 100), makeJob("B", "A", 100)],
      order: [0, 1, 0, 1, 0, 1, 0, 1], i: 0, t: 0, done: false, n: {}
    };
    renderStatic(); renderLedger();
    $("timeline").innerHTML = "";
    $("verdict").className = "verdict"; $("verdict").textContent = "Press Run both transactions, or Step through one action at a time.";
    $("stepBtn").disabled = false; $("runBtn").disabled = false;
  }

  function renderStatic() {
    $("rule").textContent = sc.rule;
    $("modeNote").textContent = MODE_NOTE[mode];
    $("h0").textContent = sc.actor + " 1: " + sc.verb + " 100 from " + sc.a;
    $("h1").textContent = sc.actor + " 2: " + sc.verb + " 100 from " + sc.b;
  }

  function renderLedger() {
    const a = demo.e.value("A"), b = demo.e.value("B"), sum = a + b;
    setNum($("balA"), sc.fmt(a)); setNum($("balB"), sc.fmt(b));
    $("lblA").textContent = sc.a; $("lblB").textContent = sc.b;
    setNum($("sum"), sc.fmt(sum));
    const g = $("gauge"), w = Math.min(Math.abs(sum) / 120, 1) * 50;
    g.style.left = (sum < 0 ? 50 - w : 50) + "%"; g.style.width = w + "%";
    $("balA").className = a < 0 ? "neg" : ""; $("balB").className = b < 0 ? "neg" : "";
    $("sumBox").className = "card hero " + (sum < 0 ? "bad" : "ok");
    setNum($("stCommit"), String(demo.n.commit || 0)); setNum($("stAbort"), String(demo.n.abort || 0));
    setNum($("stDecl"), String(demo.n.decline || 0)); setNum($("stVer"), String(demo.e.clock));
    $("sumState").textContent = sum < 0 ? "Rule broken" : "Rule holds";
  }

  function setNum(el, text) {
    if (el.textContent === text) return;
    el.textContent = text;
    el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop");
  }

  function addEvent(lane, ev) {
    const li = document.createElement("li");
    li.className = ev.kind + " L" + lane;
    demo.n[ev.kind] = (demo.n[ev.kind] || 0) + 1;
    const tick = document.createElement("span"); tick.className = "tick"; tick.textContent = ++demo.t;
    const card = document.createElement("span"); card.className = "ev";
    const tag = document.createElement("b"); tag.textContent = ev.text.split(" ")[0];
    const rest = document.createElement("span"); rest.textContent = ev.text.slice(tag.textContent.length);
    card.appendChild(tag); card.appendChild(rest);
    li.appendChild(tick); li.appendChild(card);
    $("timeline").appendChild(li);
    li.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function finish() {
    demo.done = true;
    $("stepBtn").disabled = true; $("runBtn").disabled = true;
    clearInterval(timer); timer = null;
    const sum = demo.e.value("A") + demo.e.value("B");
    const v = $("verdict");
    if (sum < 0) {
      v.className = "verdict bad";
      v.textContent = "Write skew: both transactions saw a total of 120 and each wrote a different row, so the total is now " + sc.fmt(sum) + ". The rule was broken and no error was raised.";
    } else {
      v.className = "verdict ok";
      v.textContent = "Rule held. The conflicting transaction was stopped at commit and retried against fresh data, so the second request was declined. The final total is " + sc.fmt(sum) + ".";
    }
    renderLedger();
  }

  function stepDemo() {
    if (!demo || demo.done) return;
    if (demo.i < demo.order.length) {
      const idx = demo.order[demo.i++];
      addEvent(idx, advance(demo.e, demo.jobs[idx], mode));
      renderLedger();
      if (demo.i < demo.order.length) return;
    }
    // After the interleaved run, retry any aborted transaction on its own.
    demo.jobs.forEach((j, idx) => {
      if (j.status === "aborted") {
        const r = makeJob(j.mine, j.other, j.amt, 1);
        let ev;
        addEvent(idx, { kind: "retry", text: "RETRY with a new snapshot" });
        while (r.step !== 9) { ev = advance(demo.e, r, mode); addEvent(idx, ev); }
      }
    });
    finish();
  }

  function runDemo() {
    if (timer || !demo || demo.done) return;
    $("runBtn").disabled = true;
    timer = setInterval(stepDemo, 650);
  }

  /* ---- Stress test ---- */
  function runStress() {
    const cfg = { pairs: +$("pairs").value, conc: +$("conc").value, n: +$("txs").value };
    const seed = Math.floor(Math.random() * 1e9);
    const out = $("results"); out.innerHTML = "";
    Object.keys(MODES).forEach((m) => {
      const s = stress(m, cfg, seed);
      const pct = Math.round((s.violations / s.pairs) * 100);
      const card = document.createElement("div");
      card.className = "res " + (s.violations ? "bad" : "ok");
      card.innerHTML =
        "<span class='badge'></span><h3></h3><p class='big'></p><div class='bar'><i></i></div><dl></dl>";
      card.querySelector("h3").textContent = MODES[m];
      card.querySelector(".badge").textContent = s.violations ? "Corrupts data" : "Safe";
      card.querySelector(".big").textContent = s.violations + " of " + s.pairs + " ledgers corrupted";
      card.querySelector(".bar i").style.width = pct + "%";
      const rows = [["Committed", s.committed], ["Declined (correctly)", s.declined], ["Aborted and retried", s.aborts],
                    ["Money out beyond the limit", sc.fmt(s.overdraft)]];
      card.querySelector("dl").innerHTML = rows.map((r) => "<dt>" + r[0] + "</dt><dd>" + r[1] + "</dd>").join("");
      out.appendChild(card);
    });
    $("stressNote").textContent = "Same random workload for all three modes (seed " + seed + "). Each ledger pair starts at 60 + 60 and must never drop below 0 in total.";
  }

  function bindSeg(id, cb) {
    const box = $(id);
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      box.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b ? "true" : "false"));
      cb(b.dataset.v);
    });
  }

  bindSeg("modeSeg", (v) => { mode = v; resetDemo(); });
  bindSeg("scSeg", (v) => { sc = SCENARIOS[v]; resetDemo(); $("results").innerHTML = ""; $("stressNote").textContent = ""; });
  $("stepBtn").addEventListener("click", stepDemo);
  $("runBtn").addEventListener("click", runDemo);
  $("resetBtn").addEventListener("click", resetDemo);
  $("stressBtn").addEventListener("click", runStress);
  ["pairs", "conc", "txs"].forEach((id) => $(id).addEventListener("input", () => { $(id + "V").textContent = $(id).value; }));

  resetDemo();
  runStress();
})();
