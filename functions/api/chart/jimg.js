// รูปประกอบบันทึกเทรด (สมาชิก / ลูกค้า IB)
// POST   /api/chart/jimg { data:"data:image/jpeg;base64,..." } -> { ok, id }
// GET    /api/chart/jimg?id=xxx  -> ไฟล์รูป (ต้องส่ง Bearer เหมือน API อื่น)
// DELETE /api/chart/jimg?id=xxx  -> { ok }
// เก็บใน KV แยกต่อรูป: cjimg:<jkey>:<id>  ดัชนีรายการ: cjimgs:<jkey>
import { json, bad, readJSON, getChartSession } from "../../_lib.js";

const MAX_BYTES = 900 * 1024; // หลังย่อรูปในเครื่องแล้ว ปกติ 150-400 KB
const MAX_IMGS = 600;         // ต่อบัญชี
const ID_RE = /^[a-z0-9]{10,24}$/;

export async function onRequest({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const r = await getChartSession(request, env);
  if (r.kicked) return json({ ok: false, kicked: true, error: "เข้าสู่ระบบจากเครื่องอื่นแล้ว" }, 401);
  if (!r.s) return bad("ไม่ได้เข้าสู่ระบบ", 401);
  if (r.access.tier < 2) return bad("บันทึกเทรดใช้ได้เฉพาะสมาชิก", 403);
  const kv = env.SUKA_KV, ikey = "cjimgs:" + r.jkey, url = new URL(request.url);

  if (request.method === "GET") {
    const id = url.searchParams.get("id") || "";
    if (!ID_RE.test(id)) return bad("ไม่พบรูป", 404);
    const { value, metadata } = await kv.getWithMetadata("cjimg:" + r.jkey + ":" + id, "arrayBuffer");
    if (!value) return bad("ไม่พบรูป", 404);
    return new Response(value, { headers: { "content-type": (metadata && metadata.ct) || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
  }

  if (request.method === "POST") {
    const body = await readJSON(request);
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ""));
    if (!m) return bad("ไฟล์รูปไม่ถูกต้อง (รองรับ JPG / PNG / WebP)");
    let bin;
    try { bin = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)); } catch { return bad("ไฟล์รูปไม่ถูกต้อง"); }
    if (bin.length > MAX_BYTES) return bad("รูปใหญ่เกินไป");
    const list = (await kv.get(ikey, "json")) || [];
    if (list.length >= MAX_IMGS) return bad("รูปเต็มแล้ว (สูงสุด " + MAX_IMGS + " รูป) ลบรูปเก่าในบันทึกก่อน");
    const id = (Date.now().toString(36) + crypto.getRandomValues(new Uint32Array(2)).reduce((s, v) => s + v.toString(36), "")).slice(0, 20).toLowerCase();
    await kv.put("cjimg:" + r.jkey + ":" + id, bin, { metadata: { ct: m[1] } });
    list.push(id);
    await kv.put(ikey, JSON.stringify(list));
    return json({ ok: true, id });
  }

  if (request.method === "DELETE") {
    const id = url.searchParams.get("id") || "";
    if (!ID_RE.test(id)) return bad("ไม่พบรูป", 404);
    await kv.delete("cjimg:" + r.jkey + ":" + id);
    const list = ((await kv.get(ikey, "json")) || []).filter((x) => x !== id);
    await kv.put(ikey, JSON.stringify(list));
    return json({ ok: true });
  }
  return bad("method not allowed", 405);
}
