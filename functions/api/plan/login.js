// POST /api/plan/login { acct, password } -> { ok, token, name, broker }
// กราฟสำหรับวางแผนเทรด: เฉพาะลูกค้าที่ต่อ IB สายงานสุขา
// รหัสผ่านนี้ "ไม่ใช่" รหัสผ่านบัญชีเทรดของโบรก — แอดมินออกให้หลังตรวจบัญชีในหน้า Partner
import { json, bad, readJSON, randomToken, hashPw, normAcct } from "../../_lib.js";

export async function onRequestPost({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  const b = await readJSON(request);
  const acct = normAcct(b.acct), pw = String(b.password || "").trim();
  if (!acct || !pw) return bad("กรอกเลขบัญชีเทรดและรหัสผ่าน");
  const ip = request.headers.get("cf-connecting-ip") || "0";
  const rl = "rl:plan:" + ip;
  const n = parseInt((await env.SUKA_KV.get(rl)) || "0", 10);
  if (n >= 10) return bad("ลองหลายครั้งเกินไป รอ 10 นาทีแล้วลองใหม่", 429);
  await env.SUKA_KV.put(rl, String(n + 1), { expirationTtl: 600 });

  const acc = await env.SUKA_KV.get("ibacc:" + acct, "json");
  if (!acc || acc.revoked || (await hashPw(pw, acc.salt)) !== acc.hash)
    return bad("เลขบัญชีเทรดหรือรหัสผ่านไม่ถูกต้อง · ยังไม่มีรหัสผ่าน ทักแอดมิน LINE @zuka");
  const token = randomToken();
  await env.SUKA_KV.put("csession:" + token, JSON.stringify({ ib: acct, pv: acc.pv, name: acc.name || acct, at: Date.now() }), { expirationTtl: 180 * 86400 });
  acc.lastAt = Date.now(); acc.logins = (acc.logins || 0) + 1; acc.session = token; // ใช้ได้ทีละ 1 เครื่อง
  await env.SUKA_KV.put("ibacc:" + acct, JSON.stringify(acc));
  await env.SUKA_KV.delete(rl);
  return json({ ok: true, token, name: acc.name || acct, broker: acc.broker });
}
