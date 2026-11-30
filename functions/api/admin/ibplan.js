// ลูกค้า IB ที่เข้ากราฟวางแผนเทรดได้
// GET   /api/admin/ibplan -> { ok, items }
// POST  /api/admin/ibplan { broker: "hfm"|"exn", acct, name } -> สร้างบัญชี + คืนรหัสผ่าน (แสดงครั้งเดียว)
// PATCH /api/admin/ibplan { acct, action: "reset"|"revoke"|"restore" } -> reset คืนรหัสผ่านใหม่ (เครื่องเดิมหลุดทั้งหมด)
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
  await env.SUKA_KV.put("ibacc:" + acct, JSON.stringify(acc));
  return json({ ok: true, acct, password });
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
  else return bad("action ไม่ถูกต้อง");
  await env.SUKA_KV.put("ibacc:" + acct, JSON.stringify(acc));
  return json({ ok: true, acct, password });
}
