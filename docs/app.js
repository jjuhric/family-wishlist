import { API, PEOPLE } from "./config.js";
import { STORE_NAMES, storeFromUrl } from "./stores.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $("#app");
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const person = (name) => PEOPLE.find((p) => p.name === name) || { name, nick: null, color: "#555" };
const PRIORITY = { 1: "Must have", 2: "Would love", 3: "Nice to have" };
const GREETING = "What can I help you with today?";

const state = {
  token: localStorage.getItem("wl_token"),
  me: null,
  admin: false,
  guest: false,
  items: [],
  view: null,
  sort: "mine",
  chat: loadChat(),
};

let screen = new AbortController(); // listeners for the current screen

// ---------- helpers ----------

async function api(path, { method = "GET", body, raw, type } = {}) {
  const headers = {};
  if (state.token) headers.Authorization = "Bearer " + state.token;
  let payload;
  if (raw) {
    payload = raw;
    headers["Content-Type"] = type;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }
  let res;
  try {
    res = await fetch(API + path, { method, headers, body: payload });
  } catch {
    throw new Error("Can't reach the wish list right now. Check your internet and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.login) {
    logout();
    throw new Error("Please log in again.");
  }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

const imgSrc = (src) => (!src ? null : src.startsWith("/api/") ? API + src : src);

let toastTimer;
function toast(msg, bad = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show" + (bad ? " bad" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ""), 3500);
}

function firstUrl(text) {
  const m = String(text || "").match(/https?:\/\/[^\s<>"']+/i);
  if (m) return m[0];
  const bare = String(text || "").trim();
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(bare)) return "https://" + bare;
  return null;
}

const priceNum = (p) => {
  const n = parseFloat(String(p || "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : Infinity;
};

function newScreen() {
  screen.abort();
  screen = new AbortController();
  return screen.signal;
}

// ---------- login ----------

async function showLogin() {
  const signal = newScreen();
  app.innerHTML = `
    <main class="login">
      <header class="brand">
        <div class="brand-mark" aria-hidden="true">🎄</div>
        <h1>Family Wish Lists</h1>
        <p>Who's here?</p>
      </header>
      <div class="people">${PEOPLE.map(
        (p) => `
        <button class="person" data-name="${esc(p.name)}" style="--c:${p.color}">
          <span class="avatar">${esc(p.name[0])}</span>
          <span class="pname">${esc(p.name)}</span>
          ${p.nick ? `<span class="nick">"${esc(p.nick)}"</span>` : ""}
        </button>`,
      ).join("")}</div>
      <button class="guest-btn" id="guestBtn">
        <span class="avatar">🎁</span>
        <span><b>Guest</b><small>Not one of us four? Pick a gift for someone.</small></span>
      </button>
    </main>`;
  $("#guestBtn").addEventListener("click", showGuest, { signal });
  let family = [];
  try {
    family = await api("/api/family");
  } catch (e) {
    toast(e.message, true);
  }
  const hasPin = Object.fromEntries(family.map((f) => [f.name, f.has_pin]));
  $$(".person").forEach((b) =>
    b.addEventListener("click", () => showPin(b.dataset.name, hasPin[b.dataset.name] !== false), { signal }),
  );
}

function showPin(name, hasPin) {
  const signal = newScreen();
  const p = person(name);
  let stage = hasPin ? "enter" : "new";
  let first = "";
  let digits = "";
  let busy = false;
  const prompts = {
    enter: `Hi ${name}! Type your PIN.`,
    new: `Welcome, ${name}! Make up a 4-number PIN.`,
    confirm: "Type the same PIN again.",
  };

  app.innerHTML = `
    <main class="login pin-screen" style="--c:${p.color}">
      <button class="back" id="back">← Not ${esc(name)}?</button>
      <div class="avatar big">${esc(name[0])}</div>
      <p class="pin-prompt" id="prompt"></p>
      <div class="dots" id="dots">${"<span></span>".repeat(4)}</div>
      <p class="pin-error" id="err" role="alert"></p>
      <div class="keypad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join("")}
        <span></span><button data-k="0">0</button><button data-k="back" aria-label="Delete">⌫</button>
      </div>
      ${stage === "new" ? `<p class="hint">Remember it! Only Jeff can reset it.</p>` : ""}
    </main>`;

  const draw = () => {
    $("#prompt").textContent = prompts[stage];
    $$("#dots span").forEach((d, i) => d.classList.toggle("on", i < digits.length));
  };
  const fail = (msg) => {
    $("#err").textContent = msg;
    $("#dots").classList.remove("shake");
    void $("#dots").offsetWidth;
    $("#dots").classList.add("shake");
    digits = "";
    draw();
  };
  const press = async (k) => {
    if (busy) return;
    $("#err").textContent = "";
    if (k === "back") digits = digits.slice(0, -1);
    else if (digits.length < 4) digits += k;
    draw();
    if (digits.length < 4) return;
    if (stage === "new") {
      first = digits;
      digits = "";
      stage = "confirm";
      return draw();
    }
    if (stage === "confirm" && digits !== first) {
      stage = "new";
      return fail("Those didn't match. Let's try again.");
    }
    busy = true;
    try {
      const r = await api("/api/login", { method: "POST", body: { name, pin: digits } });
      state.token = r.token;
      localStorage.setItem("wl_token", r.token);
      if (r.created) toast("PIN saved. Welcome!");
      start();
    } catch (e) {
      busy = false;
      fail(e.message);
    }
  };

  $("#back").addEventListener("click", showLogin, { signal });
  $$(".keypad button").forEach((b) => b.addEventListener("click", () => press(b.dataset.k), { signal }));
  document.addEventListener(
    "keydown",
    (e) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("back");
    },
    { signal },
  );
  draw();
}

// Guests type their name, then can look at the lists and mark gifts. No PIN, no list of their own.
function showGuest() {
  const signal = newScreen();
  app.innerHTML = `
    <main class="login pin-screen" style="--c:#7a5c2e">
      <button class="back" id="back">← Back</button>
      <div class="avatar big">🎁</div>
      <p class="pin-prompt">Welcome! What's your name?</p>
      <form class="guest-form" id="guestForm">
        <input id="guestName" maxlength="30" autocomplete="name" placeholder="Your name" required>
        <button class="btn primary" type="submit">Continue</button>
      </form>
      <p class="pin-error" id="err" role="alert"></p>
      <p class="hint">You can see everyone's lists and mark what you'll buy. The person getting the gift won't see it, but everyone else will.</p>
    </main>`;
  $("#back").addEventListener("click", showLogin, { signal });
  $("#guestName").focus();
  let busy = false;
  $("#guestForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    $("#err").textContent = "";
    try {
      const r = await api("/api/guest", { method: "POST", body: { name: $("#guestName").value } });
      state.token = r.token;
      localStorage.setItem("wl_token", r.token);
      start();
    } catch (err) {
      busy = false;
      $("#err").textContent = err.message;
    }
  }, { signal });
}

function logout() {
  state.token = null;
  state.me = null;
  state.guest = false;
  state.admin = false;
  state.items = [];
  state.view = null;
  localStorage.removeItem("wl_token");
  sessionStorage.removeItem("wl_chat");
  state.chat = loadChat();
  $("#askFab")?.remove();
  $("#chat")?.remove();
  $("#nudge")?.remove();
  showLogin();
}

// ---------- main screen ----------

async function start() {
  if (!state.token) return showLogin();
  try {
    const me = await api("/api/me");
    state.me = me.name;
    state.admin = me.admin;
    state.guest = !!me.guest;
  } catch (e) {
    if (!state.token) return; // logout() already showed the login screen
    app.innerHTML = `<main class="login"><p class="pin-prompt">${esc(e.message)}</p><button class="btn primary" id="retry">Try again</button></main>`;
    $("#retry").onclick = start;
    return;
  }
  if (state.chat.owner !== state.me) state.chat = freshChat();
  state.view = state.view || (state.guest ? PEOPLE[0].name : state.me);
  renderShell();
  await refresh();
}

async function refresh() {
  try {
    state.items = await api("/api/items");
    renderView();
  } catch (e) {
    toast(e.message, true);
  }
}

function renderShell() {
  const signal = newScreen();
  const me = state.guest ? { color: "#7a5c2e" } : person(state.me);
  app.innerHTML = `
    <div class="shell">
      <header class="top">
        <div class="title"><span aria-hidden="true">🎄</span> Family Wish Lists</div>
        <div class="menu-wrap">
          <button class="me-btn" id="menuBtn" style="--c:${me.color}" aria-haspopup="true">
            <span class="avatar sm">${esc(state.me[0])}</span>${esc(state.me)} ▾
          </button>
          <div class="menu" id="menu" hidden>
            ${state.admin ? `<button id="resetPin">Reset someone's PIN</button>` : ""}
            <button id="logout">Log out</button>
          </div>
        </div>
      </header>
      <nav class="tabs" id="tabs" role="tablist"></nav>
      <section id="view"></section>
    </div>`;

  $("#menuBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    $("#menu").hidden = !$("#menu").hidden;
  }, { signal });
  document.addEventListener("click", () => ($("#menu") && ($("#menu").hidden = true)), { signal });
  $("#logout").addEventListener("click", logout, { signal });
  $("#resetPin")?.addEventListener("click", resetPinDialog, { signal });

  if (!state.guest) document.addEventListener("paste", onPaste, { signal });
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh(), { signal });
  const timer = setInterval(() => document.visibilityState === "visible" && !openModal && refresh(), 60000);
  signal.addEventListener("abort", () => clearInterval(timer));

  if (!state.guest) buildChat(); // Ask is for the family's own lists
}

function renderTabs() {
  const counts = {};
  for (const i of state.items) if (!i.removed) counts[i.owner] = (counts[i.owner] || 0) + 1;
  const others = PEOPLE.map((p) => p.name).filter((n) => n !== state.me);
  const order = state.guest ? others : [state.me, ...others];
  $("#tabs").innerHTML = order
    .map((name) => {
      const p = person(name);
      const label = name === state.me ? "My list" : name;
      return `<button role="tab" class="tab ${state.view === name ? "on" : ""}" data-name="${esc(name)}" style="--c:${p.color}"
        aria-selected="${state.view === name}">${esc(label)} <span class="count">${counts[name] || 0}</span></button>`;
    })
    .join("");
  $$("#tabs .tab").forEach((b) =>
    b.addEventListener("click", () => {
      state.view = b.dataset.name;
      renderView();
    }),
  );
}

function sorted(items) {
  const list = [...items];
  switch (state.sort) {
    case "priority":
      return list.sort((a, b) => a.priority - b.priority || a.position - b.position);
    case "store":
      return list.sort((a, b) => a.store.localeCompare(b.store) || a.position - b.position);
    case "price":
      return list.sort((a, b) => priceNum(a.price) - priceNum(b.price));
    case "newest":
      return list.sort((a, b) => b.created_at - a.created_at);
    default:
      return list.sort((a, b) => a.position - b.position);
  }
}

function renderView() {
  if (!$("#view")) return;
  renderTabs();
  const mine = state.view === state.me;
  const owner = state.view;
  const items = sorted(state.items.filter((i) => i.owner === owner && (!i.removed || i.claimed_by === state.me)));
  const p = person(owner);

  $("#view").innerHTML = `
    ${mine ? adderHtml() : `
      <div class="other-head" style="--c:${p.color}">
        <h2>${esc(owner)}'s list${p.nick ? ` <span class="nick">"${esc(p.nick)}"</span>` : ""}</h2>
        <p>Tap <b>I'll get this</b> so nobody else buys the same thing. ${esc(owner)} won't see it.</p>
      </div>`}
    <div class="list-head">
      ${mine ? `<h2>My wish list</h2>` : `<span></span>`}
      <label class="sort">Sort
        <select id="sort">
          ${[["mine", mine ? "My order" : "Their order"], ["priority", "Must-haves first"], ["store", "By store"], ["price", "Price: low to high"], ["newest", "Newest first"]]
            .map(([v, l]) => `<option value="${v}" ${state.sort === v ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </label>
    </div>
    ${items.length ? `<ul class="items">${items.map((i, n) => itemHtml(i, mine, n, items.length)).join("")}</ul>`
      : `<div class="empty">${mine ? "Your list is empty. Paste a link or a picture above, or tap <b>Ask</b> for ideas." : `${esc(owner)} hasn't added anything yet.`}</div>`}
  `;

  $("#sort").onchange = (e) => {
    state.sort = e.target.value;
    renderView();
  };
  if (mine) wireAdder();
  $$(".items .item").forEach((li) => wireItem(li));
}

function itemHtml(i, mine, n, total) {
  const img = imgSrc(i.image);
  const title = i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a>` : esc(i.title);
  let actions = "";
  if (mine) {
    const move = state.sort === "mine"
      ? `<button class="icon" data-act="up" ${n === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
         <button class="icon" data-act="down" ${n === total - 1 ? "disabled" : ""} aria-label="Move down">↓</button>`
      : "";
    actions = `${move}<button class="btn small ghost" data-act="edit">Edit</button><button class="btn small ghost danger" data-act="remove">Remove</button>`;
  } else if (i.removed) {
    actions = `<span class="claimed gone">${esc(i.owner)} took this off their list, but you'd marked it.</span><button class="btn small ghost" data-act="unclaim">OK, forget it</button>`;
  } else if (i.claimed_by === state.me) {
    actions = `<span class="claimed mine">✓ You're getting this</span><button class="btn small ghost" data-act="unclaim">Undo</button>`;
  } else if (i.claimed_by) {
    actions = `<span class="claimed">🎁 ${esc(i.claimed_by)} is getting this</span>`;
  } else {
    actions = `<button class="btn small primary" data-act="claim">I'll get this</button>`;
  }
  return `
    <li class="item ${i.claimed_by && !mine ? "is-claimed" : ""}" data-id="${esc(i.id)}">
      <div class="thumb">${img ? `<img src="${esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span>${esc(i.store[0])}</span></div>
      <div class="body">
        <h3>${title}</h3>
        <div class="meta">
          <span class="chip">${esc(i.store)}</span>
          ${i.price ? `<span class="price">${esc(i.price)}</span>` : ""}
          <span class="prio p${i.priority}">${PRIORITY[i.priority]}</span>
        </div>
        ${i.notes ? `<p class="notes">${esc(i.notes)}</p>` : ""}
        <div class="actions">${actions}</div>
      </div>
    </li>`;
}

function wireItem(li) {
  const item = state.items.find((i) => i.id === li.dataset.id);
  $$("[data-act]", li).forEach((b) =>
    b.addEventListener("click", async () => {
      const act = b.dataset.act;
      try {
        if (act === "edit") return editItem(item);
        if (act === "remove") {
          if (!(await confirmBox(`Remove "${item.title}" from your list?`, "Remove"))) return;
          await api(`/api/items/${item.id}`, { method: "DELETE" });
          toast("Removed.");
        } else if (act === "claim") {
          await api(`/api/items/${item.id}/claim`, { method: "POST" });
          toast(`Marked. ${item.owner} won't see it.`);
        } else if (act === "unclaim") {
          await api(`/api/items/${item.id}/claim`, { method: "DELETE" });
        } else if (act === "up" || act === "down") {
          const mineList = sorted(state.items.filter((i) => i.owner === state.me));
          const idx = mineList.findIndex((i) => i.id === item.id);
          const swap = act === "up" ? idx - 1 : idx + 1;
          [mineList[idx], mineList[swap]] = [mineList[swap], mineList[idx]];
          mineList.forEach((i, n) => (i.position = n + 1));
          renderView();
          await api("/api/items/reorder", { method: "POST", body: { ids: mineList.map((i) => i.id) } });
          return;
        }
        await refresh();
      } catch (e) {
        toast(e.message, true);
        refresh();
      }
    }),
  );
}

// ---------- adding items ----------

function adderHtml() {
  return `
    <div class="adder" id="drop">
      <h2>Add something</h2>
      <form class="paste-row" id="linkForm">
        <input id="pasteBox" type="text" inputmode="url" autocomplete="off" placeholder="Paste a link or a picture here">
        <button class="btn primary" type="submit">Add</button>
      </form>
      <div class="adder-row">
        <label class="btn ghost">📷 Add a picture<input type="file" accept="image/*" id="filePick" hidden></label>
        <button class="btn ghost" id="addManual" type="button">✏️ Type it in</button>
      </div>
      <p class="hint">On a computer you can also press Ctrl+V to paste a picture, or drag one here.</p>
    </div>`;
}

function wireAdder() {
  $("#linkForm").onsubmit = (e) => {
    e.preventDefault();
    const url = firstUrl($("#pasteBox").value);
    if (!url) return toast("Paste a web link (it starts with https://), or use Add a picture.", true);
    $("#pasteBox").value = "";
    addFromLink(url);
  };
  $("#filePick").onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) addFromImage(f);
  };
  $("#addManual").onclick = () => itemModal({ heading: "Add to my list" });
  const drop = $("#drop");
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/"));
    if (f) return addFromImage(f);
    const url = firstUrl(e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text"));
    if (url) addFromLink(url);
  };
}

function onPaste(e) {
  if (openModal || e.target.closest?.("#chat")) return;
  const files = [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith("image/")).map((i) => i.getAsFile());
  if (files[0]) {
    e.preventDefault();
    if (state.view !== state.me) {
      state.view = state.me;
      renderView();
    }
    return addFromImage(files[0]);
  }
  const url = firstUrl(e.clipboardData?.getData("text"));
  const inField = e.target.matches?.("input, textarea") && e.target.id !== "pasteBox";
  if (url && !inField) {
    e.preventDefault();
    if ($("#pasteBox")) $("#pasteBox").value = "";
    if (state.view !== state.me) {
      state.view = state.me;
      renderView();
    }
    addFromLink(url);
  }
}

async function shrink(file, max = 1200, quality = 0.82) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = bad;
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", quality));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function addFromImage(file) {
  let blob;
  try {
    blob = await shrink(file);
  } catch {
    return toast("That picture couldn't be opened. Try a screenshot instead.", true);
  }
  if (!blob) return toast("That picture couldn't be opened.", true);
  itemModal({ heading: "Where is this from?", blob, storeFirst: true });
}

function addFromLink(url) {
  const modal = itemModal({ heading: "Add this link", item: { url, store: storeFromUrl(url) }, lookingUp: true });
  api(`/api/preview?url=${encodeURIComponent(url)}`)
    .then((p) => modal.fill(p))
    .catch(() => {})
    .finally(() => modal.doneLooking());
}

function editItem(item) {
  itemModal({ heading: "Edit", item, editing: true });
}

// ---------- popups ----------

let openModal = null;

function modalShell(html, { onClose } = {}) {
  closeModal();
  const wrap = document.createElement("div");
  wrap.className = "modal-wrap";
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(wrap);
  const ctl = new AbortController();
  const close = () => {
    ctl.abort();
    wrap.remove();
    if (openModal?.wrap === wrap) openModal = null;
    onClose?.();
  };
  wrap.addEventListener("mousedown", (e) => e.target === wrap && close(), { signal: ctl.signal });
  document.addEventListener("keydown", (e) => e.key === "Escape" && close(), { signal: ctl.signal });
  openModal = { wrap, close };
  return { root: $(".modal", wrap), close };
}

function closeModal() {
  openModal?.close();
}

function confirmBox(text, yes = "Yes") {
  return new Promise((resolve) => {
    let answered = false;
    const { root, close } = modalShell(
      `<p class="confirm-text">${esc(text)}</p>
       <div class="modal-actions"><button class="btn ghost" data-a="no">Cancel</button><button class="btn primary danger-fill" data-a="yes">${esc(yes)}</button></div>`,
      { onClose: () => !answered && resolve(false) },
    );
    $$("[data-a]", root).forEach((b) =>
      b.addEventListener("click", () => {
        answered = true;
        resolve(b.dataset.a === "yes");
        close();
      }),
    );
    $("[data-a=yes]", root).focus();
  });
}

function itemModal({ heading, item = {}, blob = null, storeFirst = false, editing = false, lookingUp = false }) {
  const preview = blob ? URL.createObjectURL(blob) : imgSrc(item.image || item.image_url);
  const pri = item.priority || 2;
  const { root, close } = modalShell(
    `
    <h2>${esc(heading)}</h2>
    <form class="item-form" novalidate>
      ${preview ? `<img class="preview" src="${esc(preview)}" alt="">` : `<div class="preview none" hidden></div>`}
      <div class="field store-field">
        <label for="f-store">Store <span class="req">required</span></label>
        <div class="combo">
          <input id="f-store" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="store-list" placeholder="Start typing… e.g. Target">
          <ul class="combo-list" id="store-list" role="listbox" hidden></ul>
        </div>
        <input id="f-other" class="other" placeholder="Type the store name" hidden>
      </div>
      <div class="field">
        <label for="f-title">What is it?${lookingUp ? ` <span class="looking" id="looking">looking up the link…</span>` : ""}</label>
        <input id="f-title" maxlength="200" placeholder="${blob ? "e.g. Brown cowboy boots" : "Name of the item"}">
      </div>
      <div class="field">
        <label for="f-url">Link <span class="opt">optional</span></label>
        <input id="f-url" type="url" inputmode="url" placeholder="https://…">
      </div>
      <div class="two">
        <div class="field"><label for="f-price">Price <span class="opt">optional</span></label><input id="f-price" maxlength="30" placeholder="$"></div>
        <div class="field"><label>How much do you want it?</label>
          <div class="seg">${[1, 2, 3].map((n) => `<button type="button" data-p="${n}" class="${n === pri ? "on" : ""}">${PRIORITY[n]}</button>`).join("")}</div>
        </div>
      </div>
      <div class="field">
        <label for="f-notes">Notes <span class="opt">size, color, anything else</span></label>
        <textarea id="f-notes" rows="2" maxlength="1000"></textarea>
      </div>
      <p class="form-error" role="alert"></p>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-a="cancel">Cancel</button>
        <button type="submit" class="btn primary">${editing ? "Save" : "Add to my list"}</button>
      </div>
    </form>`,
    { onClose: () => blob && URL.revokeObjectURL(preview) },
  );

  const f = (id) => $(`#f-${id}`, root);
  f("title").value = item.title || "";
  f("url").value = item.url || "";
  f("price").value = item.price || "";
  f("notes").value = item.notes || "";
  let priority = pri;
  $$(".seg button", root).forEach((b) =>
    b.addEventListener("click", () => {
      priority = Number(b.dataset.p);
      $$(".seg button", root).forEach((x) => x.classList.toggle("on", x === b));
    }),
  );
  const store = storePicker(root, item.store);
  $("[data-a=cancel]", root).onclick = close;
  (storeFirst || !item.store ? f("store") : f("title")).focus();

  let saving = false;
  $("form", root).onsubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const err = $(".form-error", root);
    const storeName = store.value();
    if (!storeName) {
      err.textContent = store.isOther() ? "Type the store name." : "Please pick a store (or choose Other).";
      (store.isOther() ? f("other") : f("store")).focus();
      return;
    }
    const title = f("title").value.trim() || (blob ? `Picture from ${storeName}` : "");
    if (!title) {
      err.textContent = "Please say what it is.";
      return f("title").focus();
    }
    const urlText = f("url").value.trim();
    const url = urlText ? firstUrl(urlText) : "";
    if (urlText && !url) {
      err.textContent = "That link doesn't look right.";
      return f("url").focus();
    }
    const body = { title, store: storeName, url, price: f("price").value.trim(), notes: f("notes").value.trim(), priority };
    saving = true;
    $("button[type=submit]", root).textContent = "Saving…";
    try {
      if (editing) {
        await api(`/api/items/${item.id}`, { method: "PATCH", body });
        toast("Saved.");
      } else {
        if (blob) body.image_id = (await api("/api/images", { method: "POST", raw: blob, type: "image/jpeg" })).id;
        else if (item.image_url) body.image_url = item.image_url;
        await api("/api/items", { method: "POST", body });
        toast("Added to your list! 🎁");
      }
      close();
      refresh();
    } catch (e2) {
      saving = false;
      $("button[type=submit]", root).textContent = editing ? "Save" : "Add to my list";
      err.textContent = e2.message;
    }
  };

  return {
    fill(p) {
      if (!root.isConnected) return;
      if (p.title && !f("title").value) f("title").value = p.title;
      if (p.price && !f("price").value) f("price").value = p.price;
      if (p.image_url && !item.image_url) {
        item.image_url = p.image_url;
        const ph = $(".preview", root);
        const img = document.createElement("img");
        img.className = "preview";
        img.alt = "";
        img.src = p.image_url;
        img.onerror = () => {
          img.remove();
          item.image_url = null;
        };
        ph.replaceWith(img);
      }
    },
    doneLooking() {
      $("#looking", root)?.remove();
    },
  };
}

// Store box: type to filter, arrow keys + Enter, or choose "Other" and type a name.
function storePicker(root, initial) {
  const input = $("#f-store", root);
  const list = $("#store-list", root);
  const other = $("#f-other", root);
  const OTHER = "Other (type the store name)";
  let options = [];
  let active = -1;
  let otherMode = false;

  const match = (text) => STORE_NAMES.find((s) => s.toLowerCase() === text.trim().toLowerCase());
  const setOther = (on, text = "") => {
    otherMode = on;
    other.hidden = !on;
    if (on) {
      input.value = "Other";
      other.value = text;
    }
  };
  const draw = () => {
    const q = otherMode ? "" : input.value.trim().toLowerCase();
    const starts = STORE_NAMES.filter((s) => s.toLowerCase().startsWith(q));
    const has = STORE_NAMES.filter((s) => !s.toLowerCase().startsWith(q) && s.toLowerCase().includes(q));
    options = [...starts, ...has, OTHER];
    active = Math.min(active, options.length - 1);
    list.innerHTML = options
      .map((o, n) => `<li role="option" data-n="${n}" class="${n === active ? "active" : ""} ${o === OTHER ? "other-opt" : ""}">${esc(o)}</li>`)
      .join("");
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    list.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  };
  const hide = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
  };
  const choose = (o) => {
    if (o === OTHER) {
      setOther(true, otherMode ? other.value : "");
      hide();
      other.focus();
    } else {
      setOther(false);
      input.value = o;
      hide();
      $("#f-title", root).focus();
    }
  };

  input.addEventListener("focus", () => {
    if (otherMode) input.select();
    active = -1;
    draw();
  });
  input.addEventListener("input", () => {
    if (otherMode) setOther(false);
    input.value = input.value.replace(/^Other/, "");
    active = input.value ? 0 : -1;
    draw();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      active = Math.min(active + 1, options.length - 1);
      draw();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      active = Math.max(active - 1, 0);
      draw();
    } else if (e.key === "Enter" && !list.hidden) {
      e.preventDefault();
      if (active >= 0) choose(options[active]);
      else if (match(input.value)) choose(match(input.value));
    } else if (e.key === "Escape" && !list.hidden) {
      e.stopPropagation();
      hide();
    }
  });
  list.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    e.preventDefault();
    choose(options[Number(li.dataset.n)]);
  });
  input.addEventListener("blur", () => {
    hide();
    if (otherMode) return;
    const text = input.value.trim();
    if (!text) return;
    const m = match(text);
    if (m) input.value = m;
    else setOther(true, text); // not in our list: keep what they typed as "Other"
  });

  if (initial) {
    if (match(initial)) input.value = match(initial);
    else setOther(true, initial);
  }

  return {
    value: () => (otherMode ? other.value.trim() : match(input.value) || null),
    isOther: () => otherMode,
  };
}

function resetPinDialog() {
  const { root, close } = modalShell(`
    <h2>Reset a PIN</h2>
    <p>They'll make a new PIN the next time they log in. They'll also be logged out everywhere.</p>
    <div class="reset-list">${PEOPLE.map((p) => `<button class="btn ghost" data-n="${esc(p.name)}">${esc(p.name)}</button>`).join("")}</div>
    <div class="modal-actions"><button class="btn ghost" data-a="close">Close</button></div>`);
  $("[data-a=close]", root).onclick = close;
  $$("[data-n]", root).forEach((b) =>
    b.addEventListener("click", async () => {
      const name = b.dataset.n;
      close();
      if (!(await confirmBox(`Reset ${name}'s PIN?`, "Reset"))) return;
      try {
        await api("/api/admin/reset-pin", { method: "POST", body: { name } });
        toast(`${name} can now make a new PIN.`);
        if (name === state.me) logout();
      } catch (e) {
        toast(e.message, true);
      }
    }),
  );
}

// ---------- Ask chat ----------

function freshChat() {
  return { owner: state.me, id: null, nudge: null, log: [{ role: "assistant", text: GREETING }] };
}
function loadChat() {
  try {
    return JSON.parse(sessionStorage.getItem("wl_chat")) || { owner: null, id: null, log: [] };
  } catch {
    return { owner: null, id: null, log: [] };
  }
}
const saveChat = () => sessionStorage.setItem("wl_chat", JSON.stringify(state.chat));

let chatBusy = false;

function buildChat() {
  pending = [];
  $("#nudge")?.remove();
  $("#askFab")?.remove();
  $("#chat")?.remove();
  document.body.insertAdjacentHTML(
    "beforeend",
    `<button class="ask-fab" id="askFab" aria-label="Ask for help"><span aria-hidden="true">💬</span> Ask</button>
     <aside class="chat" id="chat" hidden aria-label="Ask for help">
       <header>
         <strong>Ask</strong>
         <button class="link" id="newChat">New chat</button>
         <button class="icon" id="closeChat" aria-label="Close">✕</button>
       </header>
       <div class="chat-log" id="chatLog" aria-live="polite"></div>
       <div class="chips" id="chips" hidden></div>
       <form class="chat-form" id="chatForm">
         <label class="attach" title="Attach a picture, PDF, Word or text file" aria-label="Attach a file">📎
           <input type="file" id="chatFile" multiple hidden
             accept="image/*,application/pdf,.pdf,text/plain,.txt,.csv,.md,.rtf,.docx,.odt,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
         </label>
         <textarea id="chatInput" rows="1" maxlength="1000" placeholder="Type here…" aria-label="Message"></textarea>
         <button class="btn primary" type="submit">Send</button>
       </form>
     </aside>`,
  );
  const chat = $("#chat");
  const input = $("#chatInput");
  const openChat = () => {
    chat.hidden = false;
    $("#askFab").hidden = true;
    $("#nudge")?.remove();
    drawChat();
    input.focus();
  };
  $("#askFab").onclick = openChat;
  showNudge(openChat);
  $("#closeChat").onclick = () => {
    chat.hidden = true;
    $("#askFab").hidden = false;
  };
  $("#newChat").onclick = () => {
    if (chatBusy) return;
    state.chat = freshChat();
    saveChat();
    drawChat();
    input.focus();
  };
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      $("#chatForm").requestSubmit();
    }
  });
  $("#chatForm").onsubmit = (e) => {
    e.preventDefault();
    sendChat();
  };
  $("#chatFile").onchange = (e) => {
    addAttachments([...e.target.files]);
    e.target.value = "";
  };
  chat.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter(Boolean);
    if (files.length) {
      e.preventDefault();
      addAttachments(files);
    }
  });
  chat.addEventListener("dragover", (e) => {
    e.preventDefault();
    chat.classList.add("over");
  });
  chat.addEventListener("dragleave", (e) => e.target === chat && chat.classList.remove("over"));
  chat.addEventListener("drop", (e) => {
    e.preventDefault();
    chat.classList.remove("over");
    addAttachments([...e.dataTransfer.files]);
  });
  drawChips();
}

// ---------- chat attachments ----------

const MAX_ATTACH = 4;
let pending = []; // files waiting to be sent: { file, kind: "image" | "pdf" | "text", name, preview }

function fileKind(f) {
  const name = (f.name || "").toLowerCase();
  if (f.type.startsWith("image/")) return "image";
  if (f.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (/\.(docx|odt)$/.test(name) || f.type.includes("wordprocessingml") || f.type.includes("opendocument.text")) return "doc";
  if (name.endsWith(".doc") || f.type === "application/msword") return "olddoc";
  if (f.type.startsWith("text/") || /\.(txt|csv|md|rtf)$/.test(name) || f.type === "application/rtf") return "text";
  return null;
}

// Read one file out of a .docx/.odt (they are zip files) using the browser's built-in unzip.
async function zipEntry(file, wanted) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = dv.getUint16(end + 10, true);
  let at = dv.getUint32(end + 16, true);
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(at, true) !== 0x02014b50) return null;
    const method = dv.getUint16(at + 10, true);
    const size = dv.getUint32(at + 20, true);
    const nameLen = dv.getUint16(at + 28, true);
    const extraLen = dv.getUint16(at + 30, true);
    const commentLen = dv.getUint16(at + 32, true);
    const local = dv.getUint32(at + 42, true);
    const name = new TextDecoder().decode(buf.subarray(at + 46, at + 46 + nameLen));
    if (name === wanted) {
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const data = buf.subarray(start, start + size);
      if (method === 0) return new TextDecoder().decode(data);
      if (method === 8) return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
      return null;
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

// Plain text from a Word (.docx) or OpenDocument (.odt) file.
async function documentText(file) {
  const odt = file.name.toLowerCase().endsWith(".odt");
  const xml = await zipEntry(file, odt ? "content.xml" : "word/document.xml");
  if (!xml) return "";
  return xml
    .replace(/<w:tab\/>|<text:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>|<text:line-break\/>/g, "\n")
    .replace(/<\/w:tc>/g, " | ")
    .replace(/<\/w:p>|<\/text:p>|<\/text:h>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function addAttachments(files) {
  for (const file of files) {
    const kind = fileKind(file);
    if (kind === "olddoc") {
      toast(`"${file.name}" is an old Word file. In Word, use Save As and pick .docx or PDF, then attach that.`, true);
      continue;
    }
    if (!kind) {
      toast(`I can't read "${file.name}". Try a picture, PDF, Word (.docx) or text file.`, true);
      continue;
    }
    if (pending.length >= MAX_ATTACH) {
      toast(`You can send up to ${MAX_ATTACH} files at a time.`, true);
      break;
    }
    if ((kind === "pdf" || kind === "doc") && file.size > 10 * 1024 * 1024) {
      toast("That file is too big (10 MB max).", true);
      continue;
    }
    if (kind === "text" && file.size > 200 * 1024) {
      toast("That text file is too big.", true);
      continue;
    }
    pending.push({ file, kind, name: file.name || (kind === "image" ? "picture" : "file"), preview: kind === "image" ? URL.createObjectURL(file) : null });
  }
  drawChips();
  $("#chatInput")?.focus();
}

function drawChips() {
  const box = $("#chips");
  if (!box) return;
  box.hidden = pending.length === 0;
  box.innerHTML = pending
    .map(
      (a, n) => `<span class="chip-file">${a.preview ? `<img src="${esc(a.preview)}" alt="">` : `<span class="ficon">${fileIcon(a.kind)}</span>`}
        <span class="fname">${esc(a.name)}</span><button type="button" data-x="${n}" aria-label="Remove ${esc(a.name)}">✕</button></span>`,
    )
    .join("");
  $$("[data-x]", box).forEach(
    (b) =>
      (b.onclick = () => {
        const [gone] = pending.splice(Number(b.dataset.x), 1);
        if (gone?.preview) URL.revokeObjectURL(gone.preview);
        drawChips();
      }),
  );
}

const fileIcon = (kind) => ({ pdf: "📄", doc: "📘" })[kind] || "📝";

// Upload pictures/PDFs; read text and Word files here. Returns what the chat API needs plus what the log shows.
async function prepareFiles(list) {
  const files = [];
  const shown = [];
  for (const a of list) {
    if (a.kind === "text" || a.kind === "doc") {
      const text = a.kind === "doc" ? await documentText(a.file).catch(() => "") : await a.file.text();
      if (!text.trim()) throw new Error(`I couldn't read any words in "${a.name}". Try saving it as a PDF.`);
      files.push({ kind: "text", name: a.name, text: text.slice(0, 50000) });
      shown.push({ kind: a.kind, name: a.name });
      continue;
    }
    const blob = a.kind === "image" ? await shrink(a.file, 1600, 0.85) : a.file;
    if (!blob) throw new Error(`"${a.name}" couldn't be opened.`);
    const up = await api("/api/files", { method: "POST", raw: blob, type: a.kind === "image" ? "image/jpeg" : "application/pdf" });
    files.push({ kind: a.kind, id: up.id, name: a.name });
    shown.push({ kind: a.kind, name: a.name, url: up.url });
  }
  return { files, shown };
}

function attachmentsHtml(list) {
  return `<div class="msg-files">${list
    .map((f) =>
      f.kind === "image" && f.url
        ? `<a href="${esc(imgSrc(f.url))}" target="_blank" rel="noopener"><img src="${esc(imgSrc(f.url))}" alt="${esc(f.name)}"></a>`
        : `<span class="file-tag">${fileIcon(f.kind)} ${esc(f.name)}</span>`,
    )
    .join("")}</div>`;
}

// Once a week, a friendly question next to the Ask button to spark ideas.
async function showNudge(openChat) {
  let nudge;
  try {
    ({ nudge } = await api("/api/nudge"));
  } catch {
    return;
  }
  if (!nudge || !$("#askFab") || !$("#chat").hidden) return;
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="nudge" id="nudge" role="dialog" aria-label="A question for you">
       <button class="nudge-x" aria-label="No thanks">✕</button>
       <p>${esc(nudge.question)}</p>
       <button class="btn small primary nudge-go">Tell me, and I'll find ideas</button>
     </div>`,
  );
  $("#nudge .nudge-x").onclick = () => $("#nudge").remove();
  $("#nudge .nudge-go").onclick = () => {
    if (chatBusy) return;
    state.chat = freshChat();
    state.chat.nudge = nudge.id;
    state.chat.log = [{ role: "assistant", text: `${nudge.question} Tell me and I'll find a few gift ideas that fit you.` }];
    saveChat();
    openChat();
  };
}

function md(text) {
  // Tiny, safe formatter: escape first, then bold, links and bullets.
  let h = esc(text);
  h = h.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  h = h.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">link</a>');
  h = h
    .split("\n")
    .map((line) => (/^\s*[-*•]\s+/.test(line) ? `<span class="bullet">${line.replace(/^\s*[-*•]\s+/, "")}</span>` : line))
    .join("<br>");
  return h.replace(/<\/span><br>/g, "</span>");
}

function productHtml(p, m, n) {
  const img = p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy" onerror="this.remove()">` : "";
  return `
    <div class="product">
      <div class="pimg">${img}<span>${esc(p.store[0])}</span></div>
      <div class="pbody">
        <div class="ptitle">${esc(p.title)}</div>
        <div class="pmeta">${esc(p.store)}${p.price ? ` · ${esc(p.price)}` : ""}</div>
        ${p.why ? `<div class="pwhy">${esc(p.why)}</div>` : ""}
        <div class="pactions">
          <a class="btn small ghost" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">View ↗</a>
          <button class="btn small primary" data-m="${m}" data-n="${n}" ${p.added ? "disabled" : ""}>${p.added ? "Added ✓" : "Add to List"}</button>
        </div>
      </div>
    </div>`;
}

function drawChat() {
  const log = $("#chatLog");
  if (!log) return;
  log.innerHTML =
    state.chat.log
      .map(
        (m, i) => `
      <div class="msg ${m.role}${m.error ? " error" : ""}">
        ${m.files?.length ? attachmentsHtml(m.files) : ""}
        ${m.text ? `<div class="bubble">${m.role === "user" ? esc(m.text).replace(/\n/g, "<br>") : md(m.text)}</div>` : ""}
        ${m.products?.length ? `<div class="products">${m.products.map((p, n) => productHtml(p, i, n)).join("")}</div>` : ""}
      </div>`,
      )
      .join("") +
    (chatBusy ? `<div class="msg assistant"><div class="bubble typing"><span></span><span></span><span></span> <em>Looking… searching stores can take a little while.</em></div></div>` : "");
  $$("[data-m]", log).forEach((b) => (b.onclick = () => addProduct(Number(b.dataset.m), Number(b.dataset.n), b)));
  log.scrollTop = log.scrollHeight;
}

async function addProduct(m, n, button) {
  const p = state.chat.log[m]?.products?.[n];
  if (!p || p.added) return;
  button.disabled = true;
  button.textContent = "Adding…";
  try {
    await api("/api/items", {
      method: "POST",
      body: { title: p.title, url: p.url, store: p.store, price: p.price, image_url: p.image_url, priority: 2 },
    });
    p.added = true;
    saveChat();
    button.textContent = "Added ✓";
    toast("Added to your list! 🎁");
    refresh();
  } catch (e) {
    button.disabled = false;
    button.textContent = "Add to List";
    toast(e.message, true);
  }
}

async function sendChat() {
  const input = $("#chatInput");
  const text = input.value.trim();
  if ((!text && !pending.length) || chatBusy) return;
  const sending = pending;
  pending = [];
  drawChips();
  input.value = "";
  input.style.height = "auto";
  const entry = { role: "user", text, files: sending.map((a) => ({ kind: a.kind, name: a.name })) };
  state.chat.log.push(entry);
  chatBusy = true;
  saveChat();
  drawChat();
  try {
    let files;
    if (sending.length) {
      const prepared = await prepareFiles(sending);
      files = prepared.files;
      entry.files = prepared.shown;
      sending.forEach((a) => a.preview && URL.revokeObjectURL(a.preview));
    }
    const nudge = state.chat.id ? undefined : state.chat.nudge ?? undefined;
    const r = await api("/api/chat", { method: "POST", body: { message: text, conversation_id: state.chat.id, nudge, files } });
    state.chat.id = r.conversation_id;
    if (r.conversation_id) state.chat.nudge = null;
    state.chat.log.push({ role: "assistant", text: r.reply, products: r.products });
    if (r.list_changed) refresh();
  } catch (e) {
    state.chat.log.push({ role: "assistant", text: e.message, error: true });
  } finally {
    chatBusy = false;
    saveChat();
    drawChat();
    input.focus();
  }
}

start();
