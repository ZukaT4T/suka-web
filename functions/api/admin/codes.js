// แอดมิน (header x-admin-key = ADMIN_KEY)
// GET    /api/admin/codes            -> รายการรหัสทั้งหมด
// POST   /api/admin/codes {count, note, type} -> สร้างรหัสใหม่ (type: "course" | "chart2" | "chart4" = ห้องกราฟ 30 วัน)
// PATCH  /api/admin/codes {code, days, tier} -> ต่ออายุรหัสห้องกราฟ · {code, setName} -> เปลี่ยนชื่อที่ใช้เข้าห้องเรียน
// DELETE /api/admin/codes {code}     -> ยกเลิกรหัส (revoke) / {code, restore:true} คืนสถานะ
import { json, bad, isAdmin, randomCode, normCode, readJSON, extendChart, Y2570_UNTIL } from "../../_lib.js";

export async function onRequest({ request, env }) {
  if (!env.SUKA_KV) return bad("ระบบยังไม่พร้อม (KV)", 500);
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);

  if (request.method === "GET") {
    const out = []; let cursor;
    do {
      const r = await env.SUKA_KV.list({ prefix: "code:", cursor });
      for (const k of r.keys) {
        const rec = await env.SUKA_KV.get(k.name, "json");
        const { session, chartSession, ...rest } = rec || {};
        out.push({ code: k.name.slice(5), ...rest, online: !!session, chartOnline: !!chartSession });
      }
      cursor = r.list_complete ? null : r.cursor;
    } while (cursor);
    out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return json({ ok: true, codes: out });
  }

  if (request.method === "POST") {
    const body = await readJSON(request);
    const count = Math.min(Math.max(parseInt(body.count || 1, 10), 1), 50);
    const note = String(body.note || "").slice(0, 80);
    const made = [];
    for (let i = 0; i < count; i++) {
      const chart = body.type === "chart2" || body.type === "chart4" || body.type === "private";
      let code; do { code = randomCode(chart ? "CHART" : "SUKA"); } while (await env.SUKA_KV.get("code:" + code));
      const rec = chart ? extendChart({ createdAt: Date.now(), note }, body.type === "chart4" ? 4 : 2, Math.min(Math.max(parseInt(body.days || 30, 10), 1), 400))
        : { createdAt: Date.now(), note, course: "beginner48" };
      if (body.type === "y2570") { rec.plan = "y2570"; rec.learnUntil = Y2570_UNTIL; } // คอร์สปี 2570: ใช้ได้ถึง 31 ธ.ค. 2570 · "course" = ตลอดชีพ (ไว้ออกรหัสแทนให้นักเรียนเก่า 1,490)
      if (body.type === "private") { rec.student = true; rec.tier = 2; rec.expiresAt = Date.now() + 100 * 365 * 86400000; } // นักเรียนไพรเวท: ห้องกราฟฟรีตลอด
      await env.SUKA_KV.put("code:" + code, JSON.stringify(rec));
      made.push(code);
    }
    return json({ ok: true, codes: made });
  }

  if (request.method === "PATCH") {
    const body = await readJSON(request);
    const code = normCode(body.code);
    const rec = await env.SUKA_KV.get("code:" + code, "json");
    // {code, staff:true|false} = รหัสทีมงาน: ห้องกราฟเต็มทุกฟังก์ชัน (บันทึกเทรด + กราฟวางแผนเทรด) ไม่หมดอายุ
    if (rec && typeof body.staff === "boolean") {
      if (body.staff) rec.staff = true; else delete rec.staff;
      await env.SUKA_KV.put("code:" + code, JSON.stringify(rec));
      return json({ ok: true, code, staff: !!rec.staff });
    }
    // {code, setName} = เปลี่ยนชื่อที่ใช้เข้าห้องเรียน (ชื่อว่าง = ให้กรอกชื่อใหม่ได้ตอนเข้าครั้งต่อไป)
    if (rec && body.setName !== undefined) {
      const nm = String(body.setName || "").trim().slice(0, 60);
      if (nm) rec.usedBy = nm; else delete rec.usedBy;
      await env.SUKA_KV.put("code:" + code, JSON.stringify(rec));
      return json({ ok: true, code, usedBy: rec.usedBy || "" });
    }
    if (!rec || rec.kind !== "chart") return bad("ไม่พบรหัสห้องกราฟ", 404);
    extendChart(rec, body.tier === 4 ? 4 : body.tier === 2 ? 2 : rec.tier, Math.min(Math.max(parseInt(body.days || 30, 10), 1), 400));
    await env.SUKA_KV.put("code:" + code, JSON.stringify(rec));
    return json({ ok: true, code, expiresAt: rec.expiresAt, tier: rec.tier });
  }

  if (request.method === "DELETE") {
    const body = await readJSON(request);
    const code = normCode(body.code);
    const rec = await env.SUKA_KV.get("code:" + code, "json");
    if (!rec) return bad("ไม่พบรหัส", 404);
    rec.revoked = !body.restore;
    await env.SUKA_KV.put("code:" + code, JSON.stringify(rec));
    return json({ ok: true, code, revoked: rec.revoked });
  }
  return bad("method not allowed", 405);
}
