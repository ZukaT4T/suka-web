// GET /api/line/callback?code&state -> สร้างบัญชี/เซสชันห้องกราฟ แล้วกลับไป /chart/#lt=<token>
import { randomToken } from "../../_lib.js";
import { CALLBACK } from "./login.js";
const BACK = "https://www.zuka-t4tacademy.com/chart/";

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  const code = u.searchParams.get("code"), state = u.searchParams.get("state") || "";
  if (!code || !/^[0-9a-f]{48}$/.test(state) || !(await env.SUKA_KV.get("lst:" + state))) return Response.redirect(BACK + "#lerr", 302);
  await env.SUKA_KV.delete("lst:" + state);
  try {
    const tr = await fetch("https://api.line.me/oauth2/v2.1/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: CALLBACK, client_id: env.LINE_LOGIN_CHANNEL_ID, client_secret: env.LINE_LOGIN_CHANNEL_SECRET }) });
    const tk = await tr.json();
    if (!tk.id_token) return Response.redirect(BACK + "#lerr", 302);
    const vr = await fetch("https://api.line.me/oauth2/v2.1/verify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: tk.id_token, client_id: env.LINE_LOGIN_CHANNEL_ID }) });
    const p = await vr.json();
    if (!p.sub) return Response.redirect(BACK + "#lerr", 302);
    const uid = String(p.sub), name = String(p.name || "").slice(0, 60), pic = String(p.picture || "").slice(0, 300);
    const old = (await env.SUKA_KV.get("cuser:" + uid, "json")) || {};
    const now = Date.now();
    await env.SUKA_KV.put("cuser:" + uid, JSON.stringify({ ...old, name, pic, createdAt: old.createdAt || now, lastAt: now, logins: (old.logins || 0) + 1 }));
    const token = randomToken();
    await env.SUKA_KV.put("csession:" + token, JSON.stringify({ uid, name, pic, at: now }), { expirationTtl: 180 * 86400 });
    if (!old.createdAt && env.SHEET_URL && env.SHEET_SECRET) {
      await fetch(env.SHEET_URL, { method: "POST", headers: { "content-type": "application/json" }, redirect: "follow",
        body: JSON.stringify({ secret: env.SHEET_SECRET, type: "chart_signup", name, at: now }) }).catch(() => {});
    }
    return Response.redirect(BACK + "#lt=" + token, 302);
  } catch (e) {
    return Response.redirect(BACK + "#lerr", 302);
  }
}
