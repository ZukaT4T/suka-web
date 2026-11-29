// GET /api/chart/config -> { ok, lineLogin }  (ล็อกอินด้วย LINE เปิดเมื่อตั้ง secret LINE_LOGIN_CHANNEL_SECRET แล้ว)
import { json, lineLoginId } from "../../_lib.js";
export const onRequestGet = ({ env }) => json({ ok: true, lineLogin: !!(lineLoginId(env) && env.LINE_LOGIN_CHANNEL_SECRET) });
