/* Europlumb's Warehouse in Paphos – created by Kyriaki Papadamou. */
"use strict";
(() => {
const CFG = window.WP_CONFIG;
const APP_VERSION = "36"; // also in index.html (meta app-version), version.json and sw.js
// the page and the code must be the same version; if the phone kept an older page, fetch it fresh once
{
  const pv = document.querySelector('meta[name="app-version"]')?.content, cv = APP_VERSION;
  if (pv !== cv && !sessionStorage.getItem("wp-fix-" + cv)) {
    sessionStorage.setItem("wp-fix-" + cv, "1");
    Promise.race([fetch("./", { cache: "reload" }).catch(() => {}), new Promise((ok) => setTimeout(ok, 3000))]).then(() => location.reload());
  }
}
// a missing element (e.g. an older page still in the phone's cache) must never stop the whole app
const $ = (id) => document.getElementById(id) || document.createElement("div");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fmtD = (s) => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
const fmtDT = (s) => { if (!s) return ""; const d = new Date(s); return d.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit" }) + " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };

const TYPES = {
  out: { l: "Dispatched", long: "Dispatched to customer", s: -1, cust: true },
  in: { l: "Stock transfer", long: "Stock transfer to Paphos", s: 1 },
  ret: { l: "Customer return", long: "Returned by customer", s: 1, cust: true },
  back: { l: "To Europlumb", long: "Returned to Europlumb", s: -1 },
  adj: { l: "Correction", long: "Stock correction", s: 1 },
};

if (!window.supabase || !CFG) {
  document.body.insertAdjacentHTML("afterbegin", '<p style="padding:16px;background:#fde8e8;color:#c4141d;font-weight:700">The app could not load. Please check the internet connection and open it again.</p>');
  return;
}
const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: "wp-auth" } });

let me = null;           // my profile
let settings = { locked: false, low_threshold: 2 };
let models = [];         // rows of public.models
let moves = [];          // with move_items and serials
let people = [];         // profiles
let shown = 60;
let editing = null;      // move being edited
let draftType = "out";
let typeChosen = true; // false: the person must pick “Type of move” before saving
let busy = false;
let eans = {};           // EAN barcode -> { model, part, code }
let scanned = [];        // unit labels scanned into the open move
let scanDirty = false;   // scanned list changed in this dialog
let halfAns = {};        // "CF35|in" -> "set" | "part": only one half of a unit was scanned
let serFor = -1, typing = -1; // which scanned unit gets the serial photo / is typed by hand
let via = "manual";      // how the open move was filled in: manual / file / scan
let reading = null;      // AbortController of a reading in progress
let readFile = null;     // the waybill file that was read: { blob, pdf }

// ---------- helpers ----------
// ---------- simple line icons ----------
const ICONS = {
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  wifioff: '<path d="M12 20h.01"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/><path d="M5 12.86a10 10 0 0 1 5.17-2.69"/><path d="M19 12.86a10 10 0 0 0-2-1.43"/><path d="M2 8.82a15 15 0 0 1 4.18-2.65"/><path d="M22 8.82a15 15 0 0 0-11.29-3.76"/><path d="m2 2 20 20"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54Z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
};
function ic(n) { return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ""}</svg>`; }
document.querySelectorAll("i[data-ic]").forEach((el) => { el.outerHTML = ic(el.dataset.ic); });

let pendingNotify = null;
function flushNotify() { if (!pendingNotify) return; clearTimeout(pendingNotify.t); const f = pendingNotify.tell; pendingNotify = null; f(); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushNotify(); });
function toastAction(msg, label, fn, ms = 8000) {
  const t = $("toast"); t.innerHTML = `<span>${esc(msg)}</span><button type="button">${esc(label)}</button>`; t.hidden = false;
  t.querySelector("button").onclick = () => { t.hidden = true; fn(); };
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function toast(msg, ms = 3500) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
async function api(action, body = {}) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(CFG.url + "/functions/v1/api", {
    method: "POST",
    headers: { "content-type": "application/json", apikey: CFG.key, ...(session ? { authorization: "Bearer " + session.access_token } : {}) },
    body: JSON.stringify({ action, ...body }),
  });
  let j = {}; try { j = await r.json(); } catch { /* */ }
  if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
  return j;
}
const emailFor = (u) => { u = String(u).trim().toLowerCase().replace(/\s+/g, "."); return u.includes("@") ? u : u + "@" + CFG.userDomain; };
const modelBy = (code) => models.find((m) => m.code === code);
const low = () => settings.low_threshold ?? 2;
const nameOf = (id) => people.find((p) => p.id === id)?.display_name || "";
const grpName = (g) => String(g || "").replace(/\s*\([^)]*\)\s*$/, "");
const whoOf = (m) => m.operator || nameOf(m.created_by) || (m.imported ? "Excel history" : "—");

function stockMap() {
  const s = {};
  for (const m of moves) { if (m.cancelled_at) continue; const sg = TYPES[m.type]?.s || 0; for (const it of m.move_items || []) s[it.model] = (s[it.model] || 0) + sg * it.qty; }
  return s;
}
const DEF_PERMS = { types: Object.keys(TYPES), edit_own: true, edit_all: false, excel: true, notify_moves: true, notify_low: true };
const permsOf = (p) => ({ ...DEF_PERMS, ...(p?.perms || {}) });
const can = (k) => me && (me.role === "admin" || permsOf(me)[k] === true);
const myTypes = () => me?.role === "admin" ? Object.keys(TYPES) : permsOf(me).types.filter((t) => TYPES[t]);
function show(id) { for (const s of ["login", "setup", "closed", "main"]) $(s).hidden = s !== id; $("hero").hidden = id !== "main" || !myTypes().length; }

// ---------- start ----------
async function start() {
  const { data: { session }, error: se } = await sb.auth.getSession();
  if (!session) {
    const lu = localStorage.getItem("wp-last-uid"); // sign-in could not be renewed without internet
    if ((se || !navigator.onLine) && lu && readCache(lu)) return useCache(lu);
    return showLogin();
  }
  const { data: p, error } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
  if (error && readCache(session.user.id)) return useCache(session.user.id); // no internet: show what this phone remembers
  if (error || !p || !p.active) {
    if (!error) await sb.auth.signOut();
    showLogin(p && !p.active ? "This account is switched off. Please ask the administrator." : (error ? "Could not connect. Check the internet and try again." : "This account has no access. Please ask the administrator."));
    return;
  }
  me = p; myUser = (session.user.email || "").split("@")[0];
  setMe();
  await loadAll();
  selectTab(startTab());
}
function setMe() {
  $("whoBox").hidden = false; $("whoName").textContent = me.display_name; $("menuWho").textContent = "Signed in as " + me.display_name;
  $("adminTab").hidden = me.role !== "admin";
  $("pwBtn").hidden = me.role !== "admin"; // the owner sets everyone else's password
}

// ---------- no internet: show the last stock and moves this phone saw (read only) ----------
let offline = false, myUser = "";
const cacheKey = (uid) => "wp-cache-" + uid;
function readCache(uid) { try { return JSON.parse(localStorage.getItem(cacheKey(uid)) || "null"); } catch { return null; } }
function saveCache() {
  try { localStorage.setItem("wp-last-uid", me.id); localStorage.setItem(cacheKey(me.id), JSON.stringify({ at: new Date().toISOString(), me, settings, models, people, eans, moves })); } catch { /* phone storage full: skip */ }
}
function useCache(uid) {
  const c = readCache(uid); if (!c) return false;
  if (!me) { me = c.me; setMe(); }
  ({ settings, models, people, eans, moves } = c);
  offline = true;
  $("offBar").innerHTML = `${ic("wifioff")}<span><b>No internet.</b> Showing the stock and moves as of ${esc(fmtDT(c.at))}. You can look, but not save, until the connection is back.</span>`;
  $("offBar").hidden = false; document.body.classList.add("isoff");
  show("main"); renderAll();
  return true;
}
function goneOnline() { offline = false; $("offBar").hidden = true; document.body.classList.remove("isoff"); }
function needNet() { if (!offline) return false; toast("No internet – you can look, but not save. Try again when you have signal."); return true; }
window.addEventListener("online", () => { if (me) refresh(); });

async function showLogin(msg = "") {
  me = null; $("whoBox").hidden = true; show("login"); $("lErr").textContent = msg;
  try { const s = await api("status"); if (s.needs_setup) show("setup"); } catch { /* offline: keep login */ }
}

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault(); $("lErr").textContent = "";
  const btn = e.submitter || e.target.querySelector("button"); btn.disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email: emailFor($("lUser").value), password: $("lPw").value });
  btn.disabled = false;
  if (error) { $("lErr").textContent = /invalid/i.test(error.message) ? "Wrong user name or password." : "Could not sign in. Check the internet and try again."; return; }
  $("lPw").value = ""; start();
});

$("setupForm").addEventListener("submit", async (e) => {
  e.preventDefault(); $("sErr").textContent = "";
  if ($("sPw").value !== $("sPw2").value) { $("sErr").textContent = "The two passwords are not the same."; return; }
  const btn = e.target.querySelector("button"); btn.disabled = true;
  try {
    await api("setup", { display_name: $("sName").value, username: $("sUser").value, password: $("sPw").value });
    const { error } = await sb.auth.signInWithPassword({ email: emailFor($("sUser").value), password: $("sPw").value });
    if (error) throw error;
    start();
  } catch (err) { $("sErr").textContent = err.message; }
  btn.disabled = false;
});

async function loadAll() {
  const [st, md, pp, ea] = await Promise.all([
    sb.from("settings").select("*").eq("id", 1).maybeSingle(),
    sb.from("models").select("*").order("sort"),
    sb.from("profiles").select("*").order("created_at"),
    sb.from("eans").select("*"),
  ]);
  if ((st.error || md.error || pp.error) && useCache(me.id)) return;
  if (st.data) settings = st.data;
  people = pp.data || [];
  eans = {}; for (const e of ea.data || []) eans[e.ean] = e;
  if (settings.locked && me.role !== "admin") { show("closed"); $("hero").hidden = true; return; }
  models = md.data || [];
  if (!(await loadMoves()) && useCache(me.id)) return;
  goneOnline();
  show("main");
  renderAll();
  saveCache();
  touchSeen();
}

async function loadMoves() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("moves").select("*, move_items(*), serials(*)")
      .order("date", { ascending: false }).order("created_at", { ascending: false }).range(from, from + 999);
    if (error) { if (!readCache(me.id)) toast("Could not load the moves. Check the internet."); return false; }
    all.push(...data);
    if (data.length < 1000) break;
  }
  for (const m of all) m.move_items.sort((a, b) => a.id - b.id);
  moves = all;
  return true;
}

// remember when each person last used the app (shown to the owner)
let seenTouch = 0;
async function touchSeen() {
  if (!me || document.hidden || Date.now() - seenTouch < 5 * 60 * 1000) return;
  seenTouch = Date.now();
  const now = new Date().toISOString();
  try {
    const { error } = await sb.from("profiles").update({ last_seen_at: now }).eq("id", me.id);
    if (!error) { me.last_seen_at = now; const p = people.find((x) => x.id === me.id); if (p) p.last_seen_at = now; }
  } catch { /* offline */ }
}
setInterval(touchSeen, 60 * 1000);

async function refresh() {
  if (!me || document.hidden || busy || $("dlg").open) return;
  try {
    const { data: p } = await sb.from("profiles").select("*").eq("id", me.id).maybeSingle();
    if (!p || !p.active) return start();
    me = p;
    await loadAll();
  } catch { /* offline */ }
}

// ---------- render ----------
function renderAll() { renderLow(); renderNew(); renderStock(); renderTypeFilter(); renderMoves(); renderCustomers(); if (me.role === "admin") renderAdmin(); }

function lowList() {
  const st = stockMap();
  return models.filter((m) => m.active && (st[m.code] || 0) <= low() && !m.part_of).map((m) => ({ code: m.code, qty: st[m.code] || 0 }));
}
function renderLow() {
  const l = lowList();
  $("lowBar").hidden = !l.length;
  $("lowBar").innerHTML = ic("alert") + "Low stock: " + l.map((x) => `<b>${esc(x.code)}: ${x.qty === 0 ? "none" : x.qty < 0 ? x.qty + " (please check)" : "only " + x.qty}</b>`).join(" ");
}

function newMoves() {
  const seen = me.seen_at || "1970";
  return moves.filter((m) => !m.imported && m.created_by !== me.id && (m.created_at > seen || (m.edited_at && m.edited_at > seen && m.edited_by !== me.id) || (m.cancelled_at && m.cancelled_at > seen && m.cancelled_by !== me.id)));
}
function renderNew() {
  const n = newMoves();
  $("newBar").hidden = !n.length;
  if (!n.length) return;
  const by = {};
  for (const m of n) { const w = m.edited_at && m.edited_at > (me.seen_at || "") && m.created_at <= (me.seen_at || "") ? nameOf(m.edited_by) || whoOf(m) : whoOf(m); by[w] = (by[w] || 0) + 1; }
  $("newTxt").innerHTML = ic("bell") + esc(Object.entries(by).map(([w, c]) => `${c} new move${c > 1 ? "s" : ""} from ${w}`).join(" · "));
}
$("newShow").onclick = () => { selectTab("moves"); $("q").value = ""; $("fType").value = ""; $("fModel").value = ""; $("fWho").value = ""; renderMoves(true); window.scrollTo({ top: 0, behavior: "smooth" }); };
$("newSeen").onclick = async () => {
  const now = new Date().toISOString();
  const { error } = await sb.from("profiles").update({ seen_at: now }).eq("id", me.id);
  if (!error) { me.seen_at = now; renderNew(); renderMoves(); }
};

function outTotal(code) { let n = 0; for (const m of moves) if (m.type === "out" && !m.cancelled_at) for (const i of m.move_items) if (i.model === code) n += i.qty; return n; }
function renderStock() {
  const st = stockMap(), old = $("showOld").checked;
  let h = "", g = null;
  for (const m of models) {
    const q0 = st[m.code] || 0;
    if ((!m.active || (m.part_of && !q0)) && !old) continue; // "indoor/outdoor only" cards show only when there are some
    if (m.grp !== g) { g = m.grp; h += `<div class="grp">${esc(grpName(g))}</div>`; }
    const q = st[m.code] || 0, isLow = m.active && !m.part_of && q <= low();
    const codes = [m.indoor && "in: " + m.indoor, m.outdoor && "out: " + m.outdoor].filter(Boolean).join(" · ");
    const label = m.part_of ? (m.part === "in" ? "Indoor unit only" : "Outdoor unit only") : (m.btu ? m.btu.toLocaleString("en-GB") + " BTU" : "");
    h += `<div class="cell${isLow ? " low" : ""}${m.active ? "" : " old"}" data-model="${esc(m.code)}" role="button" tabindex="0" title="Details of ${esc(m.code)}">
      <div class="code">${esc(m.code)}</div><div class="btu">${esc(label)}</div>
      <div class="qty">${q} <small>units</small></div>${!m.active ? `<div class="btu">No longer stocked · dispatched in total: ${outTotal(m.code)}</div>` : ""}
      ${isLow ? `<span class="flag">${q === 0 ? "None left" : q < 0 ? "Below zero – please check" : "Only " + q + " left"}</span>` : ""}
      ${codes ? `<div class="codes">${esc(codes)}</div>` : ""}</div>`;
  }
  $("stockGrid").innerHTML = h || '<p class="muted">No models.</p>';
}
$("showOld").onchange = renderStock;
function openMovesFor(f) {
  selectTab("moves"); $("q").value = ""; $("fType").value = "";
  renderMoveFilters(); $("fModel").value = f.model || ""; $("fWho").value = f.who || "";
  if (f.model || f.who) { $("fRow").hidden = false; $("fBtn").setAttribute("aria-expanded", "true"); }
  shown = 60; renderMoves(); window.scrollTo({ top: 0, behavior: "smooth" });
}
$("fBtn").onclick = () => { const o = $("fRow").hidden; $("fRow").hidden = !o; $("fBtn").setAttribute("aria-expanded", String(o)); };
$("fClear").onclick = () => { $("fType").value = ""; $("fModel").value = ""; $("fWho").value = ""; shown = 60; renderMoves(); };
function updateFCount() { const n = ["fType", "fModel", "fWho"].filter((k) => $(k).value).length; $("fCount").textContent = n ? ` (${n})` : ""; $("fBtn").classList.toggle("on", !!n); }
$("stockGrid").addEventListener("click", (e) => { const c = e.target.closest("[data-model]"); if (c) openModel(c.dataset.model); });
$("stockGrid").addEventListener("keydown", (e) => { const c = e.target.closest("[data-model]"); if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openModel(c.dataset.model); } });

function renderMoveFilters() {
  const vm = $("fModel").value, vw = $("fWho").value;
  let h = '<option value="">All models</option>', g = null;
  for (const m of models) {
    if (m.grp !== g) { if (g !== null) h += "</optgroup>"; g = m.grp; h += `<optgroup label="${esc(grpName(g))}">`; }
    h += `<option value="${esc(m.code)}">${esc(m.code)}</option>`;
  }
  $("fModel").innerHTML = h + (g !== null ? "</optgroup>" : "");
  const who = [...new Set(moves.map(whoOf))].sort((a, b) => a.localeCompare(b));
  $("fWho").innerHTML = '<option value="">Everyone</option>' + who.map((w) => `<option value="${esc(w)}">${esc(w)}</option>`).join("");
  $("fModel").value = vm; $("fWho").value = who.includes(vw) ? vw : "";
}

function renderTypeFilter() {
  renderMoveFilters();
  const v = $("fType").value;
  $("fType").innerHTML = '<option value="">All types</option>' + Object.entries(TYPES).map(([k, o]) => `<option value="${k}">${o.long}</option>`).join("");
  $("fType").value = v;
}

function canEdit(m) { return me.role === "admin" || (!settings.locked && myTypes().includes(m.type) && (can("edit_all") || (m.created_by === me.id && can("edit_own")))); } // only own moves, and only types this person may enter
function lineCust(m, it) { return it.customer || m.customer || ""; }

function filtered() {
  const q = $("q").value.trim().toLowerCase(), t = $("fType").value, fm = $("fModel").value, fw = $("fWho").value;
  return moves.filter((m) => {
    if (t && m.type !== t) return false;
    if (fm && !m.move_items.some((i) => i.model === fm)) return false;
    if (fw && whoOf(m) !== fw) return false;
    if (!q) return true;
    const [yy, mm, dd] = m.date.split("-");
    const hay = [m.waybill, m.customer, m.project, m.note, ...(m.extras || []), whoOf(m), fmtD(m.date), `${dd}.${mm}.${yy} ${dd}-${mm}-${yy} ${dd}/${mm}/${yy.slice(2)} ${+dd}/${+mm}`, m.cancelled_at ? "cancelled" : "", TYPES[m.type]?.long,
      ...m.move_items.flatMap((i) => [i.model, i.customer, i.label]), ...(m.serials || []).flatMap((s) => [s.serial, s.k, s.code])].join(" ").toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
}

function renderMoves(onlyNew = false) {
  updateFCount();
  const newIds = new Set(newMoves().map((m) => m.id));
  let list = filtered();
  if (onlyNew === true && newIds.size) list = list.filter((m) => newIds.has(m.id));
  $("movesCount").textContent = `${list.length} move${list.length === 1 ? "" : "s"}` + (onlyNew === true && newIds.size ? " (new only — search or pick a type to see all)" : "");
  let h = "";
  for (const m of list.slice(0, shown)) {
    const T = TYPES[m.type] || { l: m.type };
    const lines = m.move_items.map((i) => {
      const c = lineCust(m, i);
      return `<li><b>${esc(i.model)}</b> × ${Math.abs(i.qty)}${m.type === "adj" ? (i.qty < 0 ? " (minus)" : " (plus)") : ""}${c && T.cust ? ` → ${esc(c)}` : ""}${i.label ? ` <span class="muted">[${esc(i.label)}]</span>` : ""}</li>`;
    }).join("");
    const head = T.cust ? "" : m.type === "in" ? "From Europlumb" : m.type === "back" ? "To Europlumb" : "Stock correction";
    const ser = (m.serials || []).filter((s) => s.serial).map((s) => esc(s.serial)).join(", ");
    const cx = !!m.cancelled_at;
    h += `<article class="mv${newIds.has(m.id) ? " new" : ""}${cx ? " cancelled" : ""}">
      <div><div class="d">${fmtD(m.date)}</div><span class="t ${m.type}">${esc(T.l)}</span>${cx ? `<span class="cxbadge">${ic("ban")}Cancelled</span>` : ""}</div>
      <div>${head ? `<div>${head}</div>` : ""}${m.waybill ? `<div class="meta">Waybill <b>${esc(m.waybill)}</b>${m.project ? " · " + esc(m.project) : ""}</div>` : m.project ? `<div class="meta">${esc(m.project)}</div>` : ""}
        <ul>${lines}</ul>${(m.extras || []).length ? `<details class="extras"><summary>${ic("package")}+ ${m.extras.length} other material${m.extras.length === 1 ? "" : "s"}</summary><ul>${m.extras.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}${m.note ? `<div class="meta">Note: ${esc(m.note)}</div>` : ""}${ser ? `<div class="ser">Serials: ${ser}</div>` : ""}
        <div class="meta">by <b>${esc(whoOf(m))}</b>${m.imported ? "" : " · " + fmtDT(m.created_at)}${m.edited_at ? ` · edited by ${esc(nameOf(m.edited_by) || "—")} ${fmtDT(m.edited_at)} <button type="button" class="linkbtn" data-hist="${m.id}">See changes</button>` : ""}</div>${cx ? `<div class="cxline">${ic("ban")}Cancelled by <b>${esc(nameOf(m.cancelled_by) || "—")}</b> · ${fmtDT(m.cancelled_at)}${m.cancel_reason ? " · " + esc(m.cancel_reason) : ""} — not counted in the stock</div>` : ""}</div>
      <div class="acts">${m.file_path ? `<button class="small ghost" data-file="${esc(m.file_path)}">${ic("file")}See waybill</button>` : ""}${canEdit(m) && !cx ? `<button class="small ghost" data-edit="${m.id}">Edit</button><button class="small red" data-cancel="${m.id}">Cancel move</button>` : ""}${me.role === "admin" ? `<button class="small ghost danger-t" data-del="${m.id}">Delete for good</button>` : ""}</div>
    </article>`;
  }
  $("moveList").innerHTML = h || '<p class="muted">Nothing found.</p>';
  $("moreBtn").hidden = list.length <= shown;
}
$("q").addEventListener("input", () => { shown = 60; renderMoves(); });
$("fType").onchange = () => { shown = 60; renderMoves(); };
$("fModel").onchange = () => { shown = 60; renderMoves(); };
$("fWho").onchange = () => { shown = 60; renderMoves(); };
$("moreBtn").onclick = () => { shown += 100; renderMoves(); };
$("moveList").addEventListener("click", async (e) => {
  const fb = e.target.closest("[data-file]");
  if (fb) {
    const w = window.open("", "_blank");
    const { data, error } = await sb.storage.from("waybills").createSignedUrl(fb.dataset.file, 600);
    if (error || !data?.signedUrl) { w?.close(); return toast("Could not open the waybill file."); }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
    return;
  }
  const hb = e.target.closest("[data-hist]"); if (hb) return openHistory(moves.find((m) => m.id === hb.dataset.hist));
  if (e.target.closest("[data-cancel], [data-edit], [data-del], [data-file]") && needNet()) return;
  const cb = e.target.closest("[data-cancel]");
  if (cb) return openCancel(moves.find((m) => m.id === cb.dataset.cancel));
  const ed = e.target.closest("[data-edit]"), dl = e.target.closest("[data-del]");
  if (ed) openMove(moves.find((m) => m.id === ed.dataset.edit));
  if (dl) {
    const m = moves.find((x) => x.id === dl.dataset.del);
    if (!confirm(`Delete this move for good?\n\nIt will NOT stay in the history. Use “Cancel move” if you want to keep a record.\n\n${fmtD(m.date)} · ${TYPES[m.type]?.long}\n${m.move_items.map((i) => i.model + " × " + Math.abs(i.qty)).join(", ")}`)) return;
    const { error } = await sb.from("moves").delete().eq("id", m.id);
    if (error) return toast("Could not delete: " + error.message);
    moves = moves.filter((x) => x.id !== m.id); renderAll(); toast("Move deleted.");
  }
});

// ---------- cancel a move (it stays in the history) ----------
let cancelTarget = null;
function openCancel(m) {
  cancelTarget = m; $("cErr").textContent = "";
  const T = TYPES[m.type] || {};
  const custs = [...new Set(m.move_items.map((i) => lineCust(m, i)).filter(Boolean))];
  $("cWhat").innerHTML = `<p class="ct">${esc(T.long || m.type)} · ${fmtD(m.date)}${m.waybill ? " · Waybill " + esc(m.waybill) : ""}</p>` +
    (custs.length ? `<p class="cc">${esc(custs.join(", "))}</p>` : "") +
    `<p class="ci">${m.move_items.map((i) => esc(i.model) + " × " + Math.abs(i.qty)).join(" · ")}</p>`;
  $("cancelDlg").showModal();
}
$("cKeep").onclick = () => $("cancelDlg").close();
$("cancelForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const m = cancelTarget; if (!m) return;
  const { error } = await sb.rpc("cancel_move", { p_id: m.id, p_reason: "" });
  if (error) return ($("cErr").textContent = "Could not cancel. Check the internet and try again.");
  m.cancelled_at = new Date().toISOString(); m.cancelled_by = me.id; m.cancel_reason = "";
  $("cancelDlg").close(); renderAll(); toast("Move cancelled.");
  api("notify", { move_id: m.id, cancel: true }).catch(() => {});
});

function knownCustomers() {
  const set = new Set();
  for (const m of moves) { for (const c of (m.customer || "").split(",")) if (c.trim()) set.add(c.trim()); for (const i of m.move_items) if (i.customer) set.add(i.customer.trim()); }
  return [...set].sort((a, b) => a.localeCompare(b));
}
function renderCustomers() {
  $("custList").innerHTML = knownCustomers().map((c) => `<option value="${esc(c)}">`).join("");
}

// ---------- tabs ----------
function selectTab(t) {
  document.querySelectorAll(".tabs [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
  for (const x of ["stock", "moves", "admin"]) $("tab-" + x).hidden = x !== t;
}
document.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) selectTab(b.dataset.tab); });
// the logo / title takes you back to the start page
const startTab = () => (localStorage.getItem("wp-start") === "moves" ? "moves" : "stock");
function goHome() { closeMenu(); if (!$("main").hidden) selectTab(startTab()); window.scrollTo({ top: 0, behavior: "smooth" }); }
document.querySelector(".brand").addEventListener("click", goHome);
document.querySelector(".brand").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goHome(); } });

// ---------- move editor ----------
function modelOptions(sel) {
  let h = '<option value="">Choose model…</option>', g = null;
  const opt = (m, txt) => `<option value="${esc(m.code)}"${m.code === sel ? " selected" : ""}>${esc(txt)}</option>`;
  for (const m of models) {
    if ((!m.active && m.code !== sel) || m.part_of) continue;
    if (m.grp !== g) { if (g !== null) h += "</optgroup>"; g = m.grp; h += `<optgroup label="${esc(grpName(g))}">`; }
    h += opt(m, m.btu ? `${m.code} – ${m.btu / 1000}k BTU` : m.code);
  }
  if (g !== null) h += "</optgroup>";
  const halves = models.filter((m) => m.part_of && (m.active || m.code === sel)).sort((a, b) => a.part_of.localeCompare(b.part_of) || a.part.localeCompare(b.part));
  if (halves.length) h += `<optgroup label="Indoor or outdoor unit only">${halves.map((m) => opt(m, `${m.part_of} – ${m.part === "in" ? "indoor" : "outdoor"} only (${m.code})`)).join("")}</optgroup>`;
  return h;
}
function setType(t, chosen = true) {
  draftType = t; typeChosen = chosen;
  $("dType").classList.toggle("need", !chosen);
  $("dType").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(chosen && b.dataset.type === t)));
  $("dWayL").firstChild.textContent = t === "in" ? "Transfer / delivery note number" : t === "adj" ? "Reference (optional)" : "Waybill number";
  document.querySelectorAll("#lines .line").forEach((l) => { l.classList.toggle("nocust", !TYPES[t].cust); l.querySelector(".cust").hidden = !TYPES[t].cust; l.querySelector(".qlbl").firstChild.textContent = t === "adj" ? "± Qty" : "Qty"; });
  checkStock();
}
function buildTypes(extra) {
  const allowed = new Set(myTypes()); if (extra) allowed.add(extra);
  $("dType").innerHTML = '<legend>Type of move</legend>' + Object.entries(TYPES).filter(([k]) => allowed.has(k)).map(([k, o]) => `<button type="button" data-type="${k}" aria-pressed="false">${o.long}</button>`).join("");
}
$("dType").addEventListener("click", (e) => { const b = e.target.closest("[data-type]"); if (b) setType(b.dataset.type); });

function addLine(it = {}) {
  const prev = [...document.querySelectorAll("#lines .line .cust input")].pop();
  const div = document.createElement("div");
  div.className = "line";
  div.innerHTML = `<label>Model<select class="model">${modelOptions(it.model)}</select></label>
    <label class="qlbl">Qty<input class="qty" type="number" inputmode="numeric" step="1" value="${it.qty != null ? (draftType === "adj" ? it.qty : Math.abs(it.qty)) : 1}"></label>
    <label class="cust">Customer<input list="custList" autocomplete="off" value="${esc(it.customer ?? (prev ? prev.value : ""))}"></label>
    <button type="button" class="rm" aria-label="Remove this line" title="Remove">✕<span class="rmtxt"> Remove this line</span></button>
    <div class="stockhint"></div>${it.note ? `<div class="lnote">${ic("alert")}${esc(it.note)}</div>` : ""}`;
  div.querySelector(".cust input").addEventListener("input", () => div.querySelector(".lnote")?.remove(), { once: true });
  $("lines").appendChild(div);
  setType(draftType, typeChosen);
  return div;
}
$("addLine").onclick = () => { addLine(); };
$("lines").addEventListener("click", (e) => { if (e.target.closest(".rm")) { const all = $("lines").children; if (all.length > 1) e.target.closest(".line").remove(); else { all[0].querySelector("select").value = ""; } checkStock(); } });
$("lines").addEventListener("input", checkStock);
$("lines").addEventListener("change", checkStock);

function readLines() {
  return [...document.querySelectorAll("#lines .line")].map((l) => ({
    el: l, model: l.querySelector(".model").value, qty: parseInt(l.querySelector(".qty").value, 10), customer: l.querySelector(".cust input").value.trim(),
  }));
}
function checkStock() {
  const st = stockMap();
  if (editing) { const sg = TYPES[editing.type].s; for (const i of editing.move_items) st[i.model] = (st[i.model] || 0) - sg * i.qty; }
  const sg = TYPES[draftType].s, used = {};
  const warn = [];
  for (const l of readLines()) {
    const hint = l.el.querySelector(".stockhint");
    if (!l.model) { hint.textContent = ""; hint.className = "stockhint"; continue; }
    const q = Number.isFinite(l.qty) ? l.qty : 0;
    used[l.model] = (used[l.model] || 0) + (draftType === "adj" ? q : sg * Math.abs(q));
    const after = (st[l.model] || 0) + used[l.model];
    hint.textContent = `In stock now: ${st[l.model] || 0} → after this: ${after}`;
    hint.className = "stockhint" + (after < 0 ? " bad" : "");
    if (after < 0) warn.push(l.model);
  }
  $("dWarn").textContent = warn.length ? `Careful: there are not enough ${[...new Set(warn)].join(", ")} in stock. You can still save if you are sure.` : "";
}

function openMove(m = null, type = "out", quiet = false) {
  editing = m; $("dErr").textContent = ""; $("lines").innerHTML = "";
  aiReset(); via = m?.via || "manual"; scanDirty = false; readFile = null; $("dFile").hidden = true;
  $("dExtras").value = m ? (m.extras || []).join("\n") : "";
  halfAns = {}; serFor = -1; typing = -1;
  scanned = m ? (m.serials || []).map((x) => ({ serial: x.serial, k: x.k, ean: x.ean, code: x.code, model: x.model || "", part: x.part || "" })) : [];
  if (m) for (const h of halves()) { const pm = models.find((z) => z.part_of === h.mo && z.part === h.part); halfAns[h.mo + "|" + h.part] = pm && m.move_items.some((i) => i.model === pm.code) ? "part" : "set"; } // as it was saved
  renderScan();
  $("dTitle").textContent = m ? "Edit move" : "New move";
  $("dWho").textContent = (m ? "Changed by " : "Entered by ") + me.display_name;
  buildTypes(m?.type); draftType = m ? m.type : (myTypes().includes(type) ? type : myTypes()[0]); setType(draftType);
  $("dDate").value = m ? m.date : today();
  $("dWay").value = m ? m.waybill : "";
  $("dNote").value = m ? m.note : "";
  if (m) for (const i of m.move_items) addLine({ model: i.model, qty: i.qty, customer: lineCust(m, i) });
  else addLine();
  checkStock();
  if (!$("dlg").open) $("dlg").showModal();
}
$("newBtn").onclick = () => { if (needNet()) return; $("newDlg").showModal(); };
$("handBtn").onclick = () => { $("newDlg").close(); queue = []; openMove(); };
$("newDlg").addEventListener("click", (e) => { if (e.target.closest("#wbBtn, #scanBtn")) $("newDlg").close(); }, true);
$("dClose").onclick = $("dCancel").onclick = () => { reading?.abort(); $("dlg").close(); };

$("moveForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  $("dErr").textContent = "";
  const T = TYPES[draftType];
  const ls = readLines().filter((l) => l.model || l.customer);
  if (reading) return ($("dErr").textContent = "Please wait until the reading is finished, or press Stop.");
  if (scanned.some((x) => !x.model && !isForeign(x))) { $("halfBox").scrollIntoView({ behavior: "smooth", block: "center" }); return ($("dErr").textContent = "Please choose the model of each unit."); }
  if (halfOpen().length) { $("halfBox").scrollIntoView({ behavior: "smooth", block: "center" }); return ($("dErr").textContent = "Please answer: full set or one part only."); }
  if (!typeChosen) { $("dType").scrollIntoView({ behavior: "smooth", block: "center" }); return ($("dErr").textContent = "Please select the type of move at the top."); }
  if (!$("dDate").value) return ($("dErr").textContent = "Please pick the date.");
  if (!ls.length) return ($("dErr").textContent = "Please choose at least one model.");
  for (const [n, l] of ls.entries()) {
    if (!l.model) return ($("dErr").textContent = `Line ${n + 1}: please choose the model.`);
    if (!Number.isFinite(l.qty) || l.qty === 0 || (draftType !== "adj" && l.qty < 0)) return ($("dErr").textContent = `Line ${n + 1}: please write how many.`);
    if (T.cust && !l.customer) return ($("dErr").textContent = `Line ${n + 1}: please write the customer.`);
  }
  const custs = [...new Set(ls.map((l) => l.customer).filter(Boolean))];
  const keepSerials = editing && editing.serials?.length;
  const p = {
    type: draftType, date: $("dDate").value, waybill: $("dWay").value.trim(), note: $("dNote").value.trim(),
    customer: T.cust ? custs.join(", ") : "", project: editing?.project || "", via,
    items: ls.map((l) => ({ model: l.model, qty: draftType === "adj" ? l.qty : Math.abs(l.qty), customer: T.cust ? l.customer : "" })),
  };
  p.extras = $("dExtras").value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 30);
  if (scanDirty || !keepSerials) p.serials = scanned.filter((x) => x.model || isForeign(x)).map((x) => ({ serial: x.serial || "", k: x.k || "", ean: x.ean || "", code: x.code || "", model: x.model || null, part: x.part || null }));
  busy = true; $("dSave").disabled = true;
  if (readFile && !editing) {
    const path = `${new Date().getFullYear()}/${crypto.randomUUID()}.${readFile.pdf ? "pdf" : "jpg"}`;
    const up = await sb.storage.from("waybills").upload(path, readFile.blob, { contentType: readFile.pdf ? "application/pdf" : "image/jpeg" });
    if (up.error) toast("The waybill file could not be kept, but the move will be saved.", 5000); else p.file_path = path;
  }
  const { data: id, error } = await sb.rpc("save_move", { p, p_id: editing ? editing.id : null });
  busy = false; $("dSave").disabled = false;
  if (error) return ($("dErr").textContent = "Could not save: " + (/not allowed/.test(error.message) ? "you cannot change this move." : error.message));
  const wasEdit = !!editing;
  for (const x of scanned) if (x.ean && x.learn && !eans[x.ean]) { eans[x.ean] = { ean: x.ean, model: x.model, part: x.part, code: x.code || "" }; sb.from("eans").insert({ ean: x.ean, model: x.model, part: x.part, code: x.code || "" }).then(() => {}); }
  $("dlg").close();
  const foreign = [...new Set(scanned.filter((x) => x.code && !byCode(x.code)).map((x) => x.code))];
  const tell = () => api("notify", { move_id: id, edit: wasEdit, codes: foreign }).catch(() => {});
  await loadMoves(); renderAll();
  if (wasEdit) { tell(); return toast("Changes saved."); }
  // a short moment to take it back; the others are told only after that
  flushNotify(); pendingNotify = { t: setTimeout(flushNotify, 8000), tell };
  toastAction("Saved.", "Undo", async () => {
    if (!pendingNotify || pendingNotify.tell !== tell) return;
    clearTimeout(pendingNotify.t); pendingNotify = null;
    const { error } = await sb.rpc("undo_move", { p_id: id });
    if (error) { tell(); return toast("Too late to undo. You can cancel the move instead.", 5000); }
    await loadMoves(); renderAll(); toast("Undone. The move was not kept.");
  }, 8000);
});
$("dlg").addEventListener("close", () => { editing = null; reading?.abort(); reading = null; if (queue.length) setTimeout(nextInQueue, 50); });

// ---------- reading waybills and unit labels ----------
const norm = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const btuTxt = (b) => b ? (b / 1000) + "k BTU" : "";
let queue = [], qTotal = 0;

function aiReset() { $("aiBox").hidden = true; $("aiBox").innerHTML = ""; $("aiBox").className = "ai"; }
function aiBusy(title, sub) {
  const box = $("aiBox"); box.hidden = false; box.className = "ai";
  box.innerHTML = `<h3><span class="spin" aria-hidden="true"></span>${esc(title)}</h3><p class="muted" style="margin:0">${esc(sub)}</p><button type="button" class="small ghost" id="aiStop" style="margin-top:8px">Stop</button>`;
  $("aiStop").onclick = () => reading?.abort();
}
function aiShow(kind, title, list, okText, fileUrl, isPdf) {
  const box = $("aiBox"); box.hidden = false; box.className = "ai " + kind;
  box.innerHTML = `<h3>${esc(title)}</h3>${okText ? `<p style="margin:0">${esc(okText)}</p>` : ""}${list.length ? `<ul>${list.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}` +
    (fileUrl ? (isPdf ? `<p style="margin:6px 0 0"><a href="${esc(fileUrl)}" target="_blank" rel="noopener">Open the waybill to compare</a></p>` : `<details${kind === "warn" ? " open" : ""}><summary>See the waybill</summary><img alt="The waybill that was read" src="${esc(fileUrl)}"></details>`) : "");
  if (queue.length) {
    box.insertAdjacentHTML("beforeend", `<p class="muted" style="margin:8px 0 0">After you save, the next waybill opens (${queue.length} more). “Cancel” skips this one. <button type="button" class="small ghost" id="qStop">Stop the rest</button></p>`);
    $("qStop").onclick = () => { queue = []; $("qStop").parentNode.remove(); };
  }
}

function fileToB64(blob) {
  return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = no; r.readAsDataURL(blob); });
}
async function shrink(f, max = 2000) {
  const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
}
const isPdfFile = (f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name || "");
async function prepare(f, max) {
  if (isPdfFile(f)) { if (f.size > 9e6) throw new Error("This PDF is too big (over 9 MB)."); return { type: "application/pdf", data: await fileToB64(f), blob: f }; }
  let small;
  try { small = await shrink(f, max); } catch { throw new Error("This file cannot be opened. Use a photo (JPG/PNG) or a PDF."); }
  return { type: "image/jpeg", data: await fileToB64(small), blob: small };
}
async function callReader(kind, files, signal) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(CFG.url + "/functions/v1/reader", {
    method: "POST", signal,
    headers: { "content-type": "application/json", apikey: CFG.key, ...(session ? { authorization: "Bearer " + session.access_token } : {}) },
    body: JSON.stringify({ kind, files, today: today() }),
  });
  let j = {}; try { j = await r.json(); } catch { /* */ }
  if (!r.ok || !j.result) throw new Error(j.error || "Could not read it. Try again, or fill in the form by hand.");
  return j.result;
}

// ----- waybills -----
function startQueue(fs) {
  fs = [...fs].filter(Boolean); if (!fs.length) return;
  if (!myTypes().length) return;
  queue = fs; qTotal = fs.length; nextInQueue();
}
function nextInQueue() { const f = queue.shift(); if (!f) { qTotal = 0; return; } readWaybill(f); }
$("wbBtn").onclick = () => { if (needNet()) return; $("wbIn").value = ""; $("wbIn").click(); };
$("wbIn").onchange = () => startQueue($("wbIn").files || []);
{
  const h = $("hero");
  h.addEventListener("dragover", (e) => { e.preventDefault(); h.classList.add("drag"); });
  h.addEventListener("dragleave", () => h.classList.remove("drag"));
  h.addEventListener("drop", (e) => { e.preventDefault(); h.classList.remove("drag"); startQueue(e.dataTransfer?.files || []); });
}

async function readWaybill(f) {
  openMove(null, "out", true);
  via = "file";
  if (qTotal > 1) $("dTitle").textContent = `Waybill ${qTotal - queue.length} of ${qTotal}`;
  aiBusy(`Reading “${f.name || "waybill"}”…`, "This usually takes 10–40 seconds. You can wait here.");
  const ctl = new AbortController(); reading = ctl;
  const url = URL.createObjectURL(f), pdf = isPdfFile(f);
  try {
    const file = await prepare(f, 2000);
    const r = await callReader("waybill", [{ type: file.type, data: file.data }], ctl.signal);
    if (ctl.signal.aborted) { if (reading === ctl) reading = null; return; }
    if (reading === ctl) reading = null;
    readFile = { blob: file.blob, pdf }; $("dFile").hidden = false;
    applyWaybill(r, url, pdf);
  } catch (e) {
    if (reading === ctl) reading = null;
    if (!$("dlg").open) return;
    if (ctl.signal.aborted) return aiShow("warn", "Reading stopped.", ["Please fill in the form by hand."], "", url, pdf);
    aiShow("warn", "Could not read this waybill", [e.message, "Please fill in the form by hand."], "", url, pdf);
  }
}

function matchCustomer(name, known) {
  if (typeof name !== "string" || !name.trim()) return "";
  const u = name.trim().toUpperCase();
  return known.find((k) => k.toUpperCase() === u) || "";
}
function applyWaybill(r, url, pdf) {
  const issues = [], codes = new Set(models.map((m) => m.code)), known = knownCustomers();
  if (!r || typeof r !== "object") return aiShow("warn", "Could not understand the document", ["Please fill in the form by hand."], "", url, pdf);
  const allowed = myTypes();
  let t = ["out", "in", "ret", "back"].includes(r.type) ? r.type : "";
  let sure = true;
  if (!t) { issues.push("The type of move is not clear. Please select it below."); t = allowed.includes("out") ? "out" : allowed[0]; sure = false; }
  else if (!allowed.includes(t)) { issues.push(`This looks like “${TYPES[t].long}”, which you cannot enter. Please check.`); t = allowed[0]; sure = false; }
  setType(t, sure);
  const d = typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : "";
  if (!d) issues.push("The date could not be read. Please enter it.");
  else { const days = (new Date(d) - new Date(today())) / 864e5; if (days > 2 || days < -400) issues.push(`The date ${fmtD(d)} looks wrong. Please check it.`); }
  $("dDate").value = d || today();
  const w = String(r.waybill ?? "").replace(/[^0-9A-Za-z/-]/g, "");
  $("dWay").value = w;
  if (!w && t === "out") issues.push("The waybill number could not be read.");
  const dup = w && moves.find((m) => m.waybill === w && m.type === t && !m.cancelled_at);
  if (dup) issues.push(`CAREFUL: waybill ${w} is already entered (${fmtD(dup.date)}, ${dup.customer || whoOf(dup)}). You probably do not need it again.`);

  let head = matchCustomer(r.customer, known) || matchCustomer(r.customer_written, known);
  let headNew = false;
  if (TYPES[t].cust) {
    if (!head && r.customer_written) { head = String(r.customer_written).trim().toUpperCase(); headNew = true; }
    else if (!head) issues.push("The customer could not be read. Please write it on each line.");
  }

  const lines = [];
  for (const it of Array.isArray(r.items) ? r.items : []) {
    const m = typeof it?.model === "string" ? it.model.trim() : "";
    const q = Number(it?.qty);
    if (!codes.has(m)) { issues.push(`“${it?.text || "?"}” is not a known model${it?.btu ? " (" + it.btu + " BTU)" : ""}. Add it by hand.`); continue; }
    let c = TYPES[t].cust ? head : "", isNew = headNew;
    if (TYPES[t].cust && (it.line_customer || it.line_customer_written)) {
      const lc = matchCustomer(it.line_customer, known) || matchCustomer(it.line_customer_written, known);
      c = lc || String(it.line_customer_written).trim().toUpperCase(); isNew = !lc;
    }
    const notes = [];
    if (isNew && c) notes.push(`New customer “${c}” – check the spelling.`);
    let qty = q;
    if (!Number.isInteger(q) || q < 1) { qty = 1; notes.push("The number could not be read – check it."); }
    const same = !notes.length && lines.find((x) => x.model === m && x.customer === c && !x.note);
    if (same) same.qty += qty; else lines.push({ model: m, qty, customer: c, note: notes.join(" ") });
  }
  if (!lines.length) issues.push("No air-conditioner units were found on the document.");
  $("lines").innerHTML = "";
  if (lines.length) for (const l of lines) addLine(l);
  else addLine({ customer: head });
  $("dNote").value = r.project ? "Project: " + r.project : "";
  const extras = (Array.isArray(r.ignored) ? r.ignored : []).map((x) => String(x).trim()).filter(Boolean);
  $("dExtras").value = extras.join("\n");
  for (const p of (Array.isArray(r.problems) ? r.problems : []).slice(0, 3)) if (typeof p === "string" && p.trim()) issues.push(p.trim());
  if (r.confident === false && !issues.length) issues.push("The reading is not sure about everything. Please check all the fields.");
  checkStock();
  const lineNotes = lines.filter((l) => l.note).length;
  const more = extras.length ? `Other materials found: ${extras.length} (see below the units).` : "";
  if (issues.length) aiShow("warn", "Please check", issues, [lineNotes ? "Also see the orange notes under the lines." : "", more].filter(Boolean).join(" "), url, pdf);
  else if (lineNotes) aiShow("warn", "Read it ✓ – check the orange notes", [], [more, "Compare with the waybill and press “Save”."].filter(Boolean).join(" "), url, pdf);
  else aiShow("ok", "Read it ✓", [], [more, "Compare with the waybill and press “Save”."].filter(Boolean).join(" "), url, pdf);
}

// ----- unit labels -----
const isForeign = (x) => !!x.code && !byCode(x.code);
function byCode(code) {
  const c = norm(code); if (c.length < 6) return null;
  for (const m of models) { if (norm(m.indoor) === c) return { model: m.code, part: "in" }; if (norm(m.outdoor) === c) return { model: m.code, part: "out" }; }
  return null;
}
function partChoices() {
  const o = [];
  for (const m of models.filter((m) => m.active && !m.part_of)) {
    o.push([m.code + "|in", `${m.code} ${btuTxt(m.btu)} · indoor${m.indoor ? " (" + m.indoor + ")" : ""}`]);
    o.push([m.code + "|out", `${m.code} ${btuTxt(m.btu)} · outdoor${m.outdoor ? " (" + m.outdoor + ")" : ""}`]);
  }
  return o;
}
function soldSerials() {
  const st = {};
  const list = [...moves].sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
  for (const m of list) {
    if ((editing && m.id === editing.id) || m.cancelled_at) continue;
    for (const x of m.serials || []) {
      const k = norm(x.serial); if (!k) continue;
      if (m.type === "out" || m.type === "back") st[k] = m; else if (m.type === "ret" || m.type === "in") delete st[k];
    }
  }
  return st;
}
const partName = (p) => (p === "in" ? "indoor" : "outdoor");
// half units: model + part scanned more often than its other half
function halves() {
  const cnt = {};
  for (const x of scanned) { if (!x.model) continue; const c = (cnt[x.model] ??= { in: 0, out: 0 }); c[x.part === "in" ? "in" : "out"]++; }
  const out = [];
  for (const [mo, c] of Object.entries(cnt)) { const sets = Math.min(c.in, c.out); for (const part of ["in", "out"]) if (c[part] > sets) out.push({ mo, part, n: c[part] - sets, sets }); }
  return out;
}
const halfOpen = () => halves().filter((h) => !halfAns[h.mo + "|" + h.part]);
function renderHalf() {
  const box = $("halfBox"), ch = partChoices();
  const unk = scanned.map((x, i) => [x, i]).filter(([x]) => !x.model && !isForeign(x));
  const hs = halves();
  let h = "";
  for (const [x, i] of unk) h += `<div class="ask"><p><b>Unknown unit</b>${x.code ? " · " + esc(x.code) : ""}</p><select data-fix="${i}" aria-label="Model of this unit"><option value="">Choose the model…</option>${ch.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</select></div>`;
  for (const x of hs) {
    const k = x.mo + "|" + x.part, a = halfAns[k], pn = partName(x.part);
    h += `<div class="ask${a ? "" : " open"}"><p><b>${esc(x.mo)}</b> – ${x.n === 1 ? "only the " + pn + " unit was scanned" : x.n + " " + pn + " units without their other part"}.</p>
      <div class="seg"><button type="button" data-half="${esc(k)}" data-v="set" aria-pressed="${a === "set"}">Full set</button><button type="button" data-half="${esc(k)}" data-v="part" aria-pressed="${a === "part"}">${pn === "indoor" ? "Indoor" : "Outdoor"} unit only</button></div></div>`;
  }
  box.innerHTML = h; box.hidden = !h;
}
function renderScan() {
  renderHalf();
  const box = $("scanBox"); box.hidden = !scanned.length;
  if (!scanned.length) { box.innerHTML = ""; return; }
  const sold = soldSerials(), open = box.querySelector("details")?.open;
  const missing = scanned.filter((x) => !x.serial).length;
  const rows = scanned.map((x, i) => {
    const s = sold[norm(x.serial)];
    const warn = s && draftType === "out" ? `Already dispatched on ${fmtD(s.date)}${s.customer ? " (" + s.customer + ")" : ""}` : isForeign(x) ? `Code ${x.code} is not one of our models. The others will be told when you save.` : "";
    const name = x.model ? `${esc(x.model)} · ${partName(x.part)}` : isForeign(x) ? esc(x.code) : "Unknown unit";
    const ser = x.serial ? `<span class="sn">${esc(x.serial)}</span>`
      : typing === i ? `<span class="sntype"><input data-sertxt="${i}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Serial number"><button type="button" class="small primary" data-serok="${i}">OK</button></span>`
      : `<span class="snno">No serial</span> <button type="button" class="small ghost" data-serphoto="${i}">${ic("camera")}Photo</button><button type="button" class="linkbtn" data-sertype="${i}">Type it</button>`;
    return `<div class="sl${warn ? " bad" : ""}"><div><b>${name}</b><div>${ser}</div>${warn ? `<div class="err">${ic("alert")}${esc(warn)}</div>` : ""}</div><button type="button" class="linkbtn rm" data-unscan="${i}">Remove</button></div>`;
  }).join("");
  box.innerHTML = `<details${open || typing >= 0 || scanned.some((x) => sold[norm(x.serial)] && draftType === "out") ? " open" : ""}><summary>Serial numbers (optional) · ${scanned.length - missing} of ${scanned.length}</summary>
    <p class="muted small">Tip: photograph the white sticker with the barcode.</p>${rows}</details>`;
  if (typing >= 0) box.querySelector("[data-sertxt]")?.focus();
}
function scanToLines() {
  const lines = {};
  for (const x of scanned) if (x.model) lines[x.model] ??= 0;
  for (const mo of Object.keys(lines)) { const c = scanned.filter((x) => x.model === mo); lines[mo] = Math.min(c.filter((x) => x.part === "in").length, c.filter((x) => x.part !== "in").length); }
  for (const h of halves()) {
    const a = halfAns[h.mo + "|" + h.part];
    if (a === "set") lines[h.mo] += h.n;
    else if (a === "part") { const pm = models.find((z) => z.part_of === h.mo && z.part === h.part); if (pm) lines[pm.code] = (lines[pm.code] || 0) + h.n; else lines[h.mo] += h.n; }
  }
  const ent = Object.entries(lines).filter(([, q]) => q > 0);
  const cust = readLines().map((l) => l.customer).find(Boolean) || "";
  $("lines").innerHTML = "";
  for (const [model, qty] of ent) addLine({ model, qty, customer: cust });
  if (!ent.length) addLine();
  checkStock();
}
function foundText() {
  const parts = [];
  const byMo = {};
  for (const x of scanned) if (x.model) (byMo[x.model] ??= []).push(x.part);
  for (const [mo, ps] of Object.entries(byMo)) {
    const i = ps.filter((p) => p === "in").length, o = ps.length - i, sets = Math.min(i, o);
    if (sets) parts.push(`${mo} ${sets === 1 ? "set" : sets + " sets"}`);
    if (i > sets) parts.push(`${mo} indoor${i - sets > 1 ? " × " + (i - sets) : ""}`);
    if (o > sets) parts.push(`${mo} outdoor${o - sets > 1 ? " × " + (o - sets) : ""}`);
  }
  return parts.join(", ");
}
function afterScan(extra) {
  scanToLines();
  const f = foundText(), unk = scanned.filter((x) => !x.model && !isForeign(x)).length;
  const list = [...extra];
  if (f && unk) list.unshift(`${unk === 1 ? "1 unit" : unk + " units"} not recognised – choose the model below.`);
  if (!scanned.length) aiShow("warn", "No label found", list.length ? list : ["Take the photo close to the white sticker with the barcode."], "");
  else if (list.length) aiShow("warn", f ? "Found: " + f : "Please choose the model below", list, "");
  else aiShow("ok", "Found: " + f, [], "");
  renderScan();
}
// the phone itself offers: take a photo, photo library or files
function pickLabels() { $("scanIn").value = ""; $("scanIn").click(); }
$("scanBtn").onclick = () => { if (needNet()) return; pickLabels(); };
$("dScan").onclick = pickLabels;
$("scanIn").onchange = () => {
  const fs = [...($("scanIn").files || [])]; if (!fs.length) return;
  if (!$("dlg").open) { queue = []; openMove(null, "out", true); setType(draftType, false); via = "scan"; } // the move opens only once there is a photo
  scanFiles(fs);
};
$("halfBox").addEventListener("click", (e) => {
  const b = e.target.closest("[data-half]"); if (!b) return;
  halfAns[b.dataset.half] = b.dataset.v; scanDirty = true; scanToLines(); renderHalf();
});
$("halfBox").addEventListener("change", (e) => {
  const i = e.target.dataset.fix; if (i === undefined || !e.target.value) return;
  const [mo, part] = e.target.value.split("|"), x = scanned[+i];
  for (const y of scanned) if (y === x || (x.ean && y.ean === x.ean && !y.model)) { y.model = mo; y.part = part; y.learn = !!y.ean; }
  scanDirty = true; afterScan([]);
});
function setSerial(i, v) {
  v = String(v || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!v) return false;
  if (scanned.some((y, j) => j !== i && norm(y.serial) === norm(v))) { toast("This serial is already in the list."); return false; }
  scanned[i].serial = v; scanDirty = true; typing = -1; renderScan(); return true;
}
$("scanBox").addEventListener("click", (e) => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.unscan !== undefined) { scanned.splice(+t.dataset.unscan, 1); typing = -1; scanDirty = true; afterScan([]); }
  else if (t.dataset.sertype !== undefined) { typing = +t.dataset.sertype; renderScan(); }
  else if (t.dataset.serok !== undefined) setSerial(+t.dataset.serok, $("scanBox").querySelector("[data-sertxt]")?.value);
  else if (t.dataset.serphoto !== undefined) { serFor = +t.dataset.serphoto; $("serCam").value = ""; $("serCam").click(); }
});
$("scanBox").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset.sertxt !== undefined) { e.preventDefault(); setSerial(+e.target.dataset.sertxt, e.target.value); } });
$("serCam").onchange = async () => {
  const f = $("serCam").files?.[0], i = serFor; if (!f || i < 0 || !scanned[i]) return;
  const btn = $("scanBox").querySelector(`[data-serphoto="${i}"]`); if (btn) { btn.disabled = true; btn.textContent = "Reading…"; }
  try {
    const x = await prepare(f, 1800);
    const r = await callReader("labels", [{ type: x.type, data: x.data }]);
    const l = (Array.isArray(r?.labels) ? r.labels : []).find((z) => typeof z.serial === "string" && z.serial.trim());
    if (!l || !setSerial(i, l.serial)) { if (!l) toast("The serial could not be read. Try closer, or type it."); renderScan(); }
  } catch { toast("The serial could not be read. Try again, or type it."); renderScan(); }
};

async function scanFiles(fs) {
  const extra = [];
  if (fs.length > 6) { extra.push("Only the first 6 photos were read. Add the others separately."); fs = fs.slice(0, 6); }
  if (via === "manual" && !editing) via = "scan";
  aiBusy(fs.length === 1 ? "Reading the label…" : `Reading ${fs.length} photos…`, "This usually takes 10–30 seconds.");
  reading?.abort(); const ctl = new AbortController(); reading = ctl;
  try {
    const files = [];
    for (const f of fs) { if (isPdfFile(f)) throw new Error("Please take a photo of the label (not a PDF)."); const x = await prepare(f, 1800); files.push({ type: x.type, data: x.data }); }
    const r = await callReader("labels", files, ctl.signal);
    if (ctl.signal.aborted) { if (reading === ctl) reading = null; return; }
    if (reading === ctl) reading = null;
    const have = new Set(scanned.map((x) => norm(x.serial)).filter(Boolean));
    let added = 0;
    for (const l of Array.isArray(r?.labels) ? r.labels : []) {
      const serial = typeof l.serial === "string" ? l.serial.trim().toUpperCase().replace(/\s+/g, " ") : "";
      const ean = String(l.ean || "").replace(/\D/g, ""), k = typeof l.k === "string" ? l.k.trim().toUpperCase() : "", code = typeof l.model_code === "string" ? l.model_code.trim().toUpperCase() : "";
      if (!serial && !ean && !k && !code) continue;
      if (serial && have.has(norm(serial))) { extra.push(`Serial ${serial} is already in the list.`); continue; }
      if (serial) have.add(norm(serial));
      let hit = byCode(code) || (ean && eans[ean] ? { model: eans[ean].model, part: eans[ean].part } : null);
      if (!hit && ean) { const same = scanned.find((y) => y.ean === ean && y.model); if (same) hit = { model: same.model, part: same.part }; }
      scanned.push({ serial, ean, k, code, model: hit?.model || "", part: hit?.part || (l.part === "indoor" ? "in" : l.part === "outdoor" ? "out" : ""), learn: !hit && !!ean });
      added++;
    }
    if (!added) extra.push("No label was found in this photo. Take it close to the white sticker with the barcode.");
    if (added) scanDirty = true;
    afterScan(extra);
  } catch (e) {
    if (reading === ctl) reading = null;
    if (!$("dlg").open || ctl.signal.aborted) { if ($("dlg").open) aiShow("warn", "Reading stopped.", [], ""); return; }
    aiShow("warn", "Could not read the label", [e.message, "You can choose the model and number by hand."], "");
  }
}

// ---------- history of changes: old values crossed out in red, new values next to them ----------
async function openHistory(m) {
  if (!m) return;
  const box = $("histList"); box.innerHTML = '<p class="muted">Loading…</p>';
  $("histWhat").textContent = `${fmtD(m.date)} · ${TYPES[m.type]?.long || m.type}${m.waybill ? " · waybill " + m.waybill : ""}`;
  $("histDlg").showModal();
  const { data, error } = await sb.from("move_edits").select("*").eq("move_id", m.id).order("edited_at", { ascending: false });
  if (error) { box.innerHTML = '<p class="muted">Could not load the changes. Check the internet.</p>'; return; }
  if (!data.length) { box.innerHTML = '<p class="muted">This move was edited before changes were recorded, so the old values are not known.</p>'; return; }
  box.innerHTML = data.map((e) => `<div class="hist"><p class="hwho">Edited by <b>${esc(nameOf(e.edited_by) || "—")}</b> · ${fmtDT(e.edited_at)}</p>${diffRows(e.before, e.after)}</div>`).join("");
}
function diffRows(a, b) {
  const rows = [], row = (label, o, n) => rows.push(`<div class="hrow"><span class="hl">${esc(label)}</span><span>${o !== "" ? `<del>${esc(o)}</del>` : ""}${o !== "" && n !== "" ? " " : ""}${n !== "" ? `<ins>${esc(n)}</ins>` : ""}</span></div>`);
  const v = (x) => (x == null ? "" : String(x));
  if (v(a.type) !== v(b.type)) row("Type", TYPES[a.type]?.long || v(a.type), TYPES[b.type]?.long || v(b.type));
  if (v(a.date) !== v(b.date)) row("Date", fmtD(v(a.date)), fmtD(v(b.date)));
  if (v(a.waybill) !== v(b.waybill)) row("Waybill", v(a.waybill), v(b.waybill));
  const line = (i) => `${i.model} × ${Math.abs(i.qty)}${i.customer ? " → " + i.customer : ""}`;
  const ai = (a.items || []).map(line), bi = (b.items || []).map(line);
  const gone = ai.filter((x) => !bi.includes(x)), added = bi.filter((x) => !ai.includes(x));
  if (gone.length || added.length) row("Units", gone.join(", "), added.join(", "));
  if (v(a.note) !== v(b.note)) row("Note", v(a.note), v(b.note));
  const ae = (a.extras || []).join(", "), be = (b.extras || []).join(", ");
  if (ae !== be) row("Other materials", ae, be);
  return rows.join("") || '<p class="muted small">No visible change.</p>';
}

// ---------- model page ----------
let mdCode = "";
function openModel(code) {
  const m = byCode(code) || { code }, st = stockMap(), q = st[code] || 0, y = today().slice(0, 4);
  mdCode = code;
  $("mdTitle").textContent = code;
  $("mdSub").textContent = [grpName(m.grp), m.part_of ? (m.part === "in" ? "Indoor unit only" : "Outdoor unit only") : m.btu ? m.btu.toLocaleString("en-GB") + " BTU" : ""].filter(Boolean).join(" · ");
  const live = moves.filter((x) => !x.cancelled_at);
  const sum = (t) => live.filter((x) => x.type === t && x.date.startsWith(y)).reduce((a, x) => a + x.move_items.filter((i) => i.model === code).reduce((b, i) => b + Math.abs(i.qty), 0), 0);
  const isLow = m.active && !m.part_of && q <= low();
  const recent = moves.filter((x) => x.move_items.some((i) => i.model === code)).slice(0, 6);
  const sers = moves.filter((x) => !x.cancelled_at).flatMap((x) => (x.serials || []).filter((s) => s.serial && s.model === code).map((s) => ({ s, x }))).slice(0, 10);
  $("mdBody").innerHTML = `
    <div class="mdq${isLow ? " low" : ""}"><b>${q}</b> units in stock${isLow ? ` <span class="flag">${q <= 0 ? "None left" : "Low"}</span>` : ""}</div>
    <p class="mdl">This year</p>
    <div class="mdstats">
      <div><b>${sum("in")}</b><span>Stock transfer</span></div><div><b>${sum("out")}</b><span>Dispatched</span></div>
      <div><b>${sum("ret")}</b><span>Customer return</span></div><div><b>${sum("back")}</b><span>To Europlumb</span></div>
    </div>
    <p class="mdl">Latest moves</p>
    ${recent.length ? `<div class="mdrows">${recent.map((x) => { const n = x.move_items.filter((i) => i.model === code).reduce((a, i) => a + Math.abs(i.qty), 0), sg = TYPES[x.type]?.s || 0;
      const cu = [...new Set(x.move_items.filter((i) => i.model === code).map((i) => lineCust(x, i)).filter(Boolean))].join(", ");
      return `<div class="${x.cancelled_at ? "cx" : ""}"><span>${fmtD(x.date)}</span><span>${esc(TYPES[x.type]?.l || x.type)}${cu ? " · " + esc(cu) : ""}</span><b>${sg < 0 ? "−" : "+"}${n}</b></div>`; }).join("")}</div>` : '<p class="muted small">No moves yet.</p>'}
    ${sers.length ? `<p class="mdl">Serial numbers</p><div class="mdrows">${sers.map(({ s, x }) => `<div><span>${fmtD(x.date)}</span><span class="mono">${esc(s.serial)}</span><span>${esc(lineCust(x, x.move_items.find((i) => i.model === code) || {}) || TYPES[x.type]?.l || "")}</span></div>`).join("")}</div>` : ""}`;
  $("modelDlg").showModal();
}
$("mdMoves").onclick = () => { $("modelDlg").close(); openMovesFor({ model: mdCode }); };
$("mdRep").onclick = () => { $("modelDlg").close(); openReports({ k: "flow", model: mdCode }); };

// ---------- reports (Excel or PDF, for everyone) ----------
const REPORTS = [
  { k: "stock", n: "Stock on a date", d: "Units of each model in the warehouse on the chosen date.", one: true },
  { k: "flow", n: "Stock movement", d: "For each model: stock at the start, in, out and stock at the end." },
  { k: "inm", n: "Stock transfers by month", d: "Units received from Europlumb, month by month." },
  { k: "outm", n: "Dispatches by month", d: "Units dispatched to customers, month by month." },
  { k: "cust", n: "Customers", d: "What each customer received and returned." },
  { k: "moves", n: "All moves", d: "Every move in the period, one line per model." },
  { k: "serials", n: "Serial numbers", d: "Which serial number went to which customer." },
];
let repK = "flow";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function openReports(o = {}) {
  closeMenu();
  repK = o.k || repK;
  $("repList").innerHTML = REPORTS.map((r) => `<label class="rep${r.k === repK ? " on" : ""}"><input type="radio" name="rep" value="${r.k}"${r.k === repK ? " checked" : ""}><span><b>${r.n}</b><small>${r.d}</small></span></label>`).join("");
  $("rModel").innerHTML = '<option value="">All models</option>' + models.filter((m) => m.active || moves.some((x) => x.move_items.some((i) => i.model === m.code))).map((m) => `<option>${esc(m.code)}</option>`).join("");
  $("rModel").value = o.model || "";
  if (o.k === "flow" && o.model) $("rPeriod").value = "ty";
  if (!$("rOn").value) $("rOn").value = today();
  $("rErr").textContent = ""; repUi();
  $("repDlg").showModal();
}
$("repBtn").onclick = () => openReports();
$("repList").addEventListener("change", (e) => { repK = e.target.value; for (const l of $("repList").children) l.classList.toggle("on", l.querySelector("input").checked); repUi(); });
$("rPeriod").onchange = repUi;
function repUi() {
  const r = REPORTS.find((x) => x.k === repK);
  $("rOne").hidden = !r.one; $("rPeriod").hidden = !!r.one; document.querySelector('label[for="rPeriod"]').hidden = !!r.one;
  $("rDates").hidden = r.one || $("rPeriod").value !== "cu";
  if ($("rPeriod").value === "cu" && !$("rFrom").value) { const [a, b] = period("ty"); $("rFrom").value = a; $("rTo").value = b; }
  $("rInfo").textContent = r.one ? "" : "Cancelled moves are not counted.";
}
function period(v) {
  const t = today(), y = +t.slice(0, 4), mo = +t.slice(5, 7), pad = (n) => String(n).padStart(2, "0");
  const end = (yy, mm) => `${yy}-${pad(mm)}-${pad(new Date(yy, mm, 0).getDate())}`;
  if (v === "tm") return [`${y}-${pad(mo)}-01`, end(y, mo)];
  if (v === "lm") { const yy = mo === 1 ? y - 1 : y, mm = mo === 1 ? 12 : mo - 1; return [`${yy}-${pad(mm)}-01`, end(yy, mm)]; }
  if (v === "ty") return [`${y}-01-01`, `${y}-12-31`];
  if (v === "ly") return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  if (v === "all") return [moves.reduce((a, x) => (x.date < a ? x.date : a), t), t];
  return [$("rFrom").value, $("rTo").value];
}
const order = (codes) => [...codes].sort((a, b) => { const ia = models.findIndex((m) => m.code === a), ib = models.findIndex((m) => m.code === b); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b); });
function buildReport() {
  const r = REPORTS.find((x) => x.k === repK), fm = $("rModel").value;
  const okM = (c) => !fm || c === fm || byCode(c)?.part_of === fm;
  const live = moves.filter((x) => !x.cancelled_at);
  let from, to;
  if (r.one) { from = to = $("rOn").value; if (!to) throw new Error("Please pick the date."); }
  else { [from, to] = period($("rPeriod").value); if (!from || !to) throw new Error("Please pick both dates."); if (from > to) throw new Error("The first date is after the second."); }
  const sub = (r.one ? "On " + fmtD(to) : fmtD(from) + " – " + fmtD(to)) + (fm ? " · " + fm : " · All models");
  const inP = (x) => x.date >= from && x.date <= to;
  const items = (pred) => live.filter(pred).flatMap((x) => x.move_items.filter((i) => okM(i.model)).map((i) => ({ x, i, n: Math.abs(i.qty), sg: (TYPES[x.type]?.s || 0) * i.qty })));
  let head, rows, foot = null, land = false;
  const sumCol = (rs, k) => rs.reduce((a, row) => a + (+row[k] || 0), 0);
  if (repK === "stock") {
    const st = {};
    for (const { i, sg } of items((x) => x.date <= to)) st[i.model] = (st[i.model] || 0) + sg;
    const codes = order(new Set([...Object.keys(st).filter((c) => st[c]), ...models.filter((m) => m.active && !m.part_of && okM(m.code)).map((m) => m.code)]));
    head = ["Model", "Group", "Units"];
    rows = codes.map((c) => [c, grpName(byCode(c)?.grp) || "", st[c] || 0]);
    foot = ["Total", "", sumCol(rows, 2)];
  } else if (repK === "flow") {
    const z = () => ({ start: 0, in: 0, ret: 0, out: 0, back: 0, adj: 0 }), t = {};
    for (const { x, i, sg, n } of items((x) => x.date <= to)) {
      const o = (t[i.model] ||= z());
      if (x.date < from) o.start += sg; else if (x.type === "adj") o.adj += sg; else o[x.type] += n;
    }
    head = ["Model", "At start", "Stock transfer", "Customer return", "Dispatched", "To Europlumb", "Correction", "At end"];
    rows = order(Object.keys(t)).map((c) => { const o = t[c]; return [c, o.start, o.in, o.ret, o.out, o.back, o.adj, o.start + o.in + o.ret - o.out - o.back + o.adj]; })
      .filter((row) => row.slice(1).some((v) => v));
    foot = ["Total", ...[1, 2, 3, 4, 5, 6, 7].map((k) => sumCol(rows, k))];
    land = true;
  } else if (repK === "inm" || repK === "outm") {
    const ty = repK === "inm" ? "in" : "out", months = [];
    for (let d = new Date(+from.slice(0, 4), +from.slice(5, 7) - 1, 1); d <= new Date(+to.slice(0, 4), +to.slice(5, 7) - 1, 1); d.setMonth(d.getMonth() + 1)) months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    if (months.length > 36) throw new Error("Please choose 36 months or fewer.");
    const t = {};
    for (const { x, i, n } of items((x) => x.type === ty && inP(x))) { const o = (t[i.model] ||= {}); o[x.date.slice(0, 7)] = (o[x.date.slice(0, 7)] || 0) + n; }
    head = ["Model", ...months.map((m) => MON[+m.slice(5) - 1] + " " + m.slice(2, 4)), "Total"];
    rows = order(Object.keys(t)).map((c) => { const v = months.map((m) => t[c][m] || 0); return [c, ...v, v.reduce((a, b) => a + b, 0)]; });
    foot = ["Total", ...head.slice(1).map((_, k) => sumCol(rows, k + 1))];
    land = months.length > 6;
  } else if (repK === "cust") {
    const t = {};
    for (const { x, i, n } of items((x) => (x.type === "out" || x.type === "ret") && inP(x))) {
      const k = (lineCust(x, i) || "(no name)") + "\u0000" + i.model, o = (t[k] ||= { out: 0, ret: 0, last: "" });
      o[x.type] += n; if (x.date > o.last) o.last = x.date;
    }
    head = ["Customer", "Model", "Dispatched", "Returned", "Net", "Last move"];
    rows = Object.keys(t).sort((a, b) => a.localeCompare(b)).map((k) => { const [c, mo] = k.split("\u0000"), o = t[k]; return [c, mo, o.out, o.ret, o.out - o.ret, fmtD(o.last)]; });
    foot = ["Total", "", sumCol(rows, 2), sumCol(rows, 3), sumCol(rows, 4), ""];
  } else if (repK === "moves") {
    head = ["Date", "Type", "Customer", "Waybill", "Model", "Units", "Entered by", "Note"];
    rows = items(inP).sort((a, b) => a.x.date.localeCompare(b.x.date) || a.x.created_at.localeCompare(b.x.created_at))
      .map(({ x, i, n }) => [fmtD(x.date), TYPES[x.type]?.long || x.type, lineCust(x, i), x.waybill || "", i.model, (TYPES[x.type]?.s || 0) * i.qty < 0 ? -n : n, whoOf(x), x.note || ""]);
    land = true;
  } else if (repK === "serials") {
    head = ["Date", "Type", "Customer", "Waybill", "Model", "Serial number"];
    rows = live.filter(inP).flatMap((x) => (x.serials || []).filter((s) => s.serial && okM(s.model || "")).map((s) => [fmtD(x.date), TYPES[x.type]?.long || x.type, lineCust(x, x.move_items.find((i) => i.model === s.model) || {}), x.waybill || "", s.model || "", s.serial]))
      .sort((a, b) => a[0].split("/").reverse().join().localeCompare(b[0].split("/").reverse().join()));
    land = true;
  }
  if (!rows.length) throw new Error("Nothing to show for this period and model.");
  return { title: r.n, sub, head, rows, foot, land, file: `Paphos ${r.n} ${r.one ? to : from + " to " + to}${fm ? " " + fm : ""}` };
}
function stamp() { return `Created ${fmtD(today())} ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} by ${me.display_name || ""}`; }
async function repRun(kind) {
  $("rErr").textContent = "";
  let rep; try { rep = buildReport(); } catch (e) { return ($("rErr").textContent = e.message); }
  const btn = $(kind === "pdf" ? "rPdf" : "rXls"); btn.disabled = true;
  try { await (kind === "pdf" ? makePdf(rep) : makeXls(rep)); }
  catch { $("rErr").textContent = "Could not make the file. Check the internet and try again."; }
  btn.disabled = false;
}
$("rXls").onclick = () => repRun("xls");
$("rPdf").onclick = () => repRun("pdf");
$("repForm").addEventListener("submit", (e) => e.preventDefault());
function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
async function makeXls(r) {
  if (!window.XLSX) await loadScript("vendor/xlsx-0.18.5.full.min.js");
  const aoa = [["Europlumb · Warehouse in Paphos"], [r.title], [r.sub], [stamp()], [], r.head, ...r.rows];
  if (r.foot) aoa.push(r.foot);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = r.head.map((h, k) => ({ wch: Math.min(40, Math.max(String(h).length, ...r.rows.map((row) => String(row[k] ?? "").length)) + 2) }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 5, c: 0 }, e: { r: 5 + r.rows.length, c: r.head.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, r.title.slice(0, 31));
  XLSX.writeFile(wb, r.file + ".xlsx");
}
let fontB64 = null;
async function fontData() {
  if (fontB64) return fontB64;
  const b64 = async (u) => { const buf = new Uint8Array(await (await fetch(u)).arrayBuffer()); let s = ""; for (let k = 0; k < buf.length; k += 0x8000) s += String.fromCharCode(...buf.subarray(k, k + 0x8000)); return btoa(s); };
  fontB64 = await Promise.all([b64("vendor/fonts/LiberationSans-Regular.ttf"), b64("vendor/fonts/LiberationSans-Bold.ttf")]);
  return fontB64;
}
async function makePdf(r) {
  if (!window.jspdf) await loadScript("vendor/jspdf-2.5.2.min.js");
  if (!window.jspdf.jsPDF.API.autoTable) await loadScript("vendor/jspdf-autotable-3.8.4.min.js");
  const [reg, bold] = await fontData();
  const doc = new window.jspdf.jsPDF({ orientation: r.land ? "landscape" : "portrait", unit: "mm", format: "a4" });
  doc.addFileToVFS("LS.ttf", reg); doc.addFont("LS.ttf", "LS", "normal");
  doc.addFileToVFS("LSB.ttf", bold); doc.addFont("LSB.ttf", "LS", "bold");
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  doc.setFont("LS", "normal"); doc.setFontSize(9); doc.setTextColor(110); doc.text("Europlumb · Warehouse in Paphos", 14, 14);
  doc.setFont("LS", "bold"); doc.setFontSize(16); doc.setTextColor(20); doc.text(r.title, 14, 22);
  doc.setFont("LS", "normal"); doc.setFontSize(10); doc.setTextColor(80); doc.text(r.sub, 14, 28);
  const num = r.head.map((_, k) => r.rows.every((row) => typeof row[k] === "number"));
  const cs = {}; num.forEach((n, k) => { if (n) cs[k] = { halign: "right" }; });
  doc.autoTable({
    head: [r.head], body: r.rows, foot: r.foot ? [r.foot] : undefined, startY: 33, showFoot: "lastPage",
    styles: { font: "LS", fontSize: r.head.length > 9 ? 7.5 : 9, cellPadding: 1.8, lineColor: [225, 229, 238], lineWidth: 0.1 },
    headStyles: { fillColor: [32, 53, 125], textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: [235, 239, 248], textColor: 20, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [248, 249, 252] }, columnStyles: cs,
    didParseCell: (d) => { if ((d.section === "head" || d.section === "foot") && num[d.column.index]) d.cell.styles.halign = "right"; },
    margin: { left: 14, right: 14, bottom: 16 },
  });
  const n = doc.getNumberOfPages(), st = stamp();
  for (let k = 1; k <= n; k++) { doc.setPage(k); doc.setFont("LS", "normal"); doc.setFontSize(8); doc.setTextColor(120); doc.text(st, 14, H - 8); doc.text(`Page ${k} of ${n}`, W - 14, H - 8, { align: "right" }); }
  doc.save(r.file + ".pdf");
}

// ---------- admin ----------
function renderAdmin() {
  $("peopleList").innerHTML = `<div class="tscroll"><table><thead><tr><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${people.map((p) => `
    <tr><td><b>${esc(p.display_name)}</b>${p.id === me.id ? " (you)" : ""}<div class="muted" data-login="${p.id}"></div><div class="muted">${esc(permSummary(p))}</div></td>
    <td>${p.role === "admin" ? "Administrator" : "Staff"}</td><td>${p.active ? "Active" : "<b style='color:var(--red)'>Switched off</b>"}</td>
    <td class="row"><button class="small ghost" data-who="${esc(p.display_name)}">Their moves</button><button class="small ghost" data-perm="${p.id}">${p.role === "admin" ? "Notifications" : "What can they do?"}</button>${p.id === me.id ? "" : `<button class="small ghost" data-pw="${p.id}">New password</button><button class="small ${p.active ? "red" : ""}" data-act="${p.id}">${p.active ? "Switch off" : "Switch on"}</button>`}</td></tr>`).join("")}</tbody></table></div>`;
  api("list_logins").then((r) => {
    for (const u of r.users) {
      const el = document.querySelector(`[data-login="${u.id}"]`); if (!el) continue;
      el.innerHTML = "User name: <b>" + esc(u.login) + "</b>" + (u.id === me.id ? "" : " · Password: " + (u.pw ? `<b class="pwv" hidden>${esc(u.pw)}</b><button type="button" class="linkbtn" data-showpw>show</button>` : "<i>not known – give a new one</i>")) +
        "<br>" + (u.last_sign_in_at ? "Last signed in: " + fmtDT(u.last_sign_in_at) : "Never signed in") +
        "<br>Last seen: " + (people.find((p) => p.id === u.id)?.last_seen_at ? fmtDT(people.find((p) => p.id === u.id).last_seen_at) : "not yet");
    }
  }).catch(() => {});
  $("lowN").value = low();
  $("lockBtn").textContent = settings.locked ? "🔓 Open the app again" : "🔒 Close the app for everyone else";
  $("lockBtn").className = settings.locked ? "primary" : "red";
  $("modelTable").innerHTML = `<div class="tscroll"><table><thead><tr><th>Code</th><th>Group</th><th>BTU</th><th>Set / indoor / outdoor</th><th>In use</th></tr></thead><tbody>${models.map((m) => `
    <tr><td><b>${esc(m.code)}</b></td><td>${esc(grpName(m.grp))}</td><td>${m.btu || ""}</td><td class="muted">${esc([m.set_code, m.indoor, m.outdoor].filter(Boolean).join(" / "))}</td>
    <td><label class="check" style="margin:0"><input type="checkbox" data-mact="${esc(m.code)}"${m.active ? " checked" : ""}> ${m.active ? "Yes" : "No"}</label></td></tr>`).join("")}</tbody></table></div>`;
}
$("peopleList").addEventListener("click", async (e) => {
  const wb = e.target.closest("[data-who]");
  if (wb) return openMovesFor({ who: wb.dataset.who });
  const sp = e.target.closest("[data-showpw]");
  if (sp) { const v = sp.previousElementSibling; v.hidden = !v.hidden; sp.textContent = v.hidden ? "show" : "hide"; return; }
  const a = e.target.closest("[data-act]"), pw = e.target.closest("[data-pw]"), pm = e.target.closest("[data-perm]");
  if (pm) openPerm(people.find((x) => x.id === pm.dataset.perm));
  if (a) {
    const p = people.find((x) => x.id === a.dataset.act);
    if (p.active && !confirm(`Switch off ${p.display_name}? They will not be able to use the app. Their moves stay.`)) return;
    const { error } = await sb.from("profiles").update({ active: !p.active }).eq("id", p.id);
    if (error) return toast("Could not change: " + error.message);
    p.active = !p.active; if (!p.active) await sb.from("push_subscriptions").delete().eq("user_id", p.id); renderAdmin();
  }
  if (pw) openPw(people.find((x) => x.id === pw.dataset.pw));
});
$("addUser").addEventListener("submit", async (e) => {
  e.preventDefault(); $("uErr").textContent = "";
  const btn = e.target.querySelector("button"); btn.disabled = true;
  try {
    await api("create_user", { display_name: $("uName").value, username: $("uUser").value, password: $("uPw").value, role: $("uRole").value });
    toast(`${$("uName").value} can now sign in with user name “${$("uUser").value.trim().toLowerCase()}”.`, 6000);
    const nm = $("uName").value.trim();
    e.target.reset(); await loadAll(); selectTab("admin");
    const np = people.find((x) => x.display_name === nm); if (np) openPerm(np);
  } catch (err) { $("uErr").textContent = err.message; }
  btn.disabled = false;
});
$("lowSave").onclick = async () => {
  const n = parseInt($("lowN").value, 10);
  if (!(n >= 0)) return toast("Please write a number.");
  const { error } = await sb.from("settings").update({ low_threshold: n, updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) return toast("Could not save: " + error.message);
  settings.low_threshold = n; renderAll(); selectTab("admin"); toast("Saved.");
};
$("lockBtn").onclick = async () => {
  const to = !settings.locked;
  if (to && !confirm("Close the app for everyone except you? Nothing is deleted, and you can open it again at any time.")) return;
  const { error } = await sb.from("settings").update({ locked: to, updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) return toast("Could not change: " + error.message);
  settings.locked = to; renderAdmin(); toast(to ? "The app is closed for the others." : "The app is open again.");
};
$("modelTable").addEventListener("change", async (e) => {
  const c = e.target.closest("[data-mact]"); if (!c) return;
  const { error } = await sb.from("models").update({ active: c.checked }).eq("code", c.dataset.mact);
  if (error) { c.checked = !c.checked; return toast("Could not change: " + error.message); }
  modelBy(c.dataset.mact).active = c.checked; renderAll(); selectTab("admin");
});
$("addModel").addEventListener("submit", async (e) => {
  e.preventDefault(); $("mErr").textContent = "";
  const code = $("mCode").value.trim().toUpperCase();
  if (modelBy(code)) return ($("mErr").textContent = "This model already exists.");
  const row = { code, grp: $("mGrp").value.trim() || models[0]?.grp || "Other", btu: parseInt($("mBtu").value, 10) || null, indoor: $("mIn").value.trim() || null, outdoor: $("mOut").value.trim() || null, set_code: $("mSet").value.trim() || null, sort: Math.max(0, ...models.map((m) => m.sort)) + 1, active: true };
  const { error } = await sb.from("models").insert(row);
  if (error) return ($("mErr").textContent = "Could not add: " + error.message);
  e.target.reset(); await loadAll(); selectTab("admin"); toast(`${code} added.`);
});

// ---------- permissions ----------
function permSummary(p) {
  if (p.role === "admin") return "Administrator: can do everything";
  const x = permsOf(p), t = x.types.filter((k) => TYPES[k]);
  const parts = [t.length ? "Enters: " + t.map((k) => TYPES[k].l).join(", ") : "Only looks (cannot enter moves)"];
  parts.push(x.edit_all ? "changes everyone's moves" : x.edit_own ? "changes own moves" : "cannot change moves");
  return parts.join(" · ");
}
let permTarget = null;
function openPerm(p) {
  permTarget = p; const x = permsOf(p), isOwner = p.role === "admin";
  $("permTitle").textContent = isOwner ? `Notifications for ${p.display_name}` : `What can ${p.display_name} do?`;
  $("permForm").querySelectorAll("[data-t]").forEach((c) => { c.checked = x.types.includes(c.dataset.t); });
  $("permForm").querySelectorAll("[data-k]").forEach((c) => { c.checked = !!x[c.dataset.k]; });
  $("permForm").querySelectorAll("fieldset").forEach((f, i) => { f.hidden = isOwner && i < 2; });
  $("permForm").querySelector(".hint").hidden = isOwner;
  $("permErr").textContent = ""; $("permDlg").showModal();
}
$("permCancel").onclick = () => $("permDlg").close();
$("permForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const x = { ...permsOf(permTarget), types: [...$("permForm").querySelectorAll("[data-t]")].filter((c) => c.checked).map((c) => c.dataset.t) };
  $("permForm").querySelectorAll("[data-k]").forEach((c) => { x[c.dataset.k] = c.checked; });
  const { error } = await sb.from("profiles").update({ perms: x }).eq("id", permTarget.id);
  if (error) return ($("permErr").textContent = "Could not save: " + error.message);
  permTarget.perms = x; if (permTarget.id === me.id) me.perms = x;
  $("permDlg").close(); renderAdmin(); toast("Saved.");
});

// ---------- passwords ----------
let pwTarget = null;
function openPw(p) { pwTarget = p; $("pwErr").textContent = ""; $("pwNew").value = ""; $("pwFor").textContent = p ? "For " + p.display_name + ". You will be able to look it up later under Settings → People." : "For your own account."; $("pwDlg").showModal(); }
$("pwBtn").onclick = () => { closeMenu(); openPw(null); };
$("pwCancel").onclick = () => $("pwDlg").close();
$("pwForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = $("pwNew").value;
  if (v.length < 6) return ($("pwErr").textContent = "At least 6 characters, please.");
  try {
    if (pwTarget) await api("set_password", { user_id: pwTarget.id, password: v });
    else { const { error } = await sb.auth.updateUser({ password: v }); if (error) throw error; }
    $("pwDlg").close(); toast("Password changed.");
  } catch (err) { $("pwErr").textContent = err.message; }
});

// ---------- text size (kept on this device) ----------
function applyZoom(z) {
  z = +z > 1 ? 1.12 : +z === 0.9 ? 0.9 : 1; // older versions had bigger steps
  document.body.style.zoom = z === 1 ? "" : String(z);
  document.documentElement.style.setProperty("--z", String(z));
  document.querySelectorAll(".tsize [data-zoom]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.zoom === z)));
}
applyZoom(localStorage.getItem("wp-zoom") || 1);
document.querySelector(".tsize")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-zoom]"); if (!b) return;
  e.stopPropagation(); localStorage.setItem("wp-zoom", b.dataset.zoom); applyZoom(b.dataset.zoom);
});

// ---------- menu, sign out ----------
function closeMenu() { $("menu").hidden = true; $("menuBtn").setAttribute("aria-expanded", "false"); }
$("menuBtn").onclick = (e) => { e.stopPropagation(); const o = $("menu").hidden; $("menu").hidden = !o; $("menuBtn").setAttribute("aria-expanded", String(o)); };
document.addEventListener("click", (e) => { if (!e.target.closest("#menu")) closeMenu(); });
$("outBtn").onclick = () => { closeMenu(); $("outDlg").showModal(); };
$("outGo").onclick = async () => {
  $("outGo").disabled = true;
  try { localStorage.removeItem("wp-last-uid"); if (me) localStorage.removeItem(cacheKey(me.id)); } catch {}
  await pushUnsub();
  await sb.auth.signOut(); location.reload();
};

// ---------- install + notifications ----------
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("installBtn").hidden = false; showInstallBar(); });
function showInstallBar() {
  if (standalone || localStorage.getItem("wp-install-hide")) return;
  if (installEvt) $("installBar").innerHTML = 'Put the app on your home screen for quick use and notifications. <button class="small primary" id="ibGo">Install</button> <button class="small ghost" id="ibNo">Not now</button>';
  else if (isIOS) $("installBar").innerHTML = 'On iPhone: tap the <b>Share</b> button <span aria-hidden="true">⬆︎</span> at the bottom, then <b>“Add to Home Screen”</b>. Then open the app from the new icon and turn on notifications. <button class="small ghost" id="ibNo">OK</button>';
  else return;
  $("installBar").hidden = false;
  $("ibGo")?.addEventListener("click", doInstall);
  $("ibNo").onclick = () => { $("installBar").hidden = true; localStorage.setItem("wp-install-hide", "1"); };
}
async function doInstall() { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("installBtn").hidden = true; $("installBar").hidden = true; }
$("installBtn").onclick = () => { $("prefDlg").close(); doInstall(); };
function fillPrefs() {
  $("pName").textContent = me.display_name;
  $("pUser").textContent = (myUser ? "User name: " + myUser + " · " : "") + (me.role === "admin" ? "Administrator" : "Staff");
  const st = startTab(); $("pStart").querySelectorAll("[data-start]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.start === st)));
}
$("prefBtn").onclick = () => { closeMenu(); fillPrefs(); $("prefDlg").showModal(); };
$("pStart").addEventListener("click", (e) => { const b = e.target.closest("[data-start]"); if (!b) return; localStorage.setItem("wp-start", b.dataset.start); fillPrefs(); });
document.querySelectorAll("dialog.sheet").forEach((d) => {
  d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); }); // tap outside or ✕ closes
});

function b64ToBytes(b) { const p = "=".repeat((4 - (b.length % 4)) % 4); const s = atob((b + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, (c) => c.charCodeAt(0)); }
async function enablePush(quiet = false) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    if (!quiet) toast(isIOS && !standalone ? "On iPhone, first add the app to the Home Screen (Share → Add to Home Screen), open it from there, then turn on notifications." : "This browser cannot show notifications.", 8000);
    return false;
  }
  try {
    const perm = Notification.permission === "granted" ? "granted" : quiet ? Notification.permission : await Notification.requestPermission();
    if (perm !== "granted") { if (!quiet) toast("Notifications are blocked. Allow them in the browser settings for this site.", 7000); return false; }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) { const { publicKey } = await api("vapid_key"); sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }); }
    const j = sub.toJSON();
    await sb.from("push_subscriptions").delete().eq("endpoint", j.endpoint);
    const { error } = await sb.from("push_subscriptions").insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
    if (error) throw error;
    updatePushBtn(true);
    if (!quiet) { await api("test_push"); toast("Notifications are on. You should see a test message now."); }
    return true;
  } catch (err) { if (!quiet) toast("Could not turn on notifications: " + err.message, 7000); return false; }
}
function updatePushBtn(on) {
  $("pushBtn").textContent = on ? "Send a test" : "Turn on"; $("pushBtn").classList.toggle("on", !on);
  $("pushOff").hidden = !on;
  $("pushTxt").textContent = on ? "On for this device." : "New moves and low stock, on this device.";
}
updatePushBtn(false);
$("pushBtn").onclick = () => { $("prefDlg").close(); enablePush(false); };
async function pushUnsub() {
  try { const reg = await navigator.serviceWorker?.getRegistration(); const sub = await reg?.pushManager?.getSubscription(); if (sub) { await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); } } catch { /* */ }
}
$("pushOff").onclick = async () => { await pushUnsub(); updatePushBtn(false); toast("Notifications are off on this device."); };

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "refresh") refresh(); });
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) { refresh(); checkVersion(); } });

// ---------- "New version" bar ----------
// returns "latest", "new" or "offline"
async function checkVersion() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return "offline";
    const v = await r.json();
    if (String(v.version) === APP_VERSION) return "latest";
    $("updBar").hidden = false;
    return "new";
  } catch { return "offline"; }
}
$("footVer").textContent = "Version " + APP_VERSION;
$("verTxt").textContent = "Version " + APP_VERSION;
$("verBtn").addEventListener("click", async (e) => {
  e.stopPropagation(); $("verTxt").textContent = "Checking…";
  const r = await checkVersion();
  $("verTxt").textContent = "Version " + APP_VERSION + (r === "latest" ? " · up to date ✓" : r === "new" ? " · update ready" : " · no internet");
  if (r === "latest") toast(`You have the latest version (${APP_VERSION}).`);
  else if (r === "new") { closeMenu(); $("prefDlg").close(); window.scrollTo({ top: 0, behavior: "smooth" }); toast("A new version is ready – press “Update now”."); }
  else toast("Could not check – no internet connection.");
});
$("updBtn").addEventListener("click", async () => {
  $("updBtn").disabled = true; $("updBtn").textContent = "Updating…";
  // never wait more than 3 seconds: on some phones these steps can hang
  const upto = (p) => Promise.race([p, new Promise((ok) => setTimeout(ok, 3000))]);
  setTimeout(() => location.reload(), 4000);
  try { await upto(navigator.serviceWorker?.getRegistration().then((reg) => reg?.update())); } catch { /* */ }
  try { await upto(caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k))))); } catch { /* */ }
  location.reload();
});
checkVersion();
setInterval(checkVersion, 10 * 60 * 1000);
setInterval(refresh, 60000);

sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") { me = null; } });

start().then(async () => {
  if (!me) return;
  showInstallBar();
  if ("Notification" in window && Notification.permission === "granted") enablePush(true);
  else if (me && !localStorage.getItem("wp-push-asked") && "PushManager" in window) {
    localStorage.setItem("wp-push-asked", "1");
    $("installBar").hidden = false;
    $("installBar").insertAdjacentHTML("beforeend", '<div style="margin-top:6px">Get a message on this device when someone adds a move or stock is low. <button class="small primary" id="pushGo">Turn on notifications</button> <button class="small ghost" id="pushNo">Not now</button></div>');
    $("pushNo").onclick = () => { $("installBar").hidden = true; };
    $("pushGo").onclick = () => { $("installBar").hidden = true; enablePush(false); };
  }
});
})();
