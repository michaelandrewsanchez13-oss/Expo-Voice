import type { EarpieceHub } from "./hub.js";
import { EAR_ROLES, type EarRole } from "./roles.js";

export function renderEarpiece(hub: EarpieceHub, focus: EarRole | "all" = "all"): string {
  const onLine = new Set<string>(hub.kitchen.menu.stations.map((station) => station.id));
  const visible = EAR_ROLES.filter((role) => role === "pass" || role === "sous" || role === "exec" || onLine.has(role));
  const roles = focus === "all" ? visible : [focus];
  const columns = roles
    .map((role) => {
      const name = hub.plan.assignments[role];
      return `<section data-role="${role}">
        <h2>${escapeHtml(title(role))}</h2>
        <p>${escapeHtml(name)} · one earbud</p>
        <ol class="log"></ol>
        <form data-say="${role}">
          <input name="text" placeholder="heard" aria-label="Say to ${escapeHtml(role)}" />
          <button type="submit">Send</button>
          <button type="button" data-mic="${role}">Talk</button>
        </form>
      </section>`;
    })
    .join("");
  const checks = visible.map((role) => `<label><input type="checkbox" name="to" value="${role}" /> ${escapeHtml(title(role))}</label>`).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Expo earpiece · Charcoal Bar</title>
  <style>
    :root { color-scheme: dark; }
    body { margin: 0; background: #14110e; color: #f3ecdf; font-family: "Avenir Next", "Segoe UI", sans-serif; }
    header, main { padding: 14px 16px; }
    h1 { font-family: Palatino, Georgia, serif; font-weight: 500; margin: 0; }
    a { color: #f0c48a; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    button { background: #9a4124; color: white; border: 0; border-radius: 999px; padding: 8px 12px; font: inherit; }
    .board { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    section, .chef { background: #241e18; border-radius: 12px; padding: 10px; }
    h2 { margin: 0; font-size: 16px; }
    .log { list-style: none; padding: 0; margin: 8px 0; min-height: 120px; max-height: 280px; overflow: auto; }
    .log li { background: #322920; border-radius: 8px; padding: 6px 8px; margin-top: 6px; }
    .log .you { color: #e0b15a; }
    input[type="text"], form input { width: 100%; box-sizing: border-box; margin: 6px 0; padding: 8px; border-radius: 8px; border: 0; background: #1a1612; color: inherit; }
    .checks { display: flex; gap: 8px; flex-wrap: wrap; font-size: 13px; }
    .note { color: #d9cbb8; font-size: 14px; }
    @media (max-width: 700px) { .board { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <header>
    <div class="row">
      <div>
        <div>Expo · the voice of the restaurant</div>
        <h1>${focus === "all" ? "Every earpiece" : escapeHtml(title(focus))}</h1>
        <p class="note">Female voice, ${escapeHtml(hub.voiceName)}. One earbud. The other ear stays open for the person beside you. Twilio is used when a number is connected. This page speaks in the browser until then.</p>
      </div>
      <form method="post" action="/api/earpiece/peak"><button type="submit">Play the peak</button></form>
      <form method="post" action="/api/earpiece/lineup"><button type="submit">Read line-up</button></form>
      <a href="/earpiece">All stations</a>
      <a href="/kitchen">Pass</a>
    </div>
  </header>
  <main>
    <div class="board">${columns}</div>
    ${
      focus === "all"
        ? `<section class="chef">
      <h2>Chef channel</h2>
      <p class="note">Push to talk, or type. It is spoken only to the stations you check. Check none and it goes to everyone.</p>
      <form id="chef">
        <div class="checks">${checks}</div>
        <input type="text" name="text" placeholder="Hold table 12, still on apps" />
        <button type="submit">Speak to those stations</button>
        <button type="button" id="chef-mic">Push to talk</button>
      </form>
      <form id="dial" class="row">
        <input type="text" name="to" placeholder="+17605550100" />
        <select name="station">${visible.map((role) => `<option value="${role}">${escapeHtml(title(role))}</option>`).join("")}</select>
        <button type="submit">Call this earpiece</button>
      </form>
      <p id="dial-note" class="note"></p>
    </section>`
        : ""
    }
  </main>
  <script>
    const focus = ${JSON.stringify(focus)};
    const roles = ${JSON.stringify(roles)};
    const spoken = {};
    const queue = [];
    let talking = false;
    function voice() {
      const all = speechSynthesis.getVoices();
      return all.find((item) => /female|samantha|victoria|zira|fiona|google uk english female/i.test(item.name)) || all.find((item) => item.lang && item.lang.startsWith("en")) || null;
    }
    function pump() {
      if (talking || !queue.length) return;
      talking = true;
      const line = queue.shift();
      const utter = new SpeechSynthesisUtterance(line);
      const picked = voice();
      if (picked) utter.voice = picked;
      utter.onend = () => { talking = false; pump(); };
      utter.onerror = () => { talking = false; pump(); };
      speechSynthesis.speak(utter);
    }
    async function refresh() {
      const state = await fetch("/api/earpiece/state").then((res) => res.json());
      for (const role of roles) {
        const list = state.logs[role] || [];
        const box = document.querySelector('[data-role="' + role + '"] .log');
        if (!box) continue;
        box.innerHTML = list.slice(-12).map((line) => '<li class="' + (line.kind === "reply" ? "you" : "") + '">' + line.text.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch])) + "</li>").join("");
        const seen = spoken[role] ?? list.length;
        for (let index = seen; index < list.length; index += 1) {
          if (list[index].kind !== "reply") queue.push((focus === "all" ? role + ". " : "") + list[index].text);
        }
        spoken[role] = list.length;
      }
      pump();
    }
    function listen(handler) {
      const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Rec) { handler(""); return; }
      const rec = new Rec();
      rec.lang = "en-US";
      rec.onresult = (event) => handler(event.results[0][0].transcript || "");
      rec.start();
    }
    document.querySelectorAll("form[data-say]").forEach((form) => {
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const text = new FormData(form).get("text");
        if (!text) return;
        await fetch("/api/earpiece/hear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: form.dataset.say, text }) });
        form.reset();
        refresh();
      });
      const mic = form.querySelector("[data-mic]");
      mic.addEventListener("click", () => listen(async (text) => {
        if (!text) return;
        await fetch("/api/earpiece/hear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: form.dataset.say, text }) });
        refresh();
      }));
    });
    const chef = document.getElementById("chef");
    if (chef) {
      chef.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = new FormData(chef);
        const to = data.getAll("to");
        await fetch("/api/earpiece/chef", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: data.get("text"), to }) });
        chef.reset();
        refresh();
      });
      document.getElementById("chef-mic").addEventListener("click", () => listen(async (text) => {
        const data = new FormData(chef);
        const to = data.getAll("to");
        if (!text) return;
        await fetch("/api/earpiece/chef", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, to }) });
        refresh();
      }));
    }
    const dial = document.getElementById("dial");
    if (dial) {
      dial.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = new FormData(dial);
        const res = await fetch("/api/earpiece/call", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to: data.get("to"), station: data.get("station") }) });
        const body = await res.json();
        document.getElementById("dial-note").textContent = body.message || body.error || "";
      });
    }
    speechSynthesis.onvoiceschanged = () => undefined;
    refresh();
    setInterval(refresh, 1500);
  </script>
</body>
</html>`;
}

function title(role: EarRole): string {
  if (role === "exec") return "Chef";
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
