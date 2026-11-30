// POST /api/chart/link { code: "<รหัสเก่า>" } (Bearer)
// สมาชิกที่สมัครใหม่ (ได้รหัสใหม่) ดึงบันทึกการเทรดจากรหัสเก่ากลับมา
// รหัสเก่าเป็นหลักฐานความเป็นเจ้าของ (รหัสส่งให้ทาง LINE ของเจ้าของเท่านั้น และพิมพ์ "ขอรหัสห้องกราฟ" ขอซ้ำได้)
// รวมบันทึกของรหัสใหม่ (ถ้ามี) เข้ากับบันทึกเก่า แล้วให้รหัสใหม่ใช้บันทึกชุดเก่าต่อ
import { json, bad, normCode, readJSON, getChartSession } from "../../_lib.js";

export async function onRequestPost({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const r = await getChartSession(request, env);
  if (r.kicked) return json({ ok: false, kicked: true, error: "เข้าสู่ระบบจากเครื่องอื่นแล้ว" }, 401);
  if (!r.s) return bad("ไม่ได้เข้าสู่ระบบ", 401);
  if (r.access.tier < 2) return bad("ต้องเป็นสมาชิกก่อน แล้วค่อยดึงบันทึกเดิม", 403);

  const ip = request.headers.get("cf-connecting-ip") || "0";
  const rl = "rl:link:" + ip;
  const n = parseInt((await env.SUKA_KV.get(rl)) || "0", 10);
  if (n >= 8) return bad("ลองหลายครั้งเกินไป รอ 10 นาทีแล้วลองใหม่", 429);
  await env.SUKA_KV.put(rl, String(n + 1), { expirationTtl: 600 });

  // รหัสปัจจุบันของผู้ใช้ (เข้าด้วยรหัส หรือ LINE ที่บอทออกรหัสให้)
  let cur = r.s.code || (r.s.uid ? await env.SUKA_KV.get("chartuser:" + r.s.uid) : null);
  if (!cur) return bad("บัญชีนี้ไม่มีรหัสสมาชิก ทักแอดมิน LINE @zuka ให้ช่วยย้ายบันทึก");
  const curRec = await env.SUKA_KV.get("code:" + cur, "json");
  if (!curRec) return bad("ไม่พบรหัสปัจจุบัน");

  const old = normCode((await readJSON(request)).code);
  if (!/^[A-Z0-9]{2,8}-[A-Z0-9]{4,8}$/.test(old)) return bad("รูปแบบรหัสไม่ถูกต้อง");
  if (old === cur) return bad("นี่คือรหัสที่ใช้อยู่ตอนนี้ ใส่รหัสเก่าที่เคยใช้");
  const oldRec = await env.SUKA_KV.get("code:" + old, "json");
  if (!oldRec || oldRec.revoked) return bad("ไม่พบรหัสเก่านี้ ตรวจตัวสะกดอีกครั้ง หรือพิมพ์ \"ขอรหัสห้องกราฟ\" ใน LINE @zuka");

  const oldJ = oldRec.jkey || old, curJ = curRec.jkey || cur;
  if (oldJ === curJ) return json({ ok: true, n: ((await env.SUKA_KV.get("cjournal:" + oldJ, "json")) || []).length, already: true });

  const a = (await env.SUKA_KV.get("cjournal:" + oldJ, "json")) || [];
  const b = (await env.SUKA_KV.get("cjournal:" + curJ, "json")) || [];
  const seen = new Set(a.map((t) => t.id));
  const merged = a.concat(b.filter((t) => !seen.has(t.id))).slice(0, 5000);
  await env.SUKA_KV.put("cjournal:" + oldJ, JSON.stringify(merged));
  curRec.jkey = oldJ;
  curRec.note = (curRec.note || "") + ` · ดึงบันทึกจาก ${old}`;
  await env.SUKA_KV.put("code:" + cur, JSON.stringify(curRec));
  await env.SUKA_KV.delete(rl);
  return json({ ok: true, n: merged.length, fromOld: a.length });
}
