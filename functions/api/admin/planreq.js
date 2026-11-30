// คำขอเข้ากราฟวางแผนเทรดจาก LINE (บอทเก็บ เลขบัญชีเทรด + อีเมล)
// GET  /api/admin/planreq -> { ok, items }  (รอตรวจก่อน)
// POST /api/admin/planreq { uid, action: "approve"|"reject", acct? } -> approve: สร้าง/รีเซ็ตรหัสผ่าน แล้วส่งให้ลูกค้าทาง LINE
import { json, bad, isAdmin, readJSON, randomPassword, randomToken, hashPw, normAcct } from "../../_lib.js";
const DRAW_URL = "https://www.zuka-t4tacademy.com/chart/draw/";
const BN = { hfm: "HFM", exn: "Exness" };

export async function onRequestGet({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const items = []; let cursor;
  do {
    const r = await env.SUKA_KV.list({ prefix: "planreq:", cursor });
    for (const k of r.keys) { const v = await env.SUKA_KV.get(k.name, "json"); if (v) items.push(v); }
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  const rank = { pending: 0, approved: 1, rejected: 2 };
  items.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (b.at || 0) - (a.at || 0));
  return json({ ok: true, items: items.slice(0, 300) });
}

export async function onRequestPost({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const b = await readJSON(request);
  const uid = String(b.uid || "");
  if (!/^U[0-9a-f]{32}$/.test(uid)) return bad("uid ไม่ถูกต้อง");
  const req = await env.SUKA_KV.get("planreq:" + uid, "json");
  if (!req) return bad("ไม่พบคำขอ", 404);
  const now = Date.now();
  if (b.action === "approve") {
    const acct = normAcct(b.acct || req.acct);
    if (acct.length < 4) return bad("เลขบัญชีไม่ถูกต้อง");
    const acc = (await env.SUKA_KV.get("ibacc:" + acct, "json")) || { createdAt: now };
    Object.assign(acc, { acct, broker: req.broker, name: req.name || acc.name || "", email: req.email, uid, revoked: false });
    const pw = randomPassword(8);
    acc.salt = randomToken().slice(0, 16); acc.hash = await hashPw(pw, acc.salt); acc.pv = (acc.pv || 0) + 1;
    await env.SUKA_KV.put("ibacc:" + acct, JSON.stringify(acc));
    req.status = "approved"; req.doneAt = now; req.acct = acct;
    await env.SUKA_KV.put("planreq:" + uid, JSON.stringify(req));
    await env.SUKA_KV.delete("planstep:" + uid);
    const sent = await push(env, uid, `อนุมัติแล้วค่ะ ✅ ยินดีต้อนรับสู่สายงานสุขา\n\nเข้ากราฟสำหรับวางแผนเทรดที่\n${DRAW_URL}\n\nเลขบัญชีเทรด: ${acct}\nรหัสผ่านกราฟ: ${pw}\n\n* รหัสนี้ใช้เข้ากราฟเท่านั้น ไม่ใช่รหัสผ่านโบรก\n* ลืมรหัส ทักแอดมินในแชตนี้ได้เลยค่ะ`);
    return json({ ok: true, acct, password: pw, sent });
  }
  if (b.action === "reject") {
    req.status = "rejected"; req.doneAt = now;
    await env.SUKA_KV.put("planreq:" + uid, JSON.stringify(req));
    const sent = await push(env, uid, `ขออภัยค่ะ ยังไม่พบบัญชี ${BN[req.broker] || ""} เลข ${req.acct} ในพาร์ทเนอร์สุขา\nรบกวนตรวจขั้นตอนอีกครั้ง หรือพิมพ์ "กราฟวางแผนเทรด" เพื่อดูขั้นตอนใหม่ แล้วส่งเลขบัญชี + อีเมลมาอีกครั้งนะคะ 🙏`);
    await env.SUKA_KV.put("planstep:" + uid, req.broker, { expirationTtl: 30 * 86400 });
    return json({ ok: true, sent });
  }
  return bad("action ไม่ถูกต้อง");
}

async function push(env, to, text) {
  try {
    const r = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
      body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
    });
    return r.ok;
  } catch (_) { return false; }
}
