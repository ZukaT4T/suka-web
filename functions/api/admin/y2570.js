// POST /api/admin/y2570 { uid, amount: 3999|1499|1111, name?, paidAt? }
// แอดมินเช็กยอดเข้าบัญชีเองแล้ว (เช่น EasySlip ตอบ slip_pending) -> ออกรหัสคอร์สปี 2570 + ลงชีท + บอทส่งรหัสให้ลูกค้าทาง LINE
import { json, bad, isAdmin, readJSON } from "../../_lib.js";
import { issueY2570, displayName } from "../line-webhook.js";

export async function onRequestPost({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const b = await readJSON(request);
  const uid = String(b.uid || "");
  if (!/^U[0-9a-f]{32}$/.test(uid)) return bad("uid ไม่ถูกต้อง");
  // {uid, markOnly: "SUKA-XXXX"} = แค่ซ่อนปุ่มของสลิปที่ค้าง (กรณีออกรหัสให้ไปแล้วทางอื่น)
  if (b.markOnly) {
    const log = (await env.SUKA_KV.get("sliplog", "json")) || [];
    for (const e of log) if (e.userId === uid && e.result === "needs_admin" && !e.done) e.done = String(b.markOnly);
    await env.SUKA_KV.put("sliplog", JSON.stringify(log));
    return json({ ok: true, marked: true });
  }
  const amount = Number(b.amount);
  if (![3999, 1499, 1111].includes(amount)) return bad("ยอดต้องเป็น 3999 / 1499 / 1111");
  const name = String(b.name || "").trim() || (await displayName(uid, env)) || "";
  const paidAt = Number(b.paidAt) || Date.now();
  const r = await issueY2570(env, { userId: uid, name, amount, transRef: "แอดมินยืนยันยอด", paidAt, manual: true });
  // ยกเลิกการตรวจซ้ำอัตโนมัติของลูกค้าคนนี้ (กันออกรหัสซ้ำ)
  const pend = await env.SUKA_KV.list({ prefix: "slippend:" });
  for (const k of pend.keys) if (k.name.endsWith(":" + uid)) await env.SUKA_KV.delete(k.name);
  // ซ่อนปุ่มยืนยันยอดของสลิปที่ค้างของลูกค้าคนนี้ (กันออกรหัสซ้ำ)
  const log = (await env.SUKA_KV.get("sliplog", "json")) || [];
  let ch = false;
  for (const e of log) if (e.userId === uid && e.result === "needs_admin" && !e.done) { e.done = r.code; ch = true; }
  if (ch) await env.SUKA_KV.put("sliplog", JSON.stringify(log));
  let sent = false;
  try {
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
      body: JSON.stringify({ to: uid, messages: [{ type: "text", text: r.text }] }),
    });
    sent = res.ok ? true : res.status + " " + (await res.text()).slice(0, 200);
  } catch (e) { sent = String(e); }
  return json({ ok: true, code: r.code, book: r.book, name, sent });
}
