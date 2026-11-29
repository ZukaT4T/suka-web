// POST /api/chart/login { name, code } -> { ok, token, name, tier, expiresAt, kind }
// ใช้ได้ทั้งรหัสห้องกราฟ (CHART-xxxx) และรหัส VIP คอร์ส (นักเรียนได้ 2 จอฟรี)
// เข้าได้ทีละ 1 เครื่อง (แยกจากห้องเรียน: ล็อกอินห้องกราฟไม่ทำให้ห้องเรียนหลุด)
import { json, bad, normCode, randomToken, readJSON, chartAccess, thDate } from "../../_lib.js";

export async function onRequestPost({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const body = await readJSON(request);
  const name = String(body.name || "").trim().slice(0, 60);
  const code = normCode(body.code);
  if (!name) return bad("กรุณากรอกชื่อ");
  if (!/^[A-Z0-9]{2,8}-[A-Z0-9]{4,8}$/.test(code)) return bad("รูปแบบรหัสไม่ถูกต้อง");

  const ip = request.headers.get("cf-connecting-ip") || "0";
  const rlKey = "rl:c:" + ip;
  const tries = parseInt((await env.SUKA_KV.get(rlKey)) || "0", 10);
  if (tries >= 10) return bad("ลองหลายครั้งเกินไป รอ 10 นาทีแล้วลองใหม่", 429);
  await env.SUKA_KV.put(rlKey, String(tries + 1), { expirationTtl: 600 });

  const rec = await env.SUKA_KV.get("code:" + code, "json");
  if (!rec) return bad("รหัสไม่ถูกต้อง ตรวจตัวสะกดอีกครั้ง หรือทักแชต LINE @zuka");
  if (rec.revoked) return bad("รหัสนี้ถูกยกเลิกแล้ว ทักแชต LINE @zuka");
  const acc = chartAccess(rec);
  if (acc.why === "expired") return bad(`สมาชิกหมดอายุแล้วเมื่อ ${thDate(acc.expiresAt)} ต่ออายุโดยโอนแล้วส่งสลิปในแชต LINE @zuka`);

  const same = (a, b) => a.replace(/\s+/g, "").toLowerCase() === b.replace(/\s+/g, "").toLowerCase();
  if (!rec.usedBy) { rec.usedBy = name; rec.usedAt = Date.now(); }
  else if (!same(rec.usedBy, name)) return bad("รหัสนี้ถูกใช้แล้วโดยชื่ออื่น กรอกชื่อให้ตรงกับครั้งแรก หรือทักแชต LINE @zuka");

  const token = randomToken();
  if (rec.chartSession) await env.SUKA_KV.put("csession:" + rec.chartSession, JSON.stringify({ kicked: true, code }), { expirationTtl: 7 * 86400 });
  rec.chartSession = token; rec.chartLoginAt = Date.now();
  await env.SUKA_KV.put("code:" + code, JSON.stringify(rec));
  await env.SUKA_KV.put("csession:" + token, JSON.stringify({ code, name: rec.usedBy, at: Date.now() }));
  await env.SUKA_KV.delete(rlKey);
  return json({ ok: true, token, name: rec.usedBy, tier: acc.tier, expiresAt: acc.expiresAt || 0, kind: acc.kind });
}
