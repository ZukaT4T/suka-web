// GET /api/book/01 … /api/book/68   (Authorization: Bearer <session token>)
// หน้าตำราสุขาสอนเทรด เฉพาะนักเรียนที่ล็อกอินห้องเรียนอยู่ · ไฟล์จริงอยู่ที่ /_book/ ซึ่งเปิดตรงจากเบราว์เซอร์ไม่ได้ (ดู _middleware.js)
import { getSession } from "../../_lib.js";

const BOOK_PAGES = 68;

export async function onRequestGet({ request, env, params }) {
  const n = String(params.n || "");
  if (!/^\d{2}$/.test(n) || +n < 1 || +n > BOOK_PAGES) return new Response("not found", { status: 404 });
  if (!env.SUKA_KV || !(await getSession(request, env))) {
    return new Response("กรุณาเข้าสู่ระบบห้องเรียนก่อน", { status: 401, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  const res = await env.ASSETS.fetch(new URL("/_book/" + n + ".jpg", request.url));
  if (!res.ok) return new Response("not found", { status: 404 });
  return new Response(res.body, { headers: {
    "content-type": "image/jpeg",
    "content-disposition": "inline",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  } });
}
