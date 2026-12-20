/* Europlumb's Warehouse in Paphos – created by Kyriaki Papadamou. */
"use strict";
(() => {
const CFG = window.WP_CONFIG;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fmtD = (s) => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "";
const fmtDT = (s) => { if (!s) return ""; const d = new Date(s); return d.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit" }) + " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };

const TYPES = {
  out: { l: "Delivery", long: "Delivery to customer", s: -1, cust: true },
  in: { l: "Received", long: "Received from supplier", s: 1 },
  ret: { l: "Customer return", long: "Return from customer", s: 1, cust: true },
  back: { l: "Back to supplier", long: "Back to supplier", s: -1 },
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
let busy = false;

// ---------- helpers ----------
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
const whoOf = (m) => m.operator || nameOf(m.created_by) || (m.imported ? "Excel history" : "—");

function stockMap() {
  const s = {};
  for (const m of moves) { const sg = TYPES[m.type]?.s || 0; for (const it of m.move_items || []) s[it.model] = (s[it.model] || 0) + sg * it.qty; }
  return s;
}
const DEF_PERMS = { types: Object.keys(TYPES), edit_own: true, edit_all: false, excel: true, notify_moves: true, notify_low: true };
const permsOf = (p) => ({ ...DEF_PERMS, ...(p?.perms || {}) });
const can = (k) => me && (me.role === "admin" || permsOf(me)[k] === true);
const myTypes = () => me?.role === "admin" ? Object.keys(TYPES) : permsOf(me).types.filter((t) => TYPES[t]);
function show(id) { for (const s of ["login", "setup", "closed", "main"]) $(s).hidden = s !== id; $("newBtn").hidden = id !== "main" || !myTypes().length; $("xlsBtn").hidden = !can("excel"); }

// ---------- start ----------
async function start() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin();
  const { data: p, error } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
  if (error || !p || !p.active) {
    await sb.auth.signOut();
    showLogin(p && !p.active ? "This account is switched off. Please ask Kyriaki." : (error ? "Could not connect. Check the internet and try again." : "This account has no access. Please ask Kyriaki."));
    return;
  }
  me = p;
  $("whoBox").hidden = false; $("whoName").textContent = me.display_name;
  $("adminTab").hidden = me.role !== "admin";
  await loadAll();
}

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
  const [st, md, pp] = await Promise.all([
    sb.from("settings").select("*").eq("id", 1).maybeSingle(),
    sb.from("models").select("*").order("sort"),
    sb.from("profiles").select("*").order("created_at"),
  ]);
  if (st.data) settings = st.data;
  people = pp.data || [];
  if (settings.locked && me.role !== "admin") { show("closed"); $("newBtn").hidden = true; return; }
  models = md.data || [];
  await loadMoves();
  show("main");
  renderAll();
}

async function loadMoves() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("moves").select("*, move_items(*), serials(*)")
      .order("date", { ascending: false }).order("created_at", { ascending: false }).range(from, from + 999);
    if (error) { toast("Could not load the moves. Check the internet."); break; }
    all.push(...data);
    if (data.length < 1000) break;
  }
  for (const m of all) m.move_items.sort((a, b) => a.id - b.id);
  moves = all;
}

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
  $("lowBar").innerHTML = "⚠ Low stock: " + l.map((x) => `<b>${esc(x.code)}: ${x.qty === 0 ? "none" : x.qty < 0 ? x.qty + " (please check)" : "only " + x.qty}</b>`).join(" ");
}

function newMoves() {
  const seen = me.seen_at || "1970";
  return moves.filter((m) => !m.imported && m.created_by !== me.id && (m.created_at > seen || (m.edited_at && m.edited_at > seen && m.edited_by !== me.id)));
}
function renderNew() {
  const n = newMoves();
  $("newBar").hidden = !n.length;
  if (!n.length) return;
  const by = {};
  for (const m of n) { const w = m.edited_at && m.edited_at > (me.seen_at || "") && m.created_at <= (me.seen_at || "") ? nameOf(m.edited_by) || whoOf(m) : whoOf(m); by[w] = (by[w] || 0) + 1; }
  $("newTxt").textContent = "🔔 " + Object.entries(by).map(([w, c]) => `${c} new move${c > 1 ? "s" : ""} from ${w}`).join(" · ");
}
$("newShow").onclick = () => { selectTab("moves"); $("q").value = ""; $("fType").value = ""; renderMoves(true); window.scrollTo({ top: 0, behavior: "smooth" }); };
$("newSeen").onclick = async () => {
  const now = new Date().toISOString();
  const { error } = await sb.from("profiles").update({ seen_at: now }).eq("id", me.id);
  if (!error) { me.seen_at = now; renderNew(); renderMoves(); }
};

function outTotal(code) { let n = 0; for (const m of moves) if (m.type === "out") for (const i of m.move_items) if (i.model === code) n += i.qty; return n; }
function renderStock() {
  const st = stockMap(), old = $("showOld").checked;
  let h = "", g = null;
  for (const m of models) {
    if (!m.active && !old) continue;
    if (m.grp !== g) { g = m.grp; h += `<div class="grp">${esc(g)}</div>`; }
    const q = st[m.code] || 0, isLow = m.active && !m.part_of && q <= low();
    const codes = [m.set_code, m.indoor && "in: " + m.indoor, m.outdoor && "out: " + m.outdoor].filter(Boolean).join(" · ");
    const label = m.part_of ? (m.part === "in" ? "Indoor unit only" : "Outdoor unit only") : (m.btu ? m.btu.toLocaleString("en-GB") + " BTU" : "");
    h += `<div class="cell${isLow ? " low" : ""}${m.active ? "" : " old"}">
      <div class="code">${esc(m.code)}</div><div class="btu">${esc(label)}</div>
      <div class="qty">${q} <small>units</small></div>${!m.active ? `<div class="btu">No longer stocked · delivered in total: ${outTotal(m.code)}</div>` : ""}
      ${isLow ? `<span class="flag">${q === 0 ? "None left" : q < 0 ? "Below zero – please check" : "Only " + q + " left"}</span>` : ""}
      ${codes ? `<div class="codes">${esc(codes)}</div>` : ""}</div>`;
  }
  $("stockGrid").innerHTML = h || '<p class="muted">No models.</p>';
}
$("showOld").onchange = renderStock;

function renderTypeFilter() {
  const v = $("fType").value;
  $("fType").innerHTML = '<option value="">All types</option>' + Object.entries(TYPES).map(([k, o]) => `<option value="${k}">${o.long}</option>`).join("");
  $("fType").value = v;
}

function canEdit(m) { return me.role === "admin" || (!settings.locked && (can("edit_all") || (m.created_by === me.id && can("edit_own")))); }
function lineCust(m, it) { return it.customer || m.customer || ""; }

function filtered() {
  const q = $("q").value.trim().toLowerCase(), t = $("fType").value;
  return moves.filter((m) => {
    if (t && m.type !== t) return false;
    if (!q) return true;
    const hay = [m.waybill, m.customer, m.project, m.note, whoOf(m), fmtD(m.date), TYPES[m.type]?.long,
      ...m.move_items.flatMap((i) => [i.model, i.customer, i.label]), ...(m.serials || []).flatMap((s) => [s.serial, s.k, s.code])].join(" ").toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
}

function renderMoves(onlyNew = false) {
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
    const head = T.cust ? "" : m.type === "in" ? "From supplier" : m.type === "back" ? "To supplier" : "Stock correction";
    const ser = (m.serials || []).filter((s) => s.serial).map((s) => esc(s.serial)).join(", ");
    h += `<article class="mv${newIds.has(m.id) ? " new" : ""}">
      <div><div class="d">${fmtD(m.date)}</div><span class="t ${m.type}">${esc(T.l)}</span></div>
      <div>${head ? `<div>${head}</div>` : ""}${m.waybill ? `<div class="meta">Waybill <b>${esc(m.waybill)}</b>${m.project ? " · " + esc(m.project) : ""}</div>` : m.project ? `<div class="meta">${esc(m.project)}</div>` : ""}
        <ul>${lines}</ul>${m.note ? `<div class="meta">Note: ${esc(m.note)}</div>` : ""}${ser ? `<div class="ser">Serials: ${ser}</div>` : ""}
        <div class="meta">by <b>${esc(whoOf(m))}</b>${m.imported ? "" : " · " + fmtDT(m.created_at)}${m.edited_at ? ` · changed by ${esc(nameOf(m.edited_by) || "—")} ${fmtDT(m.edited_at)}` : ""}</div></div>
      <div class="acts">${canEdit(m) ? `<button class="small ghost" data-edit="${m.id}">Edit</button><button class="small red" data-del="${m.id}">Delete</button>` : ""}</div>
    </article>`;
  }
  $("moveList").innerHTML = h || '<p class="muted">Nothing found.</p>';
  $("moreBtn").hidden = list.length <= shown;
}
$("q").addEventListener("input", () => { shown = 60; renderMoves(); });
$("fType").onchange = () => { shown = 60; renderMoves(); };
$("moreBtn").onclick = () => { shown += 100; renderMoves(); };
$("moveList").addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-edit]"), dl = e.target.closest("[data-del]");
  if (ed) openMove(moves.find((m) => m.id === ed.dataset.edit));
  if (dl) {
    const m = moves.find((x) => x.id === dl.dataset.del);
    if (!confirm(`Delete this move?\n\n${fmtD(m.date)} · ${TYPES[m.type]?.long}\n${m.move_items.map((i) => i.model + " × " + Math.abs(i.qty)).join(", ")}\n\nThis cannot be undone.`)) return;
    const { error } = await sb.from("moves").delete().eq("id", m.id);
    if (error) return toast("Could not delete: " + error.message);
    moves = moves.filter((x) => x.id !== m.id); renderAll(); toast("Move deleted.");
  }
});

function renderCustomers() {
  const set = new Set();
  for (const m of moves) { if (m.customer) set.add(m.customer.trim()); for (const i of m.move_items) if (i.customer) set.add(i.customer.trim()); }
  $("custList").innerHTML = [...set].sort((a, b) => a.localeCompare(b)).map((c) => `<option value="${esc(c)}">`).join("");
}

// ---------- tabs ----------
function selectTab(t) {
  document.querySelectorAll(".tabs [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
  for (const x of ["stock", "moves", "admin"]) $("tab-" + x).hidden = x !== t;
}
document.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) selectTab(b.dataset.tab); });

// ---------- move editor ----------
function modelOptions(sel) {
  let h = '<option value="">Choose model…</option>', g = null;
  for (const m of models) {
    if (!m.active && m.code !== sel) continue;
    if (m.grp !== g) { if (g !== null) h += "</optgroup>"; g = m.grp; h += `<optgroup label="${esc(g)}">`; }
    const extra = m.part_of ? (m.part === "in" ? " – indoor only" : " – outdoor only") : m.btu ? ` – ${m.btu / 1000}k BTU` : "";
    h += `<option value="${esc(m.code)}"${m.code === sel ? " selected" : ""}>${esc(m.code + extra)}</option>`;
  }
  return h + (g !== null ? "</optgroup>" : "");
}
function setType(t) {
  draftType = t;
  $("dType").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.type === t)));
  $("dWayL").firstChild.textContent = t === "in" ? "Invoice / delivery note number" : t === "adj" ? "Reference (optional)" : "Waybill number";
  document.querySelectorAll("#lines .line").forEach((l) => { l.classList.toggle("nocust", !TYPES[t].cust); l.querySelector(".cust").hidden = !TYPES[t].cust; l.querySelector(".qlbl").firstChild.textContent = t === "adj" ? "± Qty" : "Qty"; });
  checkStock();
}
function buildTypes(extra) {
  const allowed = new Set(myTypes()); if (extra) allowed.add(extra);
  $("dType").innerHTML = '<legend>What happened?</legend>' + Object.entries(TYPES).filter(([k]) => allowed.has(k)).map(([k, o]) => `<button type="button" data-type="${k}" aria-pressed="false">${o.long}</button>`).join("");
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
    <div class="stockhint"></div>`;
  $("lines").appendChild(div);
  setType(draftType);
  return div;
}
$("addLine").onclick = () => { addLine().querySelector("select").focus(); };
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

function openMove(m = null, type = "out") {
  editing = m; $("dErr").textContent = ""; $("lines").innerHTML = "";
  $("dTitle").textContent = m ? "Edit move" : "New move";
  buildTypes(m?.type); draftType = m ? m.type : (myTypes().includes(type) ? type : myTypes()[0]); setType(draftType);
  $("dDate").value = m ? m.date : today();
  $("dWay").value = m ? m.waybill : "";
  $("dNote").value = m ? m.note : "";
  if (m) for (const i of m.move_items) addLine({ model: i.model, qty: i.qty, customer: lineCust(m, i) });
  else addLine();
  checkStock();
  $("dlg").showModal();
  if (!m) $("lines").querySelector("select").focus();
}
$("newBtn").onclick = () => openMove();
$("dClose").onclick = $("dCancel").onclick = () => $("dlg").close();

$("moveForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  $("dErr").textContent = "";
  const T = TYPES[draftType];
  const ls = readLines().filter((l) => l.model || l.customer);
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
    customer: T.cust ? custs.join(", ") : "", project: editing?.project || "", via: editing?.via || "manual",
    items: ls.map((l) => ({ model: l.model, qty: draftType === "adj" ? l.qty : Math.abs(l.qty), customer: T.cust ? l.customer : "" })),
  };
  if (!keepSerials) p.serials = [];
  busy = true; $("dSave").disabled = true;
  const { data: id, error } = await sb.rpc("save_move", { p, p_id: editing ? editing.id : null });
  busy = false; $("dSave").disabled = false;
  if (error) return ($("dErr").textContent = "Could not save: " + (/not allowed/.test(error.message) ? "you cannot change this move." : error.message));
  const wasEdit = !!editing;
  $("dlg").close();
  api("notify", { move_id: id, edit: wasEdit }).catch(() => {});
  await loadMoves(); renderAll();
  toast(wasEdit ? "Changes saved." : "Saved. The others will be told.");
});
$("dlg").addEventListener("close", () => { editing = null; });

// ---------- Excel ----------
function loadScript(src, integrity) { return new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; if (integrity) { s.integrity = integrity; s.crossOrigin = "anonymous"; } s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
$("xlsBtn").onclick = async () => {
  try {
    if (!window.XLSX) await loadScript("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js", "sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw");
  } catch { return toast("Could not load the Excel tool. Check the internet."); }
  const rows = [];
  for (const m of [...moves].sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at)))
    for (const i of m.move_items) rows.push({ Date: fmtD(m.date), Type: TYPES[m.type]?.long || m.type, Customer: lineCust(m, i), Waybill: m.waybill, Model: i.model, Units: Math.abs(i.qty), "Stock change": (TYPES[m.type]?.s || 0) * i.qty, Note: m.note, "Entered by": whoOf(m), Serials: (m.serials || []).map((s) => s.serial).filter(Boolean).join(" ") });
  const st = stockMap(), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Moves");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(models.map((m) => ({ Model: m.code, Group: m.grp, BTU: m.btu || "", "Set code": m.set_code || "", Indoor: m.indoor || "", Outdoor: m.outdoor || "", Active: m.active ? "Yes" : "No", Stock: st[m.code] || 0 }))), "Stock");
  XLSX.writeFile(wb, `Europlumb-Warehouse-Paphos-${today()}.xlsx`);
};

// ---------- admin ----------
function renderAdmin() {
  $("peopleList").innerHTML = `<div class="tscroll"><table><thead><tr><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${people.map((p) => `
    <tr><td><b>${esc(p.display_name)}</b>${p.id === me.id ? " (you)" : ""}<div class="muted" data-login="${p.id}"></div><div class="muted">${esc(permSummary(p))}</div></td>
    <td>${p.role === "admin" ? "Owner" : "Staff"}</td><td>${p.active ? "Active" : "<b style='color:var(--red)'>Switched off</b>"}</td>
    <td class="row"><button class="small ghost" data-perm="${p.id}">${p.role === "admin" ? "Notifications" : "What can they do?"}</button>${p.id === me.id ? "" : `<button class="small ghost" data-pw="${p.id}">New password</button><button class="small ${p.active ? "red" : ""}" data-act="${p.id}">${p.active ? "Switch off" : "Switch on"}</button>`}</td></tr>`).join("")}</tbody></table></div>`;
  api("list_logins").then((r) => { for (const u of r.users) { const el = document.querySelector(`[data-login="${u.id}"]`); if (el) el.textContent = "signs in as: " + u.login + (u.last_sign_in_at ? " · last: " + fmtDT(u.last_sign_in_at) : " · never signed in"); } }).catch(() => {});
  $("lowN").value = low();
  $("lockBtn").textContent = settings.locked ? "🔓 Open the app again" : "🔒 Close the app for everyone else";
  $("lockBtn").className = settings.locked ? "primary" : "red";
  $("modelTable").innerHTML = `<div class="tscroll"><table><thead><tr><th>Code</th><th>Group</th><th>BTU</th><th>Set / indoor / outdoor</th><th>In use</th></tr></thead><tbody>${models.map((m) => `
    <tr><td><b>${esc(m.code)}</b></td><td>${esc(m.grp)}</td><td>${m.btu || ""}</td><td class="muted">${esc([m.set_code, m.indoor, m.outdoor].filter(Boolean).join(" / "))}</td>
    <td><label class="check" style="margin:0"><input type="checkbox" data-mact="${esc(m.code)}"${m.active ? " checked" : ""}> ${m.active ? "Yes" : "No"}</label></td></tr>`).join("")}</tbody></table></div>`;
}
$("peopleList").addEventListener("click", async (e) => {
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
  if (p.role === "admin") return "Owner: can do everything";
  const x = permsOf(p), t = x.types.filter((k) => TYPES[k]);
  const parts = [t.length ? "Enters: " + t.map((k) => TYPES[k].l).join(", ") : "Only looks (cannot enter moves)"];
  parts.push(x.edit_all ? "changes everyone's moves" : x.edit_own ? "changes own moves" : "cannot change moves");
  if (!x.excel) parts.push("no Excel");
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
function openPw(p) { pwTarget = p; $("pwErr").textContent = ""; $("pwNew").value = ""; $("pwFor").textContent = p ? "For " + p.display_name + ". Tell them the new password yourself." : "For your own account."; $("pwDlg").showModal(); }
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

// ---------- menu, sign out ----------
function closeMenu() { $("menu").hidden = true; $("menuBtn").setAttribute("aria-expanded", "false"); }
$("menuBtn").onclick = (e) => { e.stopPropagation(); const o = $("menu").hidden; $("menu").hidden = !o; $("menuBtn").setAttribute("aria-expanded", String(o)); };
document.addEventListener("click", (e) => { if (!e.target.closest("#menu")) closeMenu(); });
$("outBtn").onclick = async () => {
  closeMenu();
  try { const reg = await navigator.serviceWorker?.getRegistration(); const sub = await reg?.pushManager?.getSubscription(); if (sub) { await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); } } catch { /* */ }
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
$("installBtn").onclick = () => { closeMenu(); doInstall(); };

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
function updatePushBtn(on) { $("pushBtn").textContent = on ? "🔔 Notifications are on (send test)" : "🔔 Turn on notifications"; }
$("pushBtn").onclick = () => { closeMenu(); enablePush(false); };

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "refresh") refresh(); });
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(refresh, 60000);

sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") { me = null; } });

start().then(async () => {
  if (!me) return;
  showInstallBar();
  if ("Notification" in window && Notification.permission === "granted") enablePush(true);
  else if (me && !localStorage.getItem("wp-push-asked") && "PushManager" in window) {
    localStorage.setItem("wp-push-asked", "1");
    $("installBar").hidden = false;
    $("installBar").insertAdjacentHTML("beforeend", '<div style="margin-top:6px">Get a message on this device when someone adds a move or stock is low. <button class="small primary" id="pushGo">Turn on notifications</button></div>');
    $("pushGo").onclick = () => { $("installBar").hidden = true; enablePush(false); };
  }
});
})();
