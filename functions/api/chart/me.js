// GET /api/chart/me (Bearer) -> { ok, name, tier, expiresAt, kind }   DELETE = ออกจากระบบ
import { json, bad, getChartSession } from "../../_lib.js";

export async function onRequestGet({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const r = await getChartSession(request, env);
  if (r.kicked) return json({ ok: false, kicked: true, error: "รหัสนี้ถูกเข้าสู่ระบบจากเครื่องอื่น เครื่องนี้จึงออกจากระบบ (ใช้ได้ทีละ 1 เครื่อง)" }, 401);
  if (!r.s) return bad("ไม่ได้เข้าสู่ระบบ", 401);
  if (r.s.uid) await env.SUKA_KV.put("cuser:" + r.s.uid, JSON.stringify({ ...((await env.SUKA_KV.get("cuser:" + r.s.uid, "json")) || {}), lastAt: Date.now() }));
  return json({ ok: true, name: r.s.name, pic: r.s.pic || "", via: r.s.uid ? "line" : "code", tier: r.access.tier, expiresAt: r.access.expiresAt || 0, kind: r.access.kind, expired: r.access.why === "expired", ib: !!r.s.ib, plan: !!r.s.ib || r.access.tier >= 2 });
}

export async function onRequestDelete({ request, env }) {
  const r = await getChartSession(request, env);
  if (r.s) {
    await env.SUKA_KV.delete("csession:" + r.s.token);
    if (r.rec && r.s.code) { delete r.rec.chartSession; await env.SUKA_KV.put("code:" + r.s.code, JSON.stringify(r.rec)); }
  }
  return json({ ok: true });
}
