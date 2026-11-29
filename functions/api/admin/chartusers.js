// GET /api/admin/chartusers -> ผู้ลงทะเบียนห้องกราฟด้วย LINE (ล่าสุดก่อน)
import { json, bad, isAdmin, uidAccess } from "../../_lib.js";
export async function onRequestGet({ request, env }) {
  if (!isAdmin(request, env)) return bad("ไม่มีสิทธิ์", 401);
  const out = []; let cursor;
  do {
    const r = await env.SUKA_KV.list({ prefix: "cuser:", cursor });
    for (const k of r.keys) {
      const u = (await env.SUKA_KV.get(k.name, "json")) || {};
      const a = await uidAccess(k.name.slice(6), env);
      out.push({ name: u.name || "", createdAt: u.createdAt || 0, lastAt: u.lastAt || 0, logins: u.logins || 0, tier: a.tier, kind: a.kind || "" });
    }
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  out.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  return json({ ok: true, users: out });
}
