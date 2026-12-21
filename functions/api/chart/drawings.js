// GET /api/chart/drawings?sym=XAUUSDT -> { ok, items }      PUT { sym, items } -> { ok, n }
// เส้นที่ตีไว้ในหน้า "กราฟตีเส้น" — เก็บแยกตามบัญชีและสินทรัพย์ (ใช้ได้ทุกไทม์เฟรม)
import { json, bad, readJSON, getChartSession } from "../../_lib.js";

const TYPES = new Set(["hline", "trend", "ray", "rect", "fib", "up", "dn", "text", "path", "prange", "pline", "alert"]);
const SYM = /^[A-Z0-9]{3,20}$/;
const MAX = 400;
const num = (v) => (Number.isFinite(+v) ? +v : null);
function clean(it) {
  if (!it || !TYPES.has(it.type) || !Array.isArray(it.pts)) return null;
  const pts = it.pts.slice(0, it.type === "path" ? 20 : 2).map((p) => ({ t: Math.round(num(p && p.t)), p: num(p && p.p) })).filter((p) => Number.isFinite(p.t) && p.p !== null);
  const need = ["trend", "rect", "fib", "prange", "path", "pline"].includes(it.type) ? 2 : 1;
  if (pts.length < need) return null;
  const out = { id: String(it.id || "").slice(0, 24) || Math.random().toString(36).slice(2, 10), type: it.type, pts: it.type === "path" ? pts : pts.slice(0, need) };
  if (/^#[0-9a-fA-F]{6}$/.test(it.color || "")) out.color = it.color;
  if ([1, 2, 3].includes(it.w)) out.w = it.w;
  if (["d", "o"].includes(it.ls) || (it.ls === "s" && it.type === "pline")) out.ls = it.ls;
  if (it.type === "alert" && num(it.fired) > 0) out.fired = Math.round(num(it.fired)); // เตือนแล้ว
  if (it.u === 1 || it.u === 2) out.u = it.u; // 1=แปลง USDT→USD แล้ว, 2=ปรับเทียบสปอตแล้ว
  if (it.name && it.type !== "text") out.name = String(it.name).slice(0, 40);
  if (["l", "c", "r"].includes(it.nh)) out.nh = it.nh;
  if (["t", "m", "b"].includes(it.nv)) out.nv = it.nv;
  if (it.type === "text") out.text = String(it.text || "").slice(0, 80);
  if (it.type === "rect") { const fo = num(it.fo); if (fo !== null && fo >= 0 && fo <= 0.8) out.fo = Math.round(fo * 100) / 100; } // ความเข้มพื้นกล่อง
  if (it.type === "text") { // ขนาด 10-44, ความเข้ม 10-100%, อยู่หลังกราฟ
    const fs = Math.round(num(it.fs)); if (fs >= 10 && fs <= 44) out.fs = fs;
    const op = num(it.op); if (op !== null && op >= 0.1 && op < 1) out.op = Math.round(op * 100) / 100;
    if (it.z === "b") out.z = "b";
    if (Array.isArray(it.pin) && it.pin.length === 2) { const px = num(it.pin[0]), py = num(it.pin[1]); if (px !== null && py !== null && px >= 0 && px <= 1 && py >= 0 && py <= 1) out.pin = [Math.round(px * 1e4) / 1e4, Math.round(py * 1e4) / 1e4]; } // ปักหมุดกับจอ
  }
  return out;
}

export async function onRequest({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const r = await getChartSession(request, env);
  if (r.kicked) return json({ ok: false, kicked: true, error: "เข้าสู่ระบบจากเครื่องอื่นแล้ว" }, 401);
  if (!r.s) return bad("ไม่ได้เข้าสู่ระบบ", 401);
  if (!r.s.ib && r.access.tier < 2) return bad("กราฟสำหรับวางแผนเทรดใช้ได้เฉพาะสมาชิก 69/599 บาท และลูกค้า IB", 403);
  if (request.method === "GET") {
    const sym = new URL(request.url).searchParams.get("sym") || "";
    if (!SYM.test(sym)) return bad("สินทรัพย์ไม่ถูกต้อง");
    return json({ ok: true, items: (await env.SUKA_KV.get("cdraw:" + r.skey + ":" + sym, "json")) || [] });
  }
  if (request.method === "PUT") {
    const body = await readJSON(request);
    const sym = String(body.sym || "");
    if (!SYM.test(sym) || !Array.isArray(body.items)) return bad("ข้อมูลไม่ถูกต้อง");
    const items = body.items.slice(0, MAX).map(clean).filter(Boolean);
    await env.SUKA_KV.put("cdraw:" + r.skey + ":" + sym, JSON.stringify(items));
    return json({ ok: true, n: items.length });
  }
  return bad("method not allowed", 405);
}
