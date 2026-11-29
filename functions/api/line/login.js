// GET /api/line/login -> พาไปหน้าเข้าสู่ระบบ LINE (LINE Login channel)
// Channel ID อยู่ใน _lib.js (lineLoginId) · ต้องตั้ง secret LINE_LOGIN_CHANNEL_SECRET ใน Cloudflare Pages > Settings > Variables
// Callback URL ใน LINE Developers: https://www.zuka-t4tacademy.com/api/line/callback
import { randomToken, lineLoginId } from "../../_lib.js";
export const CALLBACK = "https://www.zuka-t4tacademy.com/api/line/callback";

export async function onRequestGet({ env }) {
  if (!env.LINE_LOGIN_CHANNEL_SECRET) return Response.redirect("https://www.zuka-t4tacademy.com/chart/#lerr", 302);
  const state = randomToken();
  await env.SUKA_KV.put("lst:" + state, "1", { expirationTtl: 600 });
  const q = new URLSearchParams({ response_type: "code", client_id: lineLoginId(env), redirect_uri: CALLBACK, state,
    scope: "profile openid", bot_prompt: "aggressive" }); // bot_prompt = ชวนเพิ่มเพื่อน LINE @zuka ตอนเข้าสู่ระบบ
  return Response.redirect("https://access.line.me/oauth2/v2.1/authorize?" + q, 302);
}
