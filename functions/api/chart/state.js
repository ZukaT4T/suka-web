// GET /api/chart/state  -> { ok, state }     PUT { state } -> { ok }
// เก็บการตั้งค่าห้องกราฟล่าสุด (สินทรัพย์ ไทม์เฟรม อินดิเคเตอร์ จำนวนจอ รายการของฉัน ค่าในเครื่องคำนวณ) ผูกกับบัญชี
import { json, bad, readJSON, getChartSession } from "../../_lib.js";

export async function onRequest({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const r = await getChartSession(request, env);
  if (r.kicked) return json({ ok: false, kicked: true, error: "เข้าสู่ระบบจากเครื่องอื่นแล้ว" }, 401);
  if (!r.s) return bad("ไม่ได้เข้าสู่ระบบ", 401);
  const key = "cstate:" + r.skey;
  if (request.method === "GET") return json({ ok: true, state: (await env.SUKA_KV.get(key, "json")) || null });
  if (request.method === "PUT") {
    const body = await readJSON(request);
    const st = body.state;
    if (!st || typeof st !== "object" || Array.isArray(st)) return bad("ข้อมูลไม่ถูกต้อง");
    const raw = JSON.stringify(st);
    if (raw.length > 20000) return bad("ข้อมูลใหญ่เกินไป");
    await env.SUKA_KV.put(key, raw);
    return json({ ok: true });
  }
  return bad("method not allowed", 405);
}
