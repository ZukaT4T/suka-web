// คำขอสิทธิ์ลูกค้า IB สายงานสุขา
// GET  /api/admin/ib -> รายการคำขอ (รอตรวจก่อน แล้วล่าสุดก่อน)
// POST /api/admin/ib {uid, action: "approve" | "reject" | "revoke"}
import { json, bad, isAdmin } from "../../_lib.js";

export async function onRequestGet({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const out = []; let cursor;
  do {
    const r = await env.SUKA_KV.list({ prefix: "ibreq:", cursor });
    for (const k of r.keys) { const v = await env.SUKA_KV.get(k.name, "json"); if (v) out.push(v); }
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  const rank = { pending: 0, approved: 1, rejected: 2, revoked: 3 };
  out.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (b.at || 0) - (a.at || 0));
  return json({ ok: true, items: out });
}

export async function onRequestPost({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const b = await request.json().catch(() => ({}));
  const uid = String(b.uid || "");
  if (!/^U[0-9a-f]{32}$/.test(uid)) return bad("uid ไม่ถูกต้อง");
  const req = await env.SUKA_KV.get("ibreq:" + uid, "json");
  if (!req) return bad("ไม่พบคำขอ", 404);
  const now = Date.now();
  if (b.action === "approve") {
    await env.SUKA_KV.put("ibuser:" + uid, JSON.stringify({ acct: req.acct, at: now }));
    await env.SUKA_KV.put("ibacct:" + req.acct, uid);
    req.status = "approved"; req.doneAt = now;
    await push(env, uid, "อนุมัติสิทธิ์ลูกค้า IB เรียบร้อยค่ะ ✅\nใช้บันทึกการเทรด + ปฏิทินเทรดในห้องกราฟได้ฟรีตลอด\n\nเข้า zuka-t4tacademy.com/chart แล้วกดเข้าสู่ระบบด้วย LINE บัญชีนี้ได้เลยค่ะ");
  } else if (b.action === "reject") {
    req.status = "rejected"; req.doneAt = now;
    await push(env, uid, `ขออภัยค่ะ ยังไม่พบเลขบัญชีเทรด ${req.acct} ในสายงานสุขา\nรบกวนตรวจเลขบัญชีอีกครั้ง แล้วพิมพ์ ต่อIB ตามด้วยเลขบัญชีใหม่ หรือพิมพ์สอบถามแอดมินในแชตนี้ได้เลยนะคะ 🙏`);
  } else if (b.action === "revoke") {
    await env.SUKA_KV.delete("ibuser:" + uid);
    if ((await env.SUKA_KV.get("ibacct:" + req.acct)) === uid) await env.SUKA_KV.delete("ibacct:" + req.acct);
    req.status = "revoked"; req.doneAt = now;
  } else return bad("action ไม่ถูกต้อง");
  await env.SUKA_KV.put("ibreq:" + uid, JSON.stringify(req));
  return json({ ok: true, item: req });
}

async function push(env, to, text) {
  try {
    await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
      body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
    });
  } catch (_) {}
}
