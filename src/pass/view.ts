export function renderPass(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Expo pass · Charcoal Bar</title>
  <style>
    :root { color-scheme: dark; --bg: #120f0c; --card: #241c16; --ink: #f6efe4; --muted: #cbbba6; --green: #2f6b45; --amber: #8a5a12; --red: #8d2a1f; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--ink); font-family: "Avenir Next", "Segoe UI", sans-serif; }
    header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-end; padding: 18px 22px 8px; flex-wrap: wrap; }
    h1 { font-family: Palatino, Georgia, serif; font-weight: 500; margin: 0; font-size: 34px; }
    .stats { display: flex; gap: 18px; font-size: 22px; }
    .stats strong { font-variant-numeric: tabular-nums; }
    a { color: #f0c48a; }
    main { padding: 8px 18px 28px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
    article { background: var(--card); border-radius: 16px; padding: 14px 14px 10px; border-top: 8px solid var(--green); min-height: 180px; }
    article.amber { border-top-color: #e0a04a; }
    article.red { border-top-color: #e15a4a; background: #3a201b; }
    .top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .table { font-size: 28px; margin: 0; }
    .timer { font-variant-numeric: tabular-nums; font-size: 28px; }
    .meta { color: var(--muted); margin: 2px 0 8px; }
    ul { list-style: none; padding: 0; margin: 0; }
    li { display: flex; justify-content: space-between; gap: 8px; padding: 6px 0; border-top: 1px solid rgba(255,255,255,.08); }
    .allergy { color: #ffb4a8; font-weight: 700; }
    .hold { margin-top: 8px; color: #f0c48a; }
    .rail { margin-top: 18px; }
    .rail h2 { margin: 0 0 8px; font-size: 18px; }
    .chips { display: flex; gap: 8px; flex-wrap: wrap; }
    .chip { background: #2f6b45; border-radius: 999px; padding: 8px 12px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; margin: 8px 0 14px; }
    button { font: inherit; background: #9a4124; color: white; border: 0; border-radius: 999px; padding: 8px 12px; }
    @media (max-width: 700px) {
      h1 { font-size: 26px; }
      .stats, .timer, .table { font-size: 20px; }
      header { padding: 12px; }
    }
  </style>
</head>
<body>
  <header>
    <div>
      <div>Charcoal Bar · live pass</div>
      <h1>Expo</h1>
      <div><a href="/pos">POS simulator</a> · <a href="/earpiece">Earpieces</a> · <a href="/demo">Demo</a></div>
    </div>
    <div class="stats">
      <div>Open <strong id="open">0</strong></div>
      <div>Average <strong id="avg">0:00</strong></div>
      <div>Late <strong id="late">0</strong></div>
    </div>
  </header>
  <main>
    <div class="actions">
      <button type="button" id="clear4">Clear table 4 apps</button>
      <button type="button" id="hold12">Hold table 12, still on apps</button>
      <button type="button" id="verify">Chef verify pickup allergy</button>
    </div>
    <div id="board" class="grid"></div>
    <section class="rail">
      <h2>On the pass</h2>
      <div id="rail" class="chips"></div>
    </section>
  </main>
  <script>
    const board = document.getElementById("board");
    const rail = document.getElementById("rail");
    function clock(seconds) {
      const m = Math.floor(seconds / 60);
      const s = seconds % 60;
      return m + ":" + String(s).padStart(2, "0");
    }
    function title(ticket) {
      if (ticket.source === "takeout" || String(ticket.table).toLowerCase() === "pickup") return "Takeout" + (ticket.pickup ? " · " + ticket.pickup : "");
      return "Table " + ticket.table;
    }
    function paint(state) {
      document.getElementById("open").textContent = state.open;
      document.getElementById("avg").textContent = clock(state.averageSeconds);
      document.getElementById("late").textContent = state.late;
      board.innerHTML = state.tickets.map((ticket) => \`
        <article class="\${ticket.tone}">
          <div class="top"><h2 class="table">\${escapeHtml(title(ticket))}</h2><div class="timer">\${clock(ticket.elapsedSeconds)}</div></div>
          <p class="meta">#\${ticket.number} · \${escapeHtml(ticket.source)} · \${escapeHtml(ticket.courses)}\${ticket.held ? " · HOLD" : ""}\${ticket.allergyGate ? " · " + escapeHtml(ticket.allergyGate) : ""}</p>
          <ul>\${ticket.items.map((item) => \`<li><span class="\${item.allergy ? "allergy" : ""}">\${escapeHtml(item.name)} · \${escapeHtml(item.course)} · \${escapeHtml(item.station)}\${item.allergy ? " · ALLERGY " + escapeHtml(item.allergy) : ""}</span><span>\${escapeHtml(item.status)} · \${escapeHtml(item.cook)}</span></li>\`).join("")}</ul>
          \${ticket.holding ? \`<div class="hold">Holding: \${escapeHtml(ticket.holding)}</div>\` : ""}
        </article>\`).join("") || "<p>No open tickets. Send a coursed check from the POS simulator.</p>";
      rail.innerHTML = state.onPass.map((item) => \`<span class="chip">\${escapeHtml(item.table)} · \${escapeHtml(item.name)}</span>\`).join("") || "<span class='meta'>Pass is clear.</span>";
    }
    function escapeHtml(value) {
      return String(value).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
    }
    document.getElementById("clear4").addEventListener("click", () => fetch("/api/pass/clear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ table: "4", course: "app" }) }));
    document.getElementById("hold12").addEventListener("click", () => fetch("/api/pass/hold", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ table: "12", text: "Hold table 12, still on apps." }) }));
    document.getElementById("verify").addEventListener("click", () => fetch("/api/kitchen/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Verify allergy pickup" }) }));
    const source = new EventSource("/pass/stream");
    source.onmessage = (event) => paint(JSON.parse(event.data));
  </script>
</body>
</html>`;
}
