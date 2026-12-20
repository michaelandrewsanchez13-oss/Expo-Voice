import type { CharcoalMenu } from "../kitchen/menu.js";

export function renderPos(menu: CharcoalMenu): string {
  const foods = menu.items.filter((item) => item.course !== "drink");
  const buttons = foods
    .map((item) => `<button type="button" data-item="${escapeHtml(item.id)}">${escapeHtml(item.name)} <small>${escapeHtml(item.course)} · $${item.price}</small></button>`)
    .join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Toast simulator · Charcoal Bar</title>
  <style>
    body { margin: 0; font-family: "Avenir Next", "Segoe UI", sans-serif; background: #f4efe6; color: #24180f; }
    header, main { padding: 16px; }
    h1 { font-family: Palatino, Georgia, serif; font-weight: 500; margin: 0; }
    .banner { background: #9a4124; color: white; padding: 8px 12px; border-radius: 10px; display: inline-block; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; margin: 12px 0; }
    button { font: inherit; padding: 12px; border-radius: 10px; border: 1px solid #d9cbb8; background: white; }
    button.send { background: #9a4124; color: white; border: 0; }
    label { display: block; margin: 8px 0; }
    input, select { font: inherit; padding: 8px; width: 100%; max-width: 280px; }
    #ticket { white-space: pre-wrap; background: white; padding: 12px; border-radius: 10px; }
    a { color: #9a4124; }
    @media (max-width: 700px) { .grid { grid-template-columns: 1fr 1fr; } }
  </style>
</head>
<body>
  <header>
    <p class="banner">Toast simulator. Not connected to Toast.</p>
    <h1>Charcoal Bar order entry</h1>
    <p>Same menu as Elena and the pass. Dine-in checks are coursed: apps fire first, mains wait until the apps are cleared. <a href="/pass">Open the pass</a></p>
  </header>
  <main>
    <label>Table <input id="table" value="12" /></label>
    <label>Dining option
      <select id="option"><option value="DINE_IN">Dine in</option><option value="WALK_IN">Walk-in</option></select>
    </label>
    <label>Allergy note <input id="note" placeholder="sesame allergy" /></label>
    <div class="grid">${buttons}</div>
    <p id="list">Nothing selected.</p>
    <button class="send" id="send" type="button">Send to Expo</button>
    <h2>Toast-style JSON</h2>
    <pre id="ticket">{}</pre>
  </main>
  <script>
    const lines = [];
    const list = document.getElementById("list");
    const ticket = document.getElementById("ticket");
    function payload() {
      return {
        guid: "sim-" + Date.now(),
        source: "Toast simulator",
        diningOption: document.getElementById("option").value,
        table: { name: document.getElementById("table").value || "1" },
        checks: [{ selections: lines.map((line) => ({ item: { guid: line.id }, quantity: line.qty, modifiers: line.mod ? [{ displayName: line.mod }] : [], specialRequest: document.getElementById("note").value })) }]
      };
    }
    function paint() {
      list.textContent = lines.length ? lines.map((line) => line.qty + " " + line.id).join(", ") : "Nothing selected.";
      ticket.textContent = JSON.stringify(payload(), null, 2);
    }
    document.querySelectorAll("[data-item]").forEach((button) => {
      button.addEventListener("click", () => {
        const id = button.dataset.item;
        const found = lines.find((line) => line.id === id);
        if (found) found.qty += 1;
        else lines.push({ id, qty: 1, mod: "" });
        paint();
      });
    });
    document.getElementById("send").addEventListener("click", async () => {
      const body = payload();
      const res = await fetch("/api/pos/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) { list.textContent = json.error || "Could not send."; return; }
      lines.length = 0;
      paint();
      location.href = "/pass";
    });
    paint();
  </script>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
