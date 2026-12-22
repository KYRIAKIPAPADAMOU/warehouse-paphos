// Europlumb's Warehouse in Paphos – server helper.
// Accounts (first-time setup, add user, reset password), push keys and push notifications.
// Runs with the project's secret key; every action checks who is calling.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const KEY = secretKeys["default"] ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });

// People sign in with a short user name. Supabase needs an e-mail form, so the
// user name is stored as name@USER_DOMAIN (no mail is ever sent there).
const USER_DOMAIN = "users.warehouse-paphos.local";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (msg: string, status = 400) => json({ error: msg }, status);

function cleanUser(u: string) {
  return String(u ?? "").trim().toLowerCase().replace(/\s+/g, ".");
}
function emailFor(u: string) {
  const c = cleanUser(u);
  return c.includes("@") ? c : `${c}@${USER_DOMAIN}`;
}

async function caller(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: p } = await admin.from("profiles").select("*").eq("id", data.user.id).maybeSingle();
  if (!p || !p.active) return null;
  return p as { id: string; display_name: string; role: string; active: boolean };
}

async function adminCount() {
  const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
  return count ?? 0;
}

// the owner sets everyone's password and can look it up later (server-only table)
async function keepPw(id: string, pw: string) {
  await admin.from("app_secrets").upsert({ key: "pw:" + id, value: { pw } });
}

async function makeUser(b: Record<string, string>, role: "admin" | "staff") {
  const name = String(b.display_name ?? "").trim();
  const user = cleanUser(b.username);
  const pw = String(b.password ?? "");
  if (!name) return fail("Please enter a name.");
  if (!/^[a-z0-9._-]{2,40}$/.test(user) && !user.includes("@")) return fail("User name: use letters and numbers only.");
  if (pw.length < 6) return fail("The password must have at least 6 characters.");
  const { data, error } = await admin.auth.admin.createUser({ email: emailFor(user), password: pw, email_confirm: true });
  if (error || !data.user) return fail(error?.message?.includes("already") ? "This user name is taken." : (error?.message ?? "Could not create the user."));
  const { error: e2 } = await admin.from("profiles").insert({ id: data.user.id, display_name: name, role });
  if (e2) {
    await admin.auth.admin.deleteUser(data.user.id);
    return fail("Could not save the user.");
  }
  await keepPw(data.user.id, pw);
  return json({ ok: true, id: data.user.id });
}

// ---- push ----
async function vapid() {
  const { data } = await admin.from("app_secrets").select("value").eq("key", "vapid").maybeSingle();
  let exported = data?.value as webpush.ExportedVapidKeys | undefined;
  if (!exported) {
    const keys = await webpush.generateVapidKeys({ extractable: true });
    exported = await webpush.exportVapidKeys(keys);
    const { error } = await admin.from("app_secrets").insert({ key: "vapid", value: exported });
    if (error) { // someone else created them at the same moment
      const again = await admin.from("app_secrets").select("value").eq("key", "vapid").single();
      exported = again.data!.value;
    }
  }
  const keys = await webpush.importVapidKeys(exported!, { extractable: false });
  return { keys, publicKey: await webpush.exportApplicationServerKey(keys) };
}

async function pushTo(userIds: string[], payload: Record<string, unknown>) {
  if (!userIds.length) return 0;
  const { data: subs } = await admin.from("push_subscriptions").select("*").in("user_id", userIds);
  if (!subs?.length) return 0;
  const { keys } = await vapid();
  const server = await webpush.ApplicationServer.new({ contactInformation: "mailto:noreply@" + USER_DOMAIN, vapidKeys: keys });
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await server.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
        .pushTextMessage(JSON.stringify(payload), { ttl: 60 * 60 * 24, urgency: webpush.Urgency.High });
      sent++;
    } catch (e) {
      const status = (e as { response?: Response }).response?.status;
      if (status === 404 || status === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
      else console.error("push failed", status, String(e));
    }
  }));
  return sent;
}

const TYPE_TEXT: Record<string, string> = { out: "Dispatched", in: "Stock transfer to Paphos", ret: "Customer return", back: "Returned to Europlumb", adj: "Correction" };

async function notify(me: { id: string; display_name: string; role: string }, moveId: string, isEdit: boolean, codes: string[] = [], isCancel = false) {
  const { data: mv } = await admin.from("moves").select("*, move_items(model, qty, customer)").eq("id", moveId).maybeSingle();
  if (!mv || (mv.created_by !== me.id && mv.edited_by !== me.id && mv.cancelled_by !== me.id && me.role !== "admin")) return { sent: 0 };
  if (isCancel && !mv.cancelled_at) return { sent: 0 };
  const { data: people } = await admin.from("profiles").select("id, role, perms").eq("active", true);
  const wants = (p: { perms: Record<string, unknown> }, k: string) => p.perms?.[k] !== false;
  const others = (people ?? []).filter((p) => p.id !== me.id && wants(p, "notify_moves")).map((p) => p.id);
  const everyone = (people ?? []).filter((p) => wants(p, "notify_low")).map((p) => p.id);
  const items = (mv.move_items ?? []) as { model: string; qty: number; customer: string }[];
  const extras = Array.isArray(mv.extras) ? (mv.extras as string[]) : [];
  const what = items.map((i) => `${i.model} ×${Math.abs(i.qty)}`).join(", ") +
    (extras.length ? ` + other materials: ${extras.slice(0, 2).join(", ")}${extras.length > 2 ? ` and ${extras.length - 2} more` : ""}` : "");
  let sent = await pushTo(others, {
    kind: "move", from: me.display_name, edit: isEdit,
    title: isCancel ? `${me.display_name} cancelled a move` : isEdit ? `${me.display_name} changed a move` : `New move from ${me.display_name}`,
    body: `${isCancel ? "Cancelled – " : ""}${TYPE_TEXT[mv.type] ?? mv.type}${mv.waybill ? " · " + mv.waybill : ""}: ${what}${isCancel && mv.cancel_reason ? " (" + mv.cancel_reason + ")" : ""}`,
    tag: "moves-" + me.id,
  });
  // a scanned unit label carried a model code that is not one of ours (e.g. another brand)
  const odd = (Array.isArray(codes) ? codes : []).map((c) => String(c).slice(0, 40)).filter(Boolean).slice(0, 5);
  if (odd.length) {
    sent += await pushTo((people ?? []).filter((p) => p.id !== me.id).map((p) => p.id), {
      kind: "odd", title: "Different model scanned",
      body: `${me.display_name} scanned ${odd.join(", ")}${mv.waybill ? " (waybill " + mv.waybill + ")" : ""}. This is not one of our CF models – please check.`,
      tag: "odd-" + moveId,
    });
  }
  // low stock for the models in this move
  const { data: st } = await admin.from("settings").select("low_threshold").eq("id", 1).single();
  const low = st?.low_threshold ?? 2;
  const models = [...new Set(items.map((i) => i.model))];
  const { data: stock } = await admin.from("stock").select("model, qty").in("model", models);
  const { data: active } = await admin.from("models").select("code").in("code", models).eq("active", true).is("part_of", null);
  const act = new Set((active ?? []).map((m) => m.code));
  for (const s of stock ?? []) {
    if (!act.has(s.model) || s.qty > low) continue;
    sent += await pushTo(everyone, {
      kind: "low", title: s.qty <= 0 ? `${s.model}: none left` : `Only ${s.qty} left: ${s.model}`,
      body: "Stock is low in the Paphos warehouse.", tag: "low-" + s.model,
    });
  }
  return { sent };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("POST only", 405);
  let b: Record<string, string> = {};
  try { b = await req.json(); } catch { /* empty body */ }
  const action = b.action;
  try {
    if (action === "status") return json({ needs_setup: (await adminCount()) === 0, domain: USER_DOMAIN });
    if (action === "setup") {
      if ((await adminCount()) > 0) return fail("Setup is already done.", 403);
      return await makeUser(b, "admin");
    }
    const me = await caller(req);
    if (!me) return fail("Please sign in again.", 401);
    if (action === "vapid_key") return json({ publicKey: (await vapid()).publicKey });
    if (action === "notify") return json(await notify(me, b.move_id, !!b.edit, (b as unknown as { codes?: string[] }).codes ?? [], !!(b as unknown as { cancel?: boolean }).cancel));
    if (action === "test_push") return json({ sent: await pushTo([me.id], { kind: "test", title: "Notifications are on", body: "You will be told about new moves and low stock.", tag: "test" }) });
    if (me.role !== "admin") return fail("Only the owner can do this.", 403);
    if (action === "create_user") return await makeUser(b, b.role === "admin" ? "admin" : "staff");
    if (action === "set_password") {
      if (String(b.password ?? "").length < 6) return fail("The password must have at least 6 characters.");
      const { error } = await admin.auth.admin.updateUserById(b.user_id, { password: b.password });
      if (error) return fail(error.message);
      await keepPw(b.user_id, String(b.password));
      return json({ ok: true });
    }
    if (action === "list_logins") {
      const { data } = await admin.auth.admin.listUsers({ perPage: 200 });
      const { data: kept } = await admin.from("app_secrets").select("key, value").like("key", "pw:%");
      const pws = new Map((kept ?? []).map((k) => [k.key.slice(3), (k.value as { pw?: string })?.pw ?? ""]));
      return json({ users: (data?.users ?? []).map((u) => ({ id: u.id, login: (u.email ?? "").replace("@" + USER_DOMAIN, ""), last_sign_in_at: u.last_sign_in_at, pw: pws.get(u.id) ?? "" })) });
    }
    return fail("Unknown action.");
  } catch (e) {
    console.error(e);
    return fail("Something went wrong. Please try again.", 500);
  }
});
