// GET /api/chart/journal (Bearer)        -> { ok, trades:[...] }
// PUT /api/chart/journal { trades:[...] } -> { ok, n }
// เฉพาะสมาชิก (2 จอขึ้นไป) — บันทึกผูกกับรหัส ใช้ได้ทุกเครื่อง
import { json, bad, readJSON, getChartSession } from "../../_lib.js";

const MAX = 5000;
const STR = (v, n) => String(v ?? "").slice(0, n);
function clean(t) {
  const pl = Number(t.pl);
  if (!/^\d{4}-\d\d-\d\d$/.test(String(t.date || "")) || !Number.isFinite(pl)) return null;
  return { id: Number(t.id) || Date.now(), date: t.date, sym: STR(t.sym, 30), side: t.side === "Sell" ? "Sell" : "Buy",
    in: STR(t.in, 20), out: STR(t.out, 20), lot: STR(t.lot, 20), pl: Math.round(pl * 100) / 100,
    set: STR(t.set, 60), emo: STR(t.emo, 40), plan: t.plan === "0" ? "0" : "1", note: STR(t.note, 1000) };
}

export async function onRequest({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const r = await getChartSession(request, env);
  if (r.kicked) return json({ ok: false, kicked: true, error: "เข้าสู่ระบบจากเครื่องอื่นแล้ว" }, 401);
  if (!r.s) return bad("ไม่ได้เข้าสู่ระบบ", 401);
  if (r.access.tier < 2) return bad(r.access.why === "expired" ? "สมาชิกหมดอายุแล้ว" : "บันทึกเทรดใช้ได้เฉพาะสมาชิก", 403);
  const key = "cjournal:" + r.s.code;
  if (request.method === "GET") return json({ ok: true, trades: (await env.SUKA_KV.get(key, "json")) || [] });
  if (request.method === "PUT") {
    const body = await readJSON(request);
    if (!Array.isArray(body.trades)) return bad("ข้อมูลไม่ถูกต้อง");
    const trades = body.trades.slice(0, MAX).map(clean).filter(Boolean);
    await env.SUKA_KV.put(key, JSON.stringify(trades));
    return json({ ok: true, n: trades.length });
  }
  return bad("method not allowed", 405);
}
