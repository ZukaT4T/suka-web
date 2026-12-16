// helpers ใช้ร่วมกันทุก API (Cloudflare Pages Functions)
export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });

// รหัสบทเรียน: Part 1 = EP01–EP48, Part 2 = P2-EP01, P2-EP02, …
export const EP_RE = /^(?:P2-)?EP\d{2}$/;

export const bad = (msg, status = 400) => json({ ok: false, error: msg }, status);

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // ตัดตัวที่สับสน (0/O, 1/I)
export function randomCode(prefix = "SUKA") {
  const a = new Uint8Array(4); crypto.getRandomValues(a);
  return prefix + "-" + Array.from(a, (b) => ALPHABET[b % ALPHABET.length]).join("");
}
export function randomToken() {
  const a = new Uint8Array(24); crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function normCode(s) {
  return String(s || "").trim().toUpperCase().replace(/\s+/g, "");
}

// ---- session ----
export async function getSession(request, env) {
  const h = request.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token) return null;
  const raw = await env.SUKA_KV.get("session:" + token);
  if (!raw) return null;
  const s = JSON.parse(raw);
  s.token = token;
  const a = await checkActive(s, env);
  return a.ok ? s : null;
}

// เข้าระบบได้ทีละเครื่อง: token ต้องเป็นเครื่องล่าสุดที่ล็อกอินด้วยรหัสนี้ (rec.session)
// รหัสเก่าที่ยังไม่มี rec.session -> เครื่องแรกที่เรียกเข้ามาหลังอัปเดตจะได้สิทธิ์ เครื่องอื่นหลุด
// คอร์สประจำปี 2570: รหัสที่ออกตั้งแต่ 8 ธ.ค. 2569 ใช้ห้องเรียนได้ถึง 31 ธ.ค. 2570 เวลา 23:59 น. (เวลาไทย)
// รหัสเก่า (คอร์ส 1,490) ไม่มี learnUntil = ใช้ได้ตลอดชีพ
export const Y2570_UNTIL = Date.UTC(2027, 11, 31, 16, 59, 59, 999);
export const LEARN_EXPIRED_MSG = "รหัสนี้หมดอายุแล้ว (คอร์สประจำปี 2570 ใช้ได้ถึง 31 ธ.ค. 2570 เวลา 23:59 น.) ต่ออายุ ทักแชต LINE @zuka ค่ะ";
export function learnExpired(rec, now = Date.now()) { return !!(rec && rec.learnUntil && now > rec.learnUntil); }

export async function checkActive(s, env) {
  const raw = await env.SUKA_KV.get("code:" + s.code);
  if (!raw) return { ok: false };
  const rec = JSON.parse(raw);
  if (rec.revoked) return { ok: false, revoked: true };
  if (learnExpired(rec)) return { ok: false, expired: true };
  if (s.kicked) return { ok: false, kicked: true };
  if (!rec.session) { rec.session = s.token; await env.SUKA_KV.put("code:" + s.code, JSON.stringify(rec)); return { ok: true }; }
  if (rec.session !== s.token) { await env.SUKA_KV.put("session:" + s.token, JSON.stringify({ kicked: true, code: s.code }), { expirationTtl: 7 * 86400 }); return { ok: false, kicked: true }; }
  return { ok: true };
}

// ใช้กับ /api/me เพื่อบอกเหตุผลที่หลุด (ถูกล็อกอินจากเครื่องอื่น)
export async function sessionStatus(request, env) {
  const h = request.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token) return { s: null };
  const raw = await env.SUKA_KV.get("session:" + token);
  if (!raw) return { s: null };
  const s = JSON.parse(raw); s.token = token;
  const a = await checkActive(s, env);
  return a.ok ? { s } : { s: null, kicked: !!a.kicked, revoked: !!a.revoked, expired: !!a.expired };
}

export function isAdmin(request, env) {
  const key = request.headers.get("x-admin-key") || "";
  return env.ADMIN_KEY && key && timingSafeEqual(key, env.ADMIN_KEY);
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function readJSON(request) {
  try { return await request.json(); } catch { return {}; }
}

// ผู้มีสิทธิ์อัปโหลดคลิป: แอดมิน หรือรหัสอัปโหลดชั่วคราวที่แอดมินสร้าง (หมดอายุเอง)
export async function isUploader(request, env) {
  if (isAdmin(request, env)) return true;
  const t = request.headers.get("x-upload-ticket") || "";
  if (!/^[0-9a-f]{48}$/.test(t)) return false;
  return !!(await env.SUKA_KV.get("upticket:" + t));
}

// เช็กสิทธิ์นักเรียนจาก token (ใช้กับ <video src> ที่ส่ง header ไม่ได้)
export async function sessionFromToken(token, env) {
  if (!/^[0-9a-f]{48}$/.test(token || "")) return null;
  const raw = await env.SUKA_KV.get("session:" + token);
  if (!raw) return null;
  const s = JSON.parse(raw); s.token = token;
  const a = await checkActive(s, env);
  return a.ok ? s : null;
}

// ---- ห้องกราฟ (สมาชิก) ----
// รหัสห้องกราฟ: code:CHART-XXXX = { kind:"chart", tier:2, expiresAt, ... }  (99 บาท/30 วัน = บันทึกการเทรด; tier >= 2 = สมาชิก)
// รหัสคอร์ส (ไม่มี kind) = นักเรียน: ห้องกราฟฟรี (tier 1) · บันทึกเทรดต้องสมัครสมาชิก
// เซสชันห้องกราฟแยกจากห้องเรียน: csession:<token> และ rec.chartSession (เข้าได้ทีละ 1 เครื่อง)
export const CHART_DAYS = 30;
export const CHART_PLANS = { 69: { tier: 2, days: 30, name: "สมาชิกห้องกราฟ 1 เดือน" }, 599: { tier: 2, days: 365, name: "สมาชิกห้องกราฟ 1 ปี" }, 99: { tier: 2, days: 30, name: "สมาชิกห้องกราฟ 1 เดือน" } }; // 99 = ราคาเดิม (ยังรับไว้) // จอไม่ล็อก — สมาชิก = บันทึกการเทรด + ปฏิทินเทรด
export function chartAccess(rec, now = Date.now()) {
  if (!rec || rec.revoked) return { tier: 1, why: "revoked" };
  // รหัสทีมงาน (สุขา / EK): ใช้ห้องกราฟได้ทุกฟังก์ชัน ไม่มีวันหมดอายุ (ตั้งที่หน้าแอดมิน PATCH {code, staff:true})
  if (rec.staff) return { tier: 4, expiresAt: Date.UTC(2099, 0, 1), kind: "staff" };
  if (rec.kind === "chart") {
    if (!rec.expiresAt || rec.expiresAt < now) return { tier: 1, why: "expired", expiresAt: rec.expiresAt || 0, kind: "chart" };
    if (rec.student) return { tier: 1, expiresAt: 0, kind: "student" }; // รหัสนักเรียนไพรเวท: ใช้ฟรีเฉพาะห้องกราฟ (ยกเลิกบันทึกเทรดฟรีสำหรับนักเรียน 1 ธ.ค. 2026)
    return { tier: rec.tier === 4 ? 4 : 2, expiresAt: rec.expiresAt, kind: "chart" };
  }
  return { tier: 1, expiresAt: 0, kind: "student" }; // รหัสนักเรียน (SUKA-): ไม่มีบันทึกเทรดฟรีแล้ว ต้องสมัครสมาชิก 69/599
}
// ต่ออายุ: นับต่อจากวันหมดอายุเดิมถ้ายังไม่หมด, ไม่งั้นนับจากวันนี้; ระดับ = แพ็กที่จ่ายล่าสุด
export function extendChart(rec, tier, days = CHART_DAYS, now = Date.now()) {
  const base = rec.expiresAt && rec.expiresAt > now ? rec.expiresAt : now;
  rec.kind = "chart"; rec.tier = tier; rec.expiresAt = base + days * 86400000;
  return rec;
}
// สิทธิ์จากบัญชี LINE: รหัสสมาชิกห้องกราฟที่บอทออกให้บัญชีนี้ (chartuser:<uid>) เท่านั้น = สมาชิก
export async function uidAccess(uid, env) {
  let best = { tier: 1 }, jkey = "u:" + uid;
  const cc = await env.SUKA_KV.get("chartuser:" + uid);
  if (cc) {
    const crec = await env.SUKA_KV.get("code:" + cc, "json");
    // นักเรียนที่เคยใช้บันทึกเทรดฟรีผ่าน LINE (บันทึกอยู่ที่ u:<uid>) แล้วมาสมัครสมาชิกด้วย LINE เดิม -> ผูกบันทึกเดิมให้อัตโนมัติ
    if (crec && !crec.jkey && !(await env.SUKA_KV.get("cjournal:" + cc)) && (await env.SUKA_KV.get("cjournal:u:" + uid))) {
      crec.jkey = "u:" + uid; await env.SUKA_KV.put("code:" + cc, JSON.stringify(crec));
    }
    jkey = (crec && crec.jkey) || cc;
    const a = chartAccess(crec);
    if (a.tier > best.tier) best = a; else if (a.why === "expired") best = { ...best, why: "expired", expiresAt: a.expiresAt };
  }
  // 1 ธ.ค. 2026: นักเรียน (ไพรเวท/คอร์ส) ไม่ได้บันทึกเทรดฟรีแล้ว · tier 2 = สมาชิก 69/599 (ลูกค้า IB เข้าด้วยเลขบัญชีเทรด ดู getChartSession)
  return { ...best, jkey };
}
// เซสชันห้องกราฟ: csession:<token> = { code?, uid?, name, pic? }
//   code = ล็อกอินด้วยรหัส (ทีละ 1 เครื่อง ผ่าน rec.chartSession)   uid = ล็อกอินด้วย LINE
export async function getChartSession(request, env) {
  const h = request.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!/^[0-9a-f]{48}$/.test(token)) return { s: null };
  const s = await env.SUKA_KV.get("csession:" + token, "json");
  if (!s) return { s: null };
  if (s.kicked) return { s: null, kicked: true };
  if (s.ib) { // ลูกค้า IB เข้ากราฟวางแผนเทรดด้วยเลขบัญชีเทรด + รหัสผ่านที่แอดมินออกให้
    const acc = await env.SUKA_KV.get("ibacc:" + s.ib, "json");
    if (!acc || acc.revoked || acc.pv !== s.pv) return { s: null, revoked: true };
    if (acc.session && acc.session !== token) return { s: null, kicked: true }; // เข้าสู่ระบบจากเครื่องอื่นแล้ว (ทีละ 1 เครื่อง)
    return { s: { ...s, token }, rec: null, access: { tier: 2, kind: "ib", expiresAt: 0 }, jkey: "i:" + s.ib, skey: "i:" + s.ib }; // ลูกค้า IB: บันทึกเทรด + กราฟวางแผนเทรด
  }
  let rec = null, access = { tier: 1 }, jkey = null;
  if (s.code) {
    rec = await env.SUKA_KV.get("code:" + s.code, "json");
    if (!rec || rec.revoked) return { s: null, revoked: true };
    if (rec.chartSession !== token) {
      await env.SUKA_KV.put("csession:" + token, JSON.stringify({ kicked: true, code: s.code }), { expirationTtl: 7 * 86400 });
      return { s: null, kicked: true };
    }
    access = chartAccess(rec); jkey = rec.jkey || s.code; // jkey: บันทึกเดิมที่เชื่อมไว้ (สมัครใหม่แล้วดึงประวัติเก่ามา)
  }
  if (s.uid) {
    // ทีละ 1 เครื่อง: LINE นี้ หรือรหัสสมาชิกของ LINE นี้ ถูกเข้าสู่ระบบที่เครื่องอื่นแล้ว
    const ls = await env.SUKA_KV.get("lsess:" + s.uid);
    if (ls && ls !== token) return { s: null, kicked: true };
    const cc = await env.SUKA_KV.get("chartuser:" + s.uid);
    if (cc) { const crec = await env.SUKA_KV.get("code:" + cc, "json"); if (crec && crec.chartSession && crec.chartSession !== token) return { s: null, kicked: true }; }
    const ua = await uidAccess(s.uid, env);
    if (ua.tier > access.tier || !jkey) { access = ua; jkey = ua.jkey; }
  }
  return { s: { ...s, token }, rec, access, jkey, skey: s.uid ? "u:" + s.uid : "c:" + s.code };
}
export const thDate = (t) => new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 10).split("-").reverse().join("/");

// LINE Login channel "ห้องกราฟ สุขาสอนเทรด" (provider ZUKA AI OFFICE) — Channel ID ไม่ใช่ความลับ
// Channel secret ต้องตั้งเป็น secret ใน Cloudflare: LINE_LOGIN_CHANNEL_SECRET
export const lineLoginId = (env) => env.LINE_LOGIN_CHANNEL_ID || "2012856799";

// ---- รหัสผ่านลูกค้า IB (กราฟวางแผนเทรด) ----
const PW_ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function randomPassword(n = 8) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return Array.from(a, (b) => PW_ABC[b % PW_ABC.length]).join("");
}
export async function hashPw(pw, salt) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + ":" + String(pw).trim().toUpperCase()));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
export const normAcct = (s) => String(s || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase().slice(0, 20);
