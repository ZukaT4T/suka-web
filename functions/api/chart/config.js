// GET /api/chart/config -> { ok, lineLogin }  (ล็อกอินด้วย LINE เปิดเมื่อตั้งค่า LINE_LOGIN_CHANNEL_ID + LINE_LOGIN_CHANNEL_SECRET แล้ว)
import { json } from "../../_lib.js";
export const onRequestGet = ({ env }) => json({ ok: true, lineLogin: !!(env.LINE_LOGIN_CHANNEL_ID && env.LINE_LOGIN_CHANNEL_SECRET) });
