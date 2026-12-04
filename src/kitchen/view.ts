import type { Kitchen } from "./engine.js";
import { clockLabel } from "./engine.js";

export function renderKitchen(kitchen: Kitchen): string {
  const board = kitchen.snapshot();
  const columns = board.stations
    .map((station) => {
      const cards = [...station.cooking, ...station.queue]
        .map((plate) => {
          const minutes = Math.floor(plate.elapsed / 60);
          const hot = plate.elapsed >= 11 * 60 ? "hot" : plate.elapsed >= 8 * 60 ? "warm" : "";
          return `<article class="ticket ${hot}">
            <strong>Table ${escapeHtml(plate.table)}</strong>
            <span>${escapeHtml(plate.name)}</span>
            <em>${minutes}m${plate.allergy ? ` · ALLERGY ${escapeHtml(plate.allergy)}` : ""}${plate.vip ? " · VIP" : ""}${plate.refires ? " · refire" : ""}</em>
          </article>`;
        })
        .join("");
      return `<section><h2>${escapeHtml(station.name)}</h2><p>${station.busy}/${station.capacity} working</p>${cards || `<p class="empty">Clear</p>`}</section>`;
    })
    .join("");
  const tables = board.tables
    .map(
      (table) =>
        `<article class="pass"><strong>Table ${escapeHtml(table.label)}</strong>${table.allergy ? `<em>ALLERGY ${escapeHtml(table.allergy)}</em>` : ""}${table.vip ? "<em>VIP</em>" : ""}<ul>${table.plates
          .map((plate) => `<li>${escapeHtml(plate.name)} · ${Math.floor(plate.elapsed / 60)}m · ${escapeHtml(plate.status)}</li>`)
          .join("")}</ul></article>`,
    )
    .join("");
  const log = board.callouts
    .slice()
    .reverse()
    .map((callout) => `<li><time>${escapeHtml(clockLabel(callout.at))}</time> ${escapeHtml(callout.text)}</li>`)
    .join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Expo Kitchen · Charcoal Bar</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; background: #1a1612; color: #f4ecdf; font-family: "Avenir Next", "Segoe UI", sans-serif; }
    header, main { padding: 16px 18px; }
    a { color: #f0c48a; }
    h1 { font-family: Palatino, Georgia, serif; font-weight: 500; margin: 4px 0; }
    .row { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
    button { background: #9a4124; color: white; border: 0; border-radius: 999px; padding: 8px 12px; font: inherit; }
    .board { display: grid; grid-template-columns: repeat(6, minmax(160px, 1fr)); gap: 10px; }
    section { background: #241e18; border-radius: 12px; padding: 10px; min-height: 180px; }
    h2 { margin: 0 0 4px; font-size: 16px; }
    .ticket { display: flex; flex-direction: column; gap: 2px; background: #322920; border-radius: 8px; padding: 8px; margin-top: 8px; }
    .ticket.warm { outline: 1px solid #e0b15a; }
    .ticket.hot { background: #6b2a1c; }
    .ticket em, .empty, .pass em { color: #d9cbb8; font-style: normal; font-size: 12px; }
    .pass { background: #241e18; border-radius: 12px; padding: 10px; }
    .log { max-height: 280px; overflow: auto; padding-left: 18px; }
    time { color: #e0b15a; }
    @media (max-width: 900px) { .board { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <header>
    <div class="row">
      <div>
        <div>Expo Kitchen · Charcoal Bar</div>
        <h1>Pass ${escapeHtml(board.clock)}</h1>
        <p>Voice hook: ${board.voiceEnabled ? "on" : "off"}, placeholder ${escapeHtml(board.voice)}. Spoken callouts wait for a real TTS voice.</p>
      </div>
      <form method="post" action="/api/kitchen/sample"><button type="submit">Load peak rush</button></form>
      <form method="post" action="/api/kitchen/tick"><button type="submit">Advance 1 minute</button></form>
      <a href="/">Owner desk</a>
    </div>
  </header>
  <main>
    <div class="board">${columns}</div>
    <h2>Open tables</h2>
    <div class="board">${tables || `<p class="empty">No tickets on the pass.</p>`}</div>
    <h2>Callouts</h2>
    <ul class="log">${log || "<li>Quiet.</li>"}</ul>
  </main>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
