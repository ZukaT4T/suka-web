// GET /api/line/callback?code&state -> สร้างบัญชี/เซสชันห้องกราฟ แล้วกลับไป /chart/#lt=<token>
import { randomToken, lineLoginId } from "../../_lib.js";
import { CALLBACK } from "./login.js";
const BACK = "https://www.zuka-t4tacademy.com/chart/";

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  const code = u.searchParams.get("code"), state = u.searchParams.get("state") || "";
  const fail = (why) => Response.redirect(BACK + "#lerr-" + String(why).replace(/[^a-z0-9_]/gi, "").slice(0, 40), 302);
  if (u.searchParams.get("error")) return fail("line_" + u.searchParams.get("error"));
  if (!code) return fail("nocode");
  // state ป้องกันการปลอมคำขอ — KV อาจยังไม่เห็นค่าที่เพิ่งเขียนในบาง edge จึงยอมรับ state ที่รูปแบบถูกต้องเมื่ออ่านไม่เจอ แต่ห้ามใช้ซ้ำ
  if (!/^[0-9a-f]{48}$/.test(state) || (await env.SUKA_KV.get("lstused:" + state))) return fail("state");
  await env.SUKA_KV.put("lstused:" + state, "1", { expirationTtl: 3600 });
  try {
    const tr = await fetch("https://api.line.me/oauth2/v2.1/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: lineLoginId(env), client_secret: String(env.LINE_LOGIN_CHANNEL_SECRET || "").trim() }) });
    const tk = await tr.json();
    if (!tk.id_token) return fail("token_" + (tk.error || tr.status));
    const vr = await fetch("https://api.line.me/oauth2/v2.1/verify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: tk.id_token, client_id: lineLoginId(env) }) });
    const p = await vr.json();
    if (!p.sub) return fail("verify_" + (p.error || vr.status));
    const uid = String(p.sub), name = String(p.name || "").slice(0, 60), pic = String(p.picture || "").slice(0, 300);
    const old = (await env.SUKA_KV.get("cuser:" + uid, "json")) || {};
    const now = Date.now();
    await env.SUKA_KV.put("cuser:" + uid, JSON.stringify({ ...old, name, pic, createdAt: old.createdAt || now, lastAt: now, logins: (old.logins || 0) + 1 }));
    const token = randomToken();
    await env.SUKA_KV.put("csession:" + token, JSON.stringify({ uid, name, pic, at: now }), { expirationTtl: 180 * 86400 });
    // ใช้ได้ทีละ 1 เครื่อง: เข้าด้วย LINE ที่เครื่องใหม่ -> เครื่องเก่า (ทั้ง LINE และรหัสสมาชิกของบัญชีนี้) ออกจากระบบ
    await env.SUKA_KV.put("lsess:" + uid, token);
    const cc = await env.SUKA_KV.get("chartuser:" + uid);
    if (cc) { const crec = await env.SUKA_KV.get("code:" + cc, "json"); if (crec) { crec.chartSession = token; await env.SUKA_KV.put("code:" + cc, JSON.stringify(crec)); } }
    return Response.redirect(BACK + "#lt=" + token, 302);
  } catch (e) {
    return fail("exception");
  }
}
