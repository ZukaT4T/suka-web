// ลูกค้า IB ที่เข้ากราฟวางแผนเทรดได้
// GET   /api/admin/ibplan -> { ok, items }
// POST  /api/admin/ibplan { broker: "hfm"|"exn", acct, name } -> สร้างบัญชี + คืนรหัสผ่าน (แสดงครั้งเดียว)
// PATCH /api/admin/ibplan { acct, action: "reset"|"revoke"|"restore" } -> reset คืนรหัสผ่านใหม่ (เครื่องเดิมหลุดทั้งหมด)
// PATCH /api/admin/ibplan { acct, action: "send", uid } -> ออกรหัสผ่านใหม่ แล้วให้บอทส่งให้ลูกค้าทาง LINE @zuka
// POST ใส่ uid มาด้วย = สร้างแล้วให้บอทส่งให้ลูกค้าทันที
import { json, bad, isAdmin, readJSON, randomPassword, randomToken, hashPw, normAcct } from "../../_lib.js";

export async function onRequestGet({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const items = []; let cursor;
  do {
    const r = await env.SUKA_KV.list({ prefix: "ibacc:", cursor });
    for (const k of r.keys) { const v = await env.SUKA_KV.get(k.name, "json"); if (v) items.push({ acct: v.acct, broker: v.broker, name: v.name, createdAt: v.createdAt, lastAt: v.lastAt || 0, logins: v.logins || 0, revoked: !!v.revoked }); }
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return json({ ok: true, items });
}

async function setPw(acc) {
  const pw = randomPassword(8);
  acc.salt = randomToken().slice(0, 16); acc.hash = await hashPw(pw, acc.salt); acc.pv = (acc.pv || 0) + 1;
  return pw;
}

export async function onRequestPost({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const b = await readJSON(request);
  const acct = normAcct(b.acct), broker = b.broker === "exn" ? "exn" : "hfm";
  if (acct.length < 4) return bad("เลขบัญชีเทรดไม่ถูกต้อง");
  const old = await env.SUKA_KV.get("ibacc:" + acct, "json");
  if (old && !old.revoked) return bad("เลขบัญชีนี้มีสิทธิ์อยู่แล้ว ใช้ปุ่ม 'รหัสใหม่' ถ้าลูกค้าลืมรหัสผ่าน");
  const acc = { ...(old || {}), acct, broker, name: String(b.name || "").trim().slice(0, 60), createdAt: (old && old.createdAt) || Date.now(), revoked: false };
  const password = await setPw(acc);
  const uid = String(b.uid || "");
  if (/^U[0-9a-f]{32}$/.test(uid)) acc.uid = uid;
  await env.SUKA_KV.put("ibacc:" + acct, JSON.stringify(acc));
  const sent = acc.uid && b.uid ? await push(env, acc.uid, pwText(acct, password)) : undefined;
  return json({ ok: true, acct, password, sent });
}

export async function onRequestPatch({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const b = await readJSON(request);
  const acct = normAcct(b.acct);
  const acc = await env.SUKA_KV.get("ibacc:" + acct, "json");
  if (!acc) return bad("ไม่พบเลขบัญชีนี้", 404);
  let password;
  if (b.action === "reset") { password = await setPw(acc); acc.revoked = false; }
  else if (b.action === "revoke") { acc.revoked = true; acc.pv = (acc.pv || 0) + 1; }
  else if (b.action === "restore") { password = await setPw(acc); acc.revoked = false; }
  else if (b.action === "send") {
    const uid = String(b.uid || acc.uid || "");
    if (!/^U[0-9a-f]{32}$/.test(uid)) return bad("uid ไม่ถูกต้อง");
    password = await setPw(acc); acc.revoked = false; acc.uid = uid;
    await env.SUKA_KV.put("ibacc:" + acct, JSON.stringify(acc));
    const sent = await push(env, uid, pwText(acct, password));
    return json({ ok: true, acct, password, sent });
  }
  else return bad("action ไม่ถูกต้อง");
  await env.SUKA_KV.put("ibacc:" + acct, JSON.stringify(acc));
  return json({ ok: true, acct, password });
}

const DRAW_URL = "https://www.zuka-t4tacademy.com/chart/draw/";
function pwText(acct, pw) {
  return `อนุมัติแล้วค่ะ ✅ ยินดีต้อนรับสู่สายงานสุขา\n\nเข้ากราฟสำหรับวางแผนเทรดที่\n${DRAW_URL}\n\nเลขบัญชีเทรด: ${acct}\nรหัสผ่านกราฟ: ${pw}\n\n* รหัสนี้ใช้เข้ากราฟเท่านั้น ไม่ใช่รหัสผ่านโบรก\n* ลืมรหัส ทักแอดมินในแชตนี้ได้เลยค่ะ`;
}

async function push(env, to, text) {
  try {
    const r = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
      body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
    });
    return r.ok ? true : (r.status + " " + (await r.text()).slice(0, 200));
  } catch (e) { return String(e); }
}
