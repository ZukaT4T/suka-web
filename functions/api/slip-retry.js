// GET /api/slip-retry -> ตรวจสลิปที่ค้าง slip_pending ซ้ำ (เรียกจากตัวตั้งเวลา GitHub Actions ทุก 5 นาที)
// ไม่มีข้อมูลลับในผลลัพธ์ · แต่ละสลิปตรวจซ้ำได้สูงสุด 14 ครั้ง/75 นาที เรียกถี่แค่ไหนก็ไม่เกินนี้
import { retryPendingSlips } from "./line-webhook.js";
export async function onRequestGet({ env }) {
  const r = await retryPendingSlips(env, { throttle: true });
  return new Response(JSON.stringify({ ok: true, skipped: !!r.skipped, n: (r.checked || []).length }), { headers: { "content-type": "application/json" } });
}
