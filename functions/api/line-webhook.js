// POST /api/line-webhook  — LINE Messaging API webhook
// ลูกค้าส่งรูปสลิป -> ตรวจกับ EasySlip -> ถ้าผ่าน:
//   1,490 บาท  = สร้างรหัส VIP แล้วตอบกลับทันที
//   19,999 / 39,999 / 79,999 = ตอบรับ + แจ้งว่าแอดมินจะนัดเรียน
//   อื่นๆ / ไม่ผ่าน = ตอบว่าแอดมินจะตรวจให้ (ไม่ออกรหัส)
// ต้องตั้งค่า secret: LINE_CHANNEL_SECRET, LINE_CHANNEL_TOKEN, EASYSLIP_KEY  และ KV: SUKA_KV
// (ไม่บังคับ) SHEET_URL + SHEET_SECRET = ส่งผลตรวจสลิปลง Google Sheet "ออเดอร์และตรวจสลิป โค้ชสุขา"
import { randomCode, CHART_PLANS, extendChart, thDate, Y2570_UNTIL } from "../_lib.js";
import { planBot } from "../_planbot.js";

const PACKAGES = {
  // คอร์สแผนวิเคราะห์กราฟ ปี 2570 (ดูแล 1 ปี) — เปิดขาย 8 ธ.ค. 2569 · ทุกราคาได้สิทธิ์เท่ากัน
  1111: { key: "y2570", name: "คอร์สประจำปี 2570 (นักเรียนเก่า รุ่นเศรษฐีทองคำ)" },
  1499: { key: "y2570", name: "คอร์สประจำปี 2570 (นักเรียนเก่า รุ่นอื่นๆ)" },
  3999: { key: "y2570", name: "คอร์สประจำปี 2570 (นักเรียนใหม่)" },
  // 1,490 (คอร์สออนไลน์ 48 บท) ปิดการขายแล้ว 8 ธ.ค. 2569 — ถ้ามีคนโอนยอดนี้ บอทจะให้แอดมินตรวจเอง
  19999: { key: "pv2", name: "Private Coaching 2 เดือน" },
  39999: { key: "pv6", name: "Private Coaching 6 เดือน" },
  3333: { key: "live", name: "คอร์สสด 1 เดือน" }, // คอร์สพิเศษประจำเดือน (ชื่อเดือนคำนวณตอนรับสลิป)
  69: { key: "chart", ...CHART_PLANS[69] },    // สมาชิกห้องกราฟ 1 เดือน
  599: { key: "chart", ...CHART_PLANS[599] },  // สมาชิกห้องกราฟ 1 ปี
  99: { key: "chart", ...CHART_PLANS[99] },    // ราคาเดิม 99 บาท/เดือน (เผื่อคนโอนตามข้อความเก่า)   // สมาชิกห้องกราฟ: บันทึกการเทรด + ปฏิทินเทรด 30 วัน
  // 79,999 (Private 12 เดือน) ปิดการขายแล้ว 27 ต.ค. 2569 — ถ้ามีคนโอนยอดนี้ บอทจะให้แอดมินตรวจเอง
};
// บัญชีรับเงิน: กสิกรไทย (004) ปุญภัช ภูธาราพงษ์ 746-2-43028-5
const RECEIVER = { bankId: "004", nameTh: "ปุญภัช", nameEn: "PUNYAPHAT", acctDigits: "3028" };
const LEARN_URL = "https://www.zuka-t4tacademy.com/learn/";
const CHART_URL = "https://www.zuka-t4tacademy.com/chart/";
const OPENCHAT_URL = "https://line.me/ti/g2/kBuvaK3DkYBc7DV2uh6_EhaHODiCe57RF7mKxQ?utm_source=invitation&utm_medium=link_copy&utm_campaign=default";
// กลุ่ม OpenChat "คอร์สประจำปี 2570 โค้ชสุขา" (อนุมัติก่อนเข้า · ตอบคำถามด้วยรหัสเข้าเรียน)
const Y2570_OPENCHAT_URL = "https://line.me/ti/g2/IfXxvzyazNd-_3WzV1CntOj3b5BUiR3nn4RquA?utm_source=invitation&utm_medium=link_copy&utm_campaign=default";
const Y2570_NAME = "คอร์สแผนวิเคราะห์กราฟ ปี 2570";
const Y2570_BOOK_UNTIL = Date.UTC(2026, 11, 20, 17, 0, 0); // สมัครภายใน 20 ธ.ค. 2569 (เวลาไทย) ได้สมุดบันทึกการเทรด

export async function onRequestPost(context) {
  const { request, env } = context;
  const body = await request.text();
  if (!env.LINE_CHANNEL_SECRET || !(await validSignature(body, request.headers.get("x-line-signature"), env.LINE_CHANNEL_SECRET))) {
    return new Response("bad signature", { status: 401 });
  }
  let payload; try { payload = JSON.parse(body); } catch { return new Response("ok"); }
  const work = (payload.events || []).map((ev) => handleEvent(ev, env).catch((e) => logSlip(env, { at: Date.now(), result: "error", detail: String(e).slice(0, 200) })));
  context.waitUntil(Promise.all(work).then(() => retryPendingSlips(env, { throttle: true })).catch(() => {}));
  return new Response("ok"); // ตอบ LINE ทันที แล้วทำงานต่อเบื้องหลัง
}

// ลูกค้าพิมพ์คำเหล่านี้ = ขอรหัส VIP เดิม (ส่งให้เฉพาะรหัสที่ออกให้บัญชี LINE นี้)
const RESEND_WORDS = ["ขอรหัส", "ขอรหัสvip", "ขอรหัสใหม่", "ลืมรหัส", "รหัสหาย", "ขอรหัสเข้าเรียน"];

// ลูกค้าพิมพ์ "สมัคร" / "สนใจ" หรือกดปุ่ม "รายละเอียดคอร์ส" ในริชเมนู = ส่งการ์ดคอร์สรูปเต็ม (Flex) + ลิงก์เว็บ
const COURSE_WORDS = ["สมัคร", "สนใจ", "ขอรายละเอียด", "ดูคอร์ส", "รายละเอียดคอร์ส", "สมัครเรียน", "ดูคอร์สทั้งหมด"];
const SITE = "https://www.zuka-t4tacademy.com"; // ใช้โดเมนอังกฤษ: LINE ทำเป็นลิงก์กดได้ (โดเมนภาษาไทยในไลน์กดไม่ได้)
const IMG_BASE = "https://www.zuka-t4tacademy.com"; // รูปใน Flex ต้องเป็นโดเมนอังกฤษ
const PAY_SITE = "https://www.zuka-t4tacademy.com"; // ลิงก์จ่ายเงินใช้โดเมนอังกฤษ แชร์ต่อแล้วไม่เพี้ยน
// แตะการ์ด = ส่งข้อความนี้เข้าแชท แล้วบอทตอบลิงก์เว็บของคอร์สนั้น
// คอร์สพิเศษประจำเดือน (คอร์สสด 1 เดือน 3,333) — เปิดทุกเดือนอัตโนมัติ
// 10 วันสุดท้ายของเดือน การ์ด/รูป/ข้อความ จะเปลี่ยนเป็นเดือนถัดไปเอง (วันที่ 1 – วันสุดท้ายของเดือนนั้น)
// รูปแต่ละเดือนอยู่ที่ assets/live/flex-live-YYYY-MM.jpg (ทำไว้ถึง ธ.ค. 2571)
const TH_MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const LIVE_LAST_IMG = "2028-12";
export function liveMonth(now = Date.now()) {
  const t = new Date(now + 7 * 3600 * 1000); // เวลาไทย
  let y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (t.getUTCDate() > last - 10) { m += 1; if (m === 13) { m = 1; y += 1; } } // 10 วันสุดท้าย -> เดือนถัดไป
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const key = `${y}-${String(m).padStart(2, "0")}`;
  const mon = TH_MON[m - 1];
  return { key, imgKey: key <= LIVE_LAST_IMG ? key : LIVE_LAST_IMG, mon, days, beYear: y + 543, range: `1–${days} ${mon}` };
}
const LIVE_TEXT = "สนใจคอร์สสด 1 เดือน (3,333 บาท) ค่ะ";
// กลุ่ม OpenChat ของคอร์สสด (โค้ชสุขา รอบพิเศษ) — ตั้งรหัสเข้ากลุ่มตามวันที่โอน
const LIVE_OPENCHAT_URL = "https://line.me/ti/g2/K5l9lK0Xm-cX0tjDwf1BcSRyeKu0EVIU-Zdh-w?utm_source=invitation&utm_medium=link_copy&utm_campaign=default";
// วันที่โอนในสลิป (เวลาไทย) -> "ววดด" เช่น 2 พ.ย. = "0211", 10 พ.ย. = "1011"
export function groupCode(slipDate, now = Date.now()) {
  let t = Date.parse(slipDate || "");
  if (!Number.isFinite(t)) t = now;
  const b = new Date(t + 7 * 3600 * 1000);
  return String(b.getUTCDate()).padStart(2, "0") + String(b.getUTCMonth() + 1).padStart(2, "0");
}
function liveCard() {
  const lm = liveMonth();
  return { text: LIVE_TEXT, label: "คอร์สสด 1 เดือน", imgUrl: IMG_BASE + "/assets/live/flex-live-" + lm.imgKey + ".jpg",
    reply: `คอร์สสด 1 เดือน กับโค้ชสุขา 3,333 บาท 🎯\n\n• สอนสดทาง Google Meet\n• วันที่เรียน ${lm.range}\n• ดูแลและฝึกไปด้วยกัน 1 เดือน\n• ฝึกวิเคราะห์ วางแผน และทำตามแผน จนการเทรดมีระบบ ไม่ใช่เข้าตามอารมณ์\n\nดูรายละเอียดและสมัครได้ที่นี่ค่ะ 👉\n` + PAY_SITE + "/?buy=live#live\n\nโอนแล้วส่งรูปสลิปในแชตนี้ แอดมินจะส่งลิงก์ Google Meet และรายละเอียดการเรียนให้ค่ะ มีคำถามพิมพ์ถามได้เลยนะคะ 🙏" };
}
const PICK = {
  online: { text: "สนใจคอร์สออนไลน์ 1,490 บาท ค่ะ", img: "flex-online.jpg", label: "คอร์สออนไลน์",
    reply: "คอร์สออนไลน์ GOLD TRADING FOUNDATION 1,490 บาท 🎯\n\nสมัครและดูวิธีชำระเงินได้ที่นี่ค่ะ 👉\n" + PAY_SITE + "/?buy=online#pay\n\nโอนแล้วส่งรูปสลิปในแชตนี้ได้เลย ระบบจะส่งรหัส VIP + ลิงก์ห้องเรียนให้ทันทีค่ะ 🙏" },
  pv2: { text: "สนใจ Private Coaching 2 เดือน (19,999 บาท) ค่ะ", img: "flex-pv2.jpg", label: "Private 2 เดือน",
    reply: "Private Coaching 1:1 · 2 เดือน 19,999 บาท\n\nดูรายละเอียดและสมัครได้ที่นี่ค่ะ 👉\n" + PAY_SITE + "/?buy=pv2#private\n\nโอนแล้วส่งรูปสลิปในแชตนี้ แอดมินจะนัดวันเริ่มเรียนกับโค้ชสุขาให้ค่ะ มีคำถามพิมพ์ถามได้เลยนะคะ 🙏" },
  pv6: { text: "สนใจ Private Coaching 6 เดือน (39,999 บาท) ค่ะ", img: "flex-pv6.jpg", label: "Private 6 เดือน",
    reply: "Private Coaching 1:1 · 6 เดือน 39,999 บาท (BEST VALUE)\n\nดูรายละเอียดและสมัครได้ที่นี่ค่ะ 👉\n" + PAY_SITE + "/?buy=pv6#private\n\nโอนแล้วส่งรูปสลิปในแชตนี้ แอดมินจะนัดวันเริ่มเรียนกับโค้ชสุขาให้ค่ะ มีคำถามพิมพ์ถามได้เลยนะคะ 🙏" },
};
const norm = (x) => String(x || "").replace(/\s+/g, "").toLowerCase();
// ห้องกราฟ: พิมพ์ "ห้องกราฟ" = ส่งรายละเอียดสมาชิก, ข้อความจากปุ่มในหน้าห้องกราฟ = ส่งวิธีโอน
const CHART_WORDS = ["ห้องกราฟ", "สมาชิกห้องกราฟ", "สมัครห้องกราฟ"].map(norm);
const CHART_PICK_WORDS = ["สมัครสมาชิกห้องกราฟ 99 บาท", "สมัครสมาชิกห้องกราฟ 69 บาท", "สมัครสมาชิกห้องกราฟ 599 บาท", "สมัครสมาชิกห้องกราฟ 69 บาท/เดือน", "สมัครสมาชิกห้องกราฟ 599 บาท/ปี"].map(norm);
const CHART_RESEND_WORDS = ["ขอรหัสห้องกราฟ", "รหัสห้องกราฟ", "ลืมรหัสห้องกราฟ"].map(norm);
const CHART_INFO = "สมาชิกห้องกราฟ by สุขาสอนเทรด 📈\n\n" +
  "• ฟรี: กราฟสูงสุด 4 จอ + เครื่องคำนวณล็อต/RR/ฟีโบ (ลงทะเบียนด้วย LINE)\n" +
  "• สมาชิก 69 บาท/เดือน หรือ 599 บาท/ปี: ใช้ได้ทุกฟังก์ชัน บันทึกการเทรด + ปฏิทินเทรด + กราฟสำหรับวางแผนเทรด (ใช้ได้ทุกเครื่อง)\n" +
  "• ลูกค้า IB สายงานสุขา: ใช้บันทึกการเทรด + กราฟสำหรับวางแผนเทรดได้ พิมพ์ \"กราฟวางแผนเทรด\" เพื่อขอสิทธิ์\n\n" +
  "วิธีสมัคร: โอน 69 บาท (1 เดือน) หรือ 599 บาท (1 ปี)\nธ.กสิกรไทย 746-2-43028-5\nชื่อ ปุญภัช ภูธาราพงษ์\nแล้วส่งรูปสลิปในแชตนี้ ระบบจะส่งรหัสสมาชิกให้ทันทีค่ะ\n" +
  "(โอนด้วยบัญชี LINE เดิม = ต่ออายุรหัสเดิม บันทึกการเทรดเดิมอยู่ครบ)\n\nเข้าห้องกราฟ 👉 " + "https://www.zuka-t4tacademy.com/chart/";
const PICK_BY_TEXT = Object.fromEntries(Object.values(PICK).map((p) => [norm(p.text), p]));
const Y2570 = { text: "สนใจคอร์สแผนวิเคราะห์กราฟ ปี 2570 ค่ะ", img: "flex-2570.jpg", label: "คอร์สปี 2570",
  reply: "คอร์สแผนวิเคราะห์กราฟ ปี 2570 🗓️\nดูแลตลอด 1 ปีเต็ม\n\n" +
    "สิ่งที่จะได้รับ\n• คลิปอัดหน้าจอ วางแผนตามตำราของสุขาทุกวัน\n• ไลฟ์สด Nonfarm ทุกเดือน\n• ไลน์กลุ่ม พูดคุยสอบถามได้ตลอด\n• ลิงก์เข้าห้องเรียน เรียนคลิปสอนย้อนหลัง Setup ของสุขาได้ทั้งหมด\n\n" +
    "🎁 พิเศษ: สมัครภายใน 20 ธ.ค. 2569 รับสมุดบันทึกการเทรด จดได้ 3 เดือนเต็มๆ\n\n" +
    "ราคาดูแลทั้งปี นักเรียนใหม่ 3,999 บาท\nนักเรียนเก่า แจ้งรุ่นในแชตนี้ แล้วสอบถามยอดโอนกับแอดมินได้เลยค่ะ\n\n" +
    "วิธีสมัคร\n1. แจ้งในแชตนี้ว่าเป็นนักเรียนใหม่ หรือนักเรียนเก่ารุ่นไหน\n2. โอนตามยอดที่แจ้ง ธ.กสิกรไทย 746-2-43028-5 ชื่อ ปุญภัช ภูธาราพงษ์ แล้วส่งรูปสลิปในแชตนี้\n3. ส่งชื่อ ที่อยู่ เบอร์โทร สำหรับจัดส่งสมุด\n\n" +
    "ระบบตรวจสลิปแล้วส่งรหัสเข้าเรียน + ลิงก์ห้องเรียน + ลิงก์กลุ่มคอร์สปี 2570 ให้ทันทีค่ะ\nรายละเอียด 👉 " + SITE + "\nใช้ห้องเรียนได้ถึง 31 ธ.ค. 2570 เวลา 23:59 น.\n\nการเทรดมีความเสี่ยง คอร์สนี้สอนวางแผน ไม่แจกซิก ไม่การันตีกำไร" };
PICK_BY_TEXT[norm(Y2570.text)] = Y2570;
PICK_BY_TEXT[norm(PICK.online.text)] = Y2570; // คอร์ส 1,490 ปิดขายแล้ว -> แนะนำคอร์สปี 2570 แทน
// การ์ดคอร์สในไลน์: คอร์สปี 2570 + Private (ตั้งแต่ 9 ธ.ค. 2569)
Y2570.url = "https://www.zuka-t4tacademy.com/?from=line";
PICK.pv2.url = "https://www.zuka-t4tacademy.com/?from=line#private";
PICK.pv6.url = "https://www.zuka-t4tacademy.com/?from=line#private";
const cards = () => [Y2570, PICK.pv2, PICK.pv6]; // คอร์สปี 2570 + Private 2/6 เดือน

function courseFlex() {
  return {
    type: "flex",
    altText: "คอร์สแผนวิเคราะห์กราฟ ปี 2570 นักเรียนใหม่ 3,999 · Private 2 เดือน 19,999 · Private 6 เดือน 39,999 บาท",
    contents: {
      type: "carousel",
      contents: cards().map((p) => ({
        type: "bubble",
        size: "giga",
        hero: { type: "image", url: p.imgUrl || IMG_BASE + "/assets/cards/" + p.img, size: "full", aspectRatio: "2:3", aspectMode: "cover",
          action: p.url ? { type: "uri", label: p.label, uri: p.url } : { type: "message", label: p.label, text: p.text } },
        footer: p.url ? { type: "box", layout: "vertical", paddingAll: "10px", contents: [
          { type: "button", style: "primary", color: "#1f6feb", height: "sm", action: { type: "uri", label: "ดูรายละเอียดที่เว็บไซต์", uri: p.url } },
          { type: "button", style: "link", height: "sm", action: { type: "message", label: "สนใจ สอบถามแอดมิน", text: p.text } },
        ] } : undefined,
      })),
    },
  };
}

async function replyMessages(replyToken, env, messages) {
  await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
    body: JSON.stringify({ replyToken, messages }),
  });
}

async function sendCourseCards(ev, env) {
  await replyMessages(ev.replyToken, env, [courseFlex(), { type: "text", text: "👉 กดดูรายละเอียดคอร์สทั้งหมดที่เว็บไซต์ได้เลยค่ะ\n" + SITE + "/?from=line" }]);
}

// ข้อความทักทายเพื่อนใหม่ (ส่งโดยบอท เพื่อใช้การ์ดรูปเต็มได้)
const GREET_PAIN = `ปีหน้า อยากฝึกทำแผนเทรดทุกวันไหมคะ? 📈

สุขาเปิดรับสมัครแล้วค่ะ
คอร์สแผนวิเคราะห์กราฟ ปี 2570 ดูแลตลอด 1 ปีเต็ม

สิ่งที่พี่ๆ จะได้รับ
✅ คลิปอัดหน้าจอ วางแผนตามตำราของสุขาทุกวัน
✅ ไลฟ์สด Nonfarm ทุกเดือน
✅ ไลน์กลุ่ม พูดคุยสอบถามได้ตลอด
✅ ลิงก์เข้าห้องเรียน เรียนคลิปสอนย้อนหลัง Setup ของสุขาได้ทั้งหมด

🎁 พิเศษรอบนี้ รับสมุดบันทึกการเทรด จดได้ 3 เดือนเต็มๆ
เฉพาะผู้ที่สมัครภายในวันที่ 20 ธันวาคม 2569 เท่านั้นนะคะ`;
const GREET_HOW = `ราคาดูแลทั้งปี
• นักเรียนใหม่ 3,999 บาท
• นักเรียนเก่า สอบถามยอดโอนกับแอดมินในแชตนี้ได้เลยค่ะ

วิธีสมัคร
1️⃣ แจ้งในแชตนี้ว่าเป็นนักเรียนใหม่ หรือนักเรียนเก่ารุ่นไหน (นักเรียนเก่าแอดมินจะแจ้งยอดโอนให้)
2️⃣ โอนเงินแล้วส่งสลิปในแชตนี้
ธ.กสิกรไทย 746-2-43028-5
ชื่อ ปุญภัช ภูธาราพงษ์
3️⃣ ส่งชื่อ ที่อยู่ เบอร์โทร ทางไลน์
สุขาจัดส่งสมุดให้สิ้นเดือนธันวาคมค่ะ

ปีหน้า มีแผน มีวินัย ไปด้วยกันนะคะ ❤️
รายละเอียด 👉 ${SITE}

การเทรดมีความเสี่ยง คอร์สนี้สอนวางแผน ไม่แจกซิก ไม่การันตีกำไร`;

async function sendGreeting(ev, env) {
  const name = await displayName(ev.source?.userId || "", env);
  const hello = `สวัสดีค่ะ${name ? " คุณ" + name : ""} 🙏\nขอบคุณที่แอดไลน์ สุขาสอนเทรด นะคะ\nสุขาสอนเทรดทองคำ (XAUUSD) แบบเป็นระบบ ตั้งแต่อ่านกราฟ วางแผน ไปจนถึงคุมความเสี่ยงค่ะ`;
  await replyMessages(ev.replyToken, env, [{ type: "text", text: hello }, { type: "text", text: GREET_PAIN }, courseFlex(), { type: "text", text: GREET_HOW }]);
}

async function handleEvent(ev, env) {
  if (ev.type === "follow" && ev.replyToken && env.GREETING_BY_BOT !== "off") return sendGreeting(ev, env);
  if (ev.type !== "message" || !ev.replyToken) return;
  const userId = ev.source?.userId || "";
  if (ev.message?.type === "text") {
    const t = norm(ev.message.text);
    if (userId && (await bookAddress(ev, env, userId))) return;
    if (await planBot(ev, env, userId, { replyMessages, displayName, pushText, adminUser: ADMIN_LINE_USER })) return;
    // ลูกค้า IB: "ต่อIB 12345678" -> ส่งคำขอให้แอดมินตรวจ
    const ibm = t.match(/^(?:ต่อ|ขอ|ขอสิทธิ์)?ib(?:ฟรี)?[:：#\-]?(\d{5,15})$/);
    if (IB_OPEN && ibm) return ibRequest(ev, env, userId, ibm[1]);
    if (IB_OPEN && IB_WORDS.includes(t)) return reply(ev.replyToken, env, IB_INFO);
    if (CHART_RESEND_WORDS.includes(t)) return resendChartCode(ev, env, userId);
    if (CHART_WORDS.includes(t) || CHART_PICK_WORDS.includes(t)) return reply(ev.replyToken, env, CHART_INFO);
    if (RESEND_WORDS.includes(t)) return resendCode(ev, env, userId);
    if (COURSE_WORDS.includes(t)) return sendCourseCards(ev, env);
    const pick = PICK_BY_TEXT[t];
    if (t === norm(LIVE_TEXT)) return replyMessages(ev.replyToken, env, [{ type: "text", text: liveCard().reply }]);
    if (pick) return replyMessages(ev.replyToken, env, [{ type: "text", text: pick.reply }]);
    return;
  }
  if (ev.message?.type !== "image") return;

  // 1) ดึงรูปจาก LINE
  const img = await fetch(`https://api-data.line.me/v2/bot/message/${ev.message.id}/content`, {
    headers: { authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
  });
  if (!img.ok) return; // ไม่ใช่รูปที่ดึงได้ ปล่อยให้แอดมินดูเอง
  const b64 = toBase64(await img.arrayBuffer());

  return verifySlip(env, { replyToken: ev.replyToken, userId, b64 });
}

// ตรวจสลิปกับ EasySlip แล้วทำตามผล (ออกรหัส/ลงชีท/ตอบลูกค้า)
// retry=true = เรียกจากตัวตรวจซ้ำ (slip_pending) -> ตอบลูกค้าแบบ push แทน reply
export async function verifySlip(env, { replyToken, userId, b64, retry = false, pendKey = "" }) {
  const ev = { replyToken: retry ? "push:" + userId : replyToken };
  // 2) ตรวจกับ EasySlip
  const r = await fetch("https://developer.easyslip.com/api/v1/verify", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.EASYSLIP_KEY}` },
    body: JSON.stringify({ image: b64, checkDuplicate: true }),
  });
  const res = await r.json().catch(() => ({}));
  const name = await displayName(userId, env);

  if (res?.message === "duplicate_slip") {
    await logSlip(env, { at: Date.now(), userId, name, result: "duplicate", transRef: res?.data?.transRef, amount: Math.round(Number(res?.data?.amount?.amount) || 0) || undefined }, res?.data);
    return reply(ev.replyToken, env, "สลิปนี้เคยถูกใช้แล้วค่ะ ถ้าเป็นการโอนใหม่ รบกวนส่งสลิปใบล่าสุดนะคะ แอดมินจะตรวจสอบให้อีกครั้งค่ะ 🙏");
  }
  if (!r.ok || res?.status !== 200 || !res?.data) {
    const why = String(res?.message || r.status);
    // ระบบตรวจสลิปขัดข้อง (หมดอายุ/โควตาหมด/เซิร์ฟเวอร์ล่ม) หรือธนาคารยังไม่ออกสลิป -> แจ้งลูกค้าว่าได้รับแล้ว + เตือนแอดมิน
    // ธนาคารยังไม่ยืนยันรายการ (มักเป็นธนาคารกรุงเทพ ช้าไม่กี่นาที) -> เก็บสลิปไว้ให้ตัวตรวจซ้ำ ทุก 5 นาที ไม่เกิน ~1 ชม.
    if (why === "slip_pending" && retry) return { pending: true };
    if (why === "slip_pending" && userId) {
      const key = "slippend:" + Date.now() + ":" + userId;
      await env.SUKA_KV.put(key, JSON.stringify({ at: Date.now(), userId, name, b64, tries: 0 }), { expirationTtl: 3 * 3600 });
      await logSlip(env, { at: Date.now(), userId, name, result: "pending_retry", detail: why });
      return reply(ev.replyToken, env, "ได้รับสลิปเรียบร้อยค่ะ 🙏\nธนาคารยังยืนยันรายการโอนไม่เสร็จ (ปกติใช้เวลาไม่กี่นาที) ระบบจะตรวจซ้ำให้อัตโนมัติ แล้วส่งรหัส/ลิงก์เข้าเรียนให้ในแชตนี้เลยค่ะ ไม่ต้องส่งสลิปซ้ำนะคะ");
    }
    if (SLIP_SERVICE_DOWN.includes(why) || r.status >= 500 || r.status === 401 || r.status === 403 || why === "slip_pending") {
      await logSlip(env, { at: Date.now(), userId, name, result: "needs_admin", detail: why }, {});
      await alertAdmin(env, `⚠️ บอทตรวจสลิปอัตโนมัติไม่ได้ (${why})\nมีสลิปจาก ${name || "ลูกค้า"} รอแอดมินตรวจในแชต @zuka` +
        (why === "slip_pending" ? "" : "\n\nถ้าขึ้น application_expired / quota_exceeded = ต้องต่ออายุ/เติมโควตา EasySlip"));
      return reply(ev.replyToken, env, "ได้รับสลิปเรียบร้อยค่ะ 🙏\nตอนนี้ระบบตรวจสลิปอัตโนมัติขัดข้องชั่วคราว แอดมินจะตรวจสอบยอดโอนและส่งรหัส/ลิงก์เข้าเรียนให้ในแชตนี้โดยเร็วที่สุดนะคะ");
    }
    // ไม่ใช่สลิป หรืออ่านไม่ได้ -> เงียบไว้ ให้แอดมินดู (ลูกค้าอาจส่งรูปอื่น)
    await logSlip(env, { at: Date.now(), userId, name, result: "not_slip", detail: why });
    return;
  }

  const d = res.data;
  const amount = Math.round(Number(d.amount?.amount ?? d.amount) || 0);
  const transRef = String(d.transRef || "");
  const rc = d.receiver || {};
  // ตรวจผู้รับ: ชื่อต้องเป็น ปุญภัช / PUNYAPHAT หรือเลขบัญชีลงท้าย 3028
  // โอนผ่านพร้อมเพย์ (สแกน QR) สลิปมักไม่โชว์ธนาคาร/เลขบัญชี -> ยอมรับถ้าชื่อผู้รับตรง
  const recvBank = String(rc.bank?.id || "");
  const recvAcctRaw = String(rc.account?.bank?.account || "");
  const nameOk = String(rc.account?.name?.th || "").includes(RECEIVER.nameTh) ||
    String(rc.account?.name?.en || "").toUpperCase().includes(RECEIVER.nameEn);
  const acctOk = recvAcctRaw.replace(/\D/g, "").includes(RECEIVER.acctDigits);
  const promptpay = !recvAcctRaw || !!rc.account?.proxy;
  const recvOk = (recvBank === RECEIVER.bankId && (nameOk || acctOk)) || (nameOk && (promptpay || !recvBank));

  // กันใช้สลิปซ้ำในระบบเราเองด้วย
  if (transRef && (await env.SUKA_KV.get("slip:" + transRef))) {
    await logSlip(env, { at: Date.now(), userId, name, result: "duplicate", amount, transRef }, d);
    return reply(ev.replyToken, env, "สลิปนี้เคยใช้รับรหัสไปแล้วค่ะ ถ้ามีปัญหาเข้าเรียน พิมพ์บอกแอดมินได้เลยนะคะ 🙏");
  }

  if (!recvOk) {
    await logSlip(env, { at: Date.now(), userId, name, result: "wrong_receiver", amount, transRef, detail: rc.account?.name?.th || rc.account?.name?.en || "" }, d);
    return reply(ev.replyToken, env, "ได้รับสลิปแล้วค่ะ แต่ชื่อบัญชีผู้รับไม่ตรงกับบัญชีของสุขาสอนเทรด แอดมินจะตรวจสอบและตอบกลับโดยเร็วนะคะ 🙏");
  }

  const pk = PACKAGES[amount] || null;
  if (!pk) {
    await logSlip(env, { at: Date.now(), userId, name, result: "amount_mismatch", amount, transRef }, d);
    return reply(ev.replyToken, env, `ได้รับยอดโอน ${amount.toLocaleString("en-US")} บาทแล้วค่ะ ยอดนี้ไม่ตรงกับราคาคอร์ส แอดมินจะตรวจสอบและตอบกลับโดยเร็วนะคะ 🙏`);
  }

  if (transRef) await env.SUKA_KV.put("slip:" + transRef, JSON.stringify({ at: Date.now(), userId, amount }));

  if (pk.key === "chart") {
    // ต่ออายุรหัสเดิมของบัญชี LINE นี้ (ถ้ามี) ไม่งั้นออกรหัสใหม่
    let code = userId ? await env.SUKA_KV.get("chartuser:" + userId) : null;
    let rec = code ? await env.SUKA_KV.get("code:" + code, "json") : null;
    const renew = !!(rec && !rec.revoked && rec.kind === "chart");
    if (!renew) {
      do { code = randomCode("CHART"); } while (await env.SUKA_KV.get("code:" + code));
      rec = { createdAt: Date.now(), note: `อัตโนมัติ · LINE: ${name} · ${transRef}`, lineUserId: userId, auto: true };
    } else rec.note = (rec.note || "") + ` · ต่ออายุ ${transRef}`;
    extendChart(rec, pk.tier, pk.days);
    await env.SUKA_KV.put("code:" + code, JSON.stringify(rec));
    if (userId) await env.SUKA_KV.put("chartuser:" + userId, code);
    await logSlip(env, { at: Date.now(), userId, name, result: renew ? "chart_renewed" : "chart_issued", amount, transRef, code, pkg: `${pk.name} ถึง ${thDate(rec.expiresAt)}` }, d);
    return reply(ev.replyToken, env,
      `ได้รับยอด ${amount} บาทเรียบร้อยค่ะ ขอบคุณที่สมัครสมาชิกห้องกราฟนะคะ 🙏\n\n` +
      `แพ็กเกจ: ${pk.name} (บันทึกการเทรด + ปฏิทินเทรด)\n` +
      (renew ? `ต่ออายุรหัสเดิมแล้ว ใช้ได้ถึง ${thDate(rec.expiresAt)} (บันทึกการเทรดเดิมอยู่ครบ)\n\n` : `ใช้ได้ถึง ${thDate(rec.expiresAt)}\n\n`) +
      `รหัสสมาชิก: ${code}\n\n` +
      `เข้าใช้ที่ ${CHART_URL}\nกดปุ่ม "เข้าสู่ระบบสมาชิก" แล้วกรอกชื่อ + รหัส ครั้งเดียวค่ะ\n\n` +
      `* รหัสนี้ใช้ได้ 1 คน ทีละ 1 เครื่อง กรุณาอย่าแชร์นะคะ\n* ลืมรหัส พิมพ์ "ขอรหัสห้องกราฟ"` +
      (renew ? "" : `\n* เคยเป็นสมาชิกด้วยรหัสอื่นมาก่อน? เข้าหน้าบันทึกเทรด แล้วกด "ดึงบันทึกเดิม" ใส่รหัสเก่า ประวัติเดิมจะกลับมาค่ะ`),
      code);
  }

  if (pk.key === "y2570") {
    let paidAt = Date.parse(d.date || ""); if (!Number.isFinite(paidAt)) paidAt = Date.now();
    const r = await issueY2570(env, { userId, name, amount, transRef, paidAt, pkgName: pk.name, slip: d });
    return reply(ev.replyToken, env, r.text, r.code);
  }

  if (pk.key === "online") {
    let code; do { code = randomCode(); } while (await env.SUKA_KV.get("code:" + code));
    await env.SUKA_KV.put("code:" + code, JSON.stringify({ createdAt: Date.now(), note: `อัตโนมัติ · LINE: ${name} · ${transRef}`, course: "beginner48", lineUserId: userId, auto: true }));
    if (userId) {
      const mine = (await env.SUKA_KV.get("user:" + userId, "json")) || [];
      if (!mine.includes(code)) mine.push(code);
      await env.SUKA_KV.put("user:" + userId, JSON.stringify(mine));
    }
    await logSlip(env, { at: Date.now(), userId, name, result: "issued", amount, transRef, code, pkg: pk.name }, d);
    return reply(ev.replyToken, env,
      `ได้รับยอด 1,490 บาทเรียบร้อยค่ะ ขอบคุณที่สมัครเรียนนะคะ 🙏\n\n` +
      `รหัส VIP ของพี่: ${code}\n\n` +
      `เข้าเรียนที่ ${LEARN_URL}\n` +
      `กรอกชื่อ + รหัส VIP ครั้งเดียว ครั้งต่อไปเข้าได้เลยค่ะ\n\n` +
      `* รหัสนี้ใช้ได้ 1 คน กรุณาอย่าแชร์นะคะ\n\n` +
      `คุณได้รับคำเชิญให้เข้าร่วม "คอร์สออนไลน์ โค้ชสุขา🥇" โปรดแตะลิงก์ด้านล่างเพื่อเข้าร่วมโอเพนแชทนี้\n${OPENCHAT_URL}`,
      code);
  }

  if (pk.key === "live") {
    // สลิปผ่าน -> ส่งลิงก์ OpenChat รอบพิเศษ + รหัสเข้ากลุ่ม = วันที่โอนในสลิป (วว/ดด) เช่น 2 พ.ย. = 0211
    const lm = liveMonth();
    const gcode = groupCode(d.date);
    await logSlip(env, { at: Date.now(), userId, name, result: "live_paid", amount, transRef, code: "กลุ่ม " + gcode, pkg: `${pk.name} (${lm.range} ${lm.beYear})` }, d);
    return reply(ev.replyToken, env,
      `ได้รับสลิปยอด 3,333 บาท ตรวจสอบเรียบร้อยแล้วค่ะ ขอบคุณที่สมัครคอร์สสด 1 เดือน (รอบ ${lm.range}) นะคะ 🙏\n\n` +
      `คุณได้รับคำเชิญให้เข้าร่วม "คอร์สสด ธ.ค. โค้ชสุขา🇺🇸" โปรดแตะลิงก์ด้านล่างเพื่อเข้าร่วมโอเพนแชทนี้\n${LIVE_OPENCHAT_URL}\n\n` +
      `🔑 รหัสเข้ากลุ่ม: ${gcode}\n\n` +
      `หลังจากกดเข้ากลุ่มแล้ว รบกวนแจ้ง ชื่อเล่น (จังหวัด) และอีเมลที่ใช้เข้า Google Meet ด้วยนะคะ`,
      gcode);
  }

  // บันทึกว่าบัญชี LINE นี้เป็นนักเรียนไพรเวท (ตั้งแต่ 1 ธ.ค. 2026 ไม่ได้สิทธิ์บันทึกเทรดฟรีแล้ว)
  if (userId) await env.SUKA_KV.put("privuser:" + userId, JSON.stringify({ at: Date.now(), pkg: pk.name, transRef }));
  await logSlip(env, { at: Date.now(), userId, name, result: "private_paid", amount, transRef, pkg: pk.name }, d);
  return reply(ev.replyToken, env,
    `ได้รับยอด ${amount.toLocaleString("en-US")} บาทเรียบร้อยค่ะ 🙏\n` +
    `แพ็กเกจ: ${pk.name}\n\n` +
    `เดี๋ยวแอดมินทักไปนัดวันเริ่มเรียนกับโค้ชสุขาในแชตนี้นะคะ`);
}

async function resendCode(ev, env, userId) {
  if (!userId) return;
  let codes = (await env.SUKA_KV.get("user:" + userId, "json")) || [];
  if (!codes.length) {
    // รหัสที่ออกก่อนมีระบบนี้: ค้นจากรหัสทั้งหมด แล้วจำไว้
    let cursor;
    do {
      const page = await env.SUKA_KV.list({ prefix: "code:", cursor });
      for (const k of page.keys) {
        const rec = await env.SUKA_KV.get(k.name, "json");
        if (rec && rec.lineUserId === userId) codes.push(k.name.slice(5));
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
    if (codes.length) await env.SUKA_KV.put("user:" + userId, JSON.stringify(codes));
  }
  const active = [];
  for (const c of codes) {
    const rec = await env.SUKA_KV.get("code:" + c, "json");
    if (rec && !rec.revoked) active.push({ code: c, usedBy: rec.usedBy || "" });
  }
  const name = await displayName(userId, env);
  await logSlip(env, { at: Date.now(), userId, name, result: active.length ? "code_resent" : "code_not_found", code: active.map((a) => a.code).join(", ") });
  if (!active.length) {
    return reply(ev.replyToken, env,
      "ยังไม่พบรหัส VIP ที่ผูกกับบัญชี LINE นี้ค่ะ\n" +
      "ถ้าเคยโอนค่าเรียนแล้ว รบกวนส่งรูปสลิปเดิมหรือแจ้งชื่อผู้โอนในแชตนี้ แอดมินจะตรวจสอบและส่งรหัสให้นะคะ 🙏");
  }
  const lines = active.map((a) => `รหัส VIP: ${a.code}` + (a.usedBy ? `\nชื่อที่ใช้เข้าเรียน: ${a.usedBy}` : "")).join("\n\n");
  return reply(ev.replyToken, env,
    `ส่งรหัสเดิมให้นะคะ 🙏\n\n${lines}\n\n` +
    `เข้าเรียนที่ ${LEARN_URL}\n` +
    `กรอกชื่อให้ตรงกับที่ใช้ครั้งแรก + รหัส VIP ค่ะ\n\n` +
    `กลุ่ม OpenChat:\n${OPENCHAT_URL}`,
    active.length === 1 ? active[0].code : undefined);
}

async function resendChartCode(ev, env, userId) {
  const code = userId ? await env.SUKA_KV.get("chartuser:" + userId) : null;
  const rec = code ? await env.SUKA_KV.get("code:" + code, "json") : null;
  if (!rec || rec.revoked) return reply(ev.replyToken, env, "ยังไม่พบรหัสสมาชิกห้องกราฟของบัญชี LINE นี้ค่ะ ถ้าโอนแล้ว ส่งรูปสลิปในแชตนี้ได้เลยนะคะ 🙏\n\nนักเรียนคอร์สออนไลน์ ใช้บันทึกการเทรดได้ฟรี เข้าด้วย LINE เดียวกับที่ซื้อคอร์ส หรือรหัส VIP เดิมค่ะ");
  const live = rec.expiresAt > Date.now();
  return reply(ev.replyToken, env,
    `รหัสสมาชิกห้องกราฟ: ${code}\n` + (rec.usedBy ? `ชื่อที่ใช้: ${rec.usedBy}\n` : "") +
    (live ? `ใช้ได้ถึง ${thDate(rec.expiresAt)}` : `หมดอายุแล้วเมื่อ ${thDate(rec.expiresAt)} — โอน 69 บาท (1 เดือน) หรือ 599 บาท (1 ปี) แล้วส่งสลิป เพื่อต่ออายุรหัสเดิมค่ะ บันทึกการเทรดเดิมยังอยู่ครบ`) +
    `\n\nเข้าใช้ที่ ${CHART_URL}`, code);
}

// พักไว้ก่อน (รอขั้นตอนย้ายเข้าพาร์ทเนอร์) — เปลี่ยนเป็น true เมื่อพร้อมเปิดรับคำขอ
const IB_OPEN = false;
const IB_WORDS = ["ต่อib", "ib", "ibฟรี", "ขอสิทธิ์ib", "สิทธิ์ib", "ลูกค้าib"];
const IB_INFO = "ลูกค้าที่ต่อ IB สายงานสุขา ใช้บันทึกการเทรด + ปฏิทินเทรดในห้องกราฟฟรีตลอดค่ะ 🎉\n\nพิมพ์คำว่า ต่อIB ตามด้วยเลขบัญชีเทรด เช่น\nต่อIB 12345678\n\nแอดมินตรวจแล้วจะแจ้งกลับในแชตนี้ จากนั้นเข้าห้องกราฟ zuka-t4tacademy.com/chart ด้วยปุ่มเข้าสู่ระบบ LINE ได้เลยค่ะ";
async function ibRequest(ev, env, userId, acct) {
  if (!userId) return;
  if (await env.SUKA_KV.get("ibuser:" + userId)) return reply(ev.replyToken, env, "บัญชี LINE นี้ได้สิทธิ์ลูกค้า IB แล้วค่ะ ✅\nเข้าห้องกราฟ zuka-t4tacademy.com/chart แล้วกดเข้าสู่ระบบด้วย LINE ใช้บันทึกการเทรดได้เลยค่ะ");
  const owner = await env.SUKA_KV.get("ibacct:" + acct);
  if (owner && owner !== userId) return reply(ev.replyToken, env, "เลขบัญชีเทรดนี้ถูกใช้ขอสิทธิ์กับ LINE อื่นแล้วค่ะ ถ้าเป็นบัญชีของคุณ รบกวนพิมพ์แจ้งแอดมินในแชตนี้ได้เลยนะคะ 🙏");
  const old = await env.SUKA_KV.get("ibreq:" + userId, "json");
  const name = await displayName(userId, env);
  await env.SUKA_KV.put("ibreq:" + userId, JSON.stringify({ uid: userId, name, acct, at: Date.now(), status: "pending", prev: old && old.status === "rejected" ? old.acct : undefined }));
  await pushText(env, ADMIN_LINE_USER, `🔔 คำขอสิทธิ์ลูกค้า IB\nชื่อ LINE: ${name || "-"}\nเลขบัญชีเทรด: ${acct}\n\nเช็คในหน้า Partner ของโบรก แล้วกดอนุมัติในหน้าแอดมิน (หัวข้อ คำขอสิทธิ์ลูกค้า IB)`);
  return reply(ev.replyToken, env, `ได้รับเลขบัญชีเทรด ${acct} แล้วค่ะ 🙏\nแอดมินจะตรวจว่าอยู่ในสายงานสุขา แล้วแจ้งผลในแชตนี้นะคะ`);
}
// ที่อยู่จัดส่งสมุดบันทึกการเทรด (คอร์สปี 2570 สมัครภายใน 20 ธ.ค. 2569)
// หลังสลิปผ่าน บอทรอข้อความที่ดูเหมือนที่อยู่ (ยาวพอ + มีรหัสไปรษณีย์ 5 หลัก หรือเบอร์โทร) แล้วลงแท็บ "ส่งสมุดบันทึก"
function looksLikeAddress(raw) {
  const t = String(raw || "");
  if (t.replace(/\s+/g, "").length < 20) return false;
  const digits = t.replace(/[\s-]/g, "");
  return /\d{5}/.test(digits) && (/0\d{8,9}/.test(digits) || /\b\d{5}\b/.test(t));
}
async function bookAddress(ev, env, userId) {
  const w = await env.SUKA_KV.get("bookwait:" + userId, "json");
  if (!w) return false;
  const raw = String(ev.message?.text || "").trim();
  if (!looksLikeAddress(raw)) return false;
  // เบอร์โทร: หาเลขที่ขึ้นต้น 0 ยาว 9-10 หลักในแต่ละบรรทัด/ช่วง (ไม่เอาไปปนกับรหัสไปรษณีย์)
  const pm = raw.split(/[\n,]|\s{2,}|โทร|tel/i).map((x) => x.replace(/[\s-]/g, "")).map((x) => x.match(/(?:^|\D)(0\d{8,9})(?!\d)/)).filter(Boolean).map((m) => [m[1]])[0];
  await bookSheet(env, { stage: "addr", code: w.code, name: w.name, kind: w.kind, amount: w.amount, paidAt: w.paidAt, userId, address: raw.slice(0, 500), phone: pm ? pm[0] : "" }).catch(() => {});
  await env.SUKA_KV.delete("bookwait:" + userId);
  await reply(ev.replyToken, env, "ได้รับชื่อ ที่อยู่ และเบอร์โทรเรียบร้อยแล้วค่ะ 🙏\nสุขาจะจัดส่งสมุดบันทึกการเทรดให้สิ้นเดือนธันวาคมนะคะ\n(ถ้าต้องแก้ที่อยู่ พิมพ์แจ้งแอดมินในแชตนี้ได้เลยค่ะ)");
  return true;
}
async function bookSheet(env, b) {
  if (!env.SHEET_URL || !env.SHEET_SECRET) return;
  await fetch(env.SHEET_URL, { method: "POST", headers: { "content-type": "application/json" }, redirect: "follow",
    body: JSON.stringify({ secret: env.SHEET_SECRET, type: "book", ...b }) });
}

async function pushText(env, to, text) {
  try {
    await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
      body: JSON.stringify({ to, messages: [{ type: "text", text }] }),
    });
  } catch (_) {}
}

async function reply(replyToken, env, text, code) {
  const messages = [{ type: "text", text }];
  if (code) messages.push({ type: "text", text: code }); // แยกรหัสไว้ให้กดค้างคัดลอกง่าย
  if (String(replyToken || "").startsWith("push:")) { // ตอบแบบ push (ตรวจซ้ำภายหลัง ไม่มี replyToken แล้ว)
    await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
      body: JSON.stringify({ to: replyToken.slice(5), messages }),
    });
    return;
  }
  await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
    body: JSON.stringify({ replyToken, messages }),
  });
}

async function displayName(userId, env) {
  if (!userId) return "";
  try {
    const r = await fetch(`https://api.line.me/v2/bot/profile/${userId}`, { headers: { authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` } });
    if (!r.ok) return "";
    return (await r.json()).displayName || "";
  } catch { return ""; }
}

// เก็บประวัติ 200 รายการล่าสุด ให้หน้าแอดมินดู + ส่งลง Google Sheet (ถ้าตั้ง SHEET_URL ไว้)
// ข้อความ error จาก EasySlip ที่แปลว่าระบบตรวจสลิปใช้งานไม่ได้ (ไม่ใช่ความผิดของลูกค้า)
const SLIP_SERVICE_DOWN = ["application_expired", "application_deactivated", "quota_exceeded", "unauthorized", "access_denied", "account_not_verified", "server_error", "api_server_error"];
// LINE ของสุขา (ผู้ดูแล) สำหรับแจ้งเตือน — ส่งไม่เกิน 1 ครั้ง/30 นาที
const ADMIN_LINE_USER = "Uad73450d24642ef2a278b435248bdffe";
async function alertAdmin(env, text) {
  try {
    if (await env.SUKA_KV.get("alert:slipdown")) return;
    await env.SUKA_KV.put("alert:slipdown", "1", { expirationTtl: 1800 });
    await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
      body: JSON.stringify({ to: ADMIN_LINE_USER, messages: [{ type: "text", text }] }),
    });
  } catch (_) {}
}

// คอร์สปี 2570: ออกรหัส + ลงชีท + รอที่อยู่ส่งสมุด -> คืนข้อความที่จะส่งให้ลูกค้า
// ใช้ทั้งตอนบอทตรวจสลิปผ่าน และตอนแอดมินยืนยันยอดเอง (/api/admin/y2570)
export async function issueY2570(env, { userId, name, amount, transRef = "", paidAt = Date.now(), pkgName, slip, manual }) {
  pkgName = pkgName || (PACKAGES[amount] && PACKAGES[amount].name) || Y2570_NAME;
  let code; do { code = randomCode(); } while (await env.SUKA_KV.get("code:" + code));
  await env.SUKA_KV.put("code:" + code, JSON.stringify({ createdAt: Date.now(), note: `${manual ? "แอดมินยืนยันยอดเอง" : "อัตโนมัติ"} · คอร์สปี 2570 · ${amount} · LINE: ${name} · ${transRef}`, course: "beginner48", plan: "y2570", learnUntil: Y2570_UNTIL, lineUserId: userId, auto: !manual }));
  if (userId) {
    const mine = (await env.SUKA_KV.get("user:" + userId, "json")) || [];
    if (!mine.includes(code)) mine.push(code);
    await env.SUKA_KV.put("user:" + userId, JSON.stringify(mine));
  }
  const book = paidAt < Y2570_BOOK_UNTIL;
  await logSlip(env, { at: Date.now(), userId, name, result: "issued", amount, transRef, code, pkg: pkgName + (book ? " · ได้สมุด" : "") + (manual ? " · แอดมินยืนยันยอด" : "") }, slip || { amount: { amount }, date: new Date(paidAt).toISOString() });
  if (book) {
    const kind = amount === 3999 ? "นักเรียนใหม่" : amount === 1499 ? "นักเรียนเก่า รุ่นอื่นๆ" : "นักเรียนเก่า รุ่นเศรษฐีทองคำ";
    await bookSheet(env, { stage: "paid", code, name, kind, amount, paidAt, userId }).catch(() => {});
    if (userId) await env.SUKA_KV.put("bookwait:" + userId, JSON.stringify({ code, name, kind, amount, paidAt }), { expirationTtl: 30 * 86400 });
  }
  const text =
    `ได้รับยอด ${amount.toLocaleString("en-US")} บาทเรียบร้อยค่ะ ขอบคุณที่สมัคร${Y2570_NAME}นะคะ 🙏\n\n` +
    `รหัสเข้าเรียน: ${code}\n\n` +
    `เข้าห้องเรียนที่ ${LEARN_URL}\n` +
    `กรอกชื่อ + รหัสเข้าเรียน ครั้งเดียว ครั้งต่อไปเข้าได้เลยค่ะ\n` +
    `ใช้ได้ถึง 31 ธ.ค. 2570 เวลา 23:59 น.\n\n` +
    `คุณได้รับคำเชิญให้เข้าร่วม "คอร์สประจำปี 2570 โค้ชสุขา🇺🇸" โปรดแตะลิงก์ด้านล่างเพื่อเข้าร่วมโอเพนแชทนี้\n${Y2570_OPENCHAT_URL}\n` +
    `ตอนกดขอเข้ากลุ่ม ใส่รหัสเข้าเรียน ${code} เป็นคำตอบนะคะ แอดมินจะอนุมัติให้ค่ะ\n\n` +
    (book ? `🎁 รับสมุดบันทึกการเทรด: รบกวนส่ง ชื่อ ที่อยู่ เบอร์โทร ในแชตนี้ สุขาจัดส่งให้สิ้นเดือนธันวาคมค่ะ\n\n` : "") +
    `* รหัสนี้ใช้ได้ 1 คน กรุณาอย่าแชร์นะคะ\n* ลืมรหัส พิมพ์ "ขอรหัส"`;
  return { code, text, book };
}
export { pushText, displayName };

async function logSlip(env, entry, slip) {
  const list = (await env.SUKA_KV.get("sliplog", "json")) || [];
  list.unshift(entry);
  await env.SUKA_KV.put("sliplog", JSON.stringify(list.slice(0, 200)));
  if (slip !== undefined) await toSheet(env, entry, slip || {}).catch(() => {});
}

// ชื่อคอร์สต้องตรงกับแท็บ "ราคาคอร์ส" ในชีต
const SHEET_COURSE = { 1111: "คอร์สปี 2570 (รุ่นเศรษฐีทองคำ)", 1499: "คอร์สปี 2570 (นักเรียนเก่า)", 3999: "คอร์สปี 2570 (นักเรียนใหม่)", 69: "สมาชิกห้องกราฟ (1 เดือน)", 599: "สมาชิกห้องกราฟ (1 ปี)", 99: "สมาชิกห้องกราฟ (30 วัน)", 1490: "คอร์สออนไลน์", 19999: "คอร์สไพรเวท 2 เดือน", 39999: "คอร์สไพรเวท 6 เดือน", 3333: "คอร์สสด 1 เดือน" };
const SHEET_RESULT = {
  issued: "ผ่าน · ออกรหัส VIP อัตโนมัติ",
  chart_issued: "ผ่าน · ออกรหัสสมาชิกห้องกราฟอัตโนมัติ",
  chart_renewed: "ผ่าน · ต่ออายุสมาชิกห้องกราฟ 30 วัน",
  private_paid: "ผ่าน · ไพรเวท รอนัดเรียน",
  live_paid: "ผ่าน · คอร์สสด ส่งลิงก์กลุ่มรอบพิเศษแล้ว",
  needs_admin: "รอแอดมินตรวจ (ระบบตรวจสลิปขัดข้อง)",
  duplicate: "สลิปซ้ำ",
  wrong_receiver: "ผู้รับไม่ตรง",
  amount_mismatch: "ยอดไม่ตรงราคาคอร์ส",
};

async function toSheet(env, e, d) {
  if (!env.SHEET_URL || !env.SHEET_SECRET) return;
  const rc = d.receiver || {};
  await fetch(env.SHEET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "follow",
    body: JSON.stringify({
      secret: env.SHEET_SECRET,
      at: e.at,
      name: e.name || "",
      course: SHEET_COURSE[e.amount] || "",
      amount: e.amount || "",
      paidAt: d.date || "",
      transRef: e.transRef || "",
      recvName: rc.account?.name?.th || rc.account?.name?.en || "",
      recvAcct: rc.account?.bank?.account || (rc.account?.proxy?.account ? "พร้อมเพย์ " + rc.account.proxy.account : (rc.account?.name ? "พร้อมเพย์" : "")),
      result: SHEET_RESULT[e.result] || e.result,
      code: e.code || "",
      note: e.result === "issued" ? "บอทส่งรหัส VIP + ลิงก์ห้องเรียน + OpenChat ให้แล้ว"
        : e.result === "needs_admin" ? `ระบบตรวจสลิปขัดข้อง (${e.detail}) · ดูรูปสลิปในแชต LINE แล้วตรวจยอดในแอปธนาคาร`
        : e.result === "live_paid" ? `รอบ ${liveMonth(e.at || Date.now()).range} ${liveMonth(e.at || Date.now()).beYear} · บอทส่งลิงก์ OpenChat รอบพิเศษ + ${e.code} ให้แล้ว · รอลูกค้าแจ้งชื่อเล่น (จังหวัด) + อีเมล Google Meet` : "",
    }),
  });
}

async function validSignature(body, sig, secret) {
  if (!sig) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  if (expected.length !== sig.length) return false;
  let r = 0; for (let i = 0; i < expected.length; i++) r |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return r === 0;
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf); let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}


// ตรวจสลิปที่ค้าง slip_pending ซ้ำ: เรียกจาก /api/slip-retry (ตั้งเวลาทุก 5 นาที) และหลังมี event เข้ามา (ไม่เกินทุก 4 นาที)
export async function retryPendingSlips(env, { throttle = false } = {}) {
  if (throttle) {
    const last = Number(await env.SUKA_KV.get("slipretry:last")) || 0;
    if (Date.now() - last < 4 * 60 * 1000) return { skipped: true };
  }
  await env.SUKA_KV.put("slipretry:last", String(Date.now()), { expirationTtl: 3600 });
  const list = await env.SUKA_KV.list({ prefix: "slippend:", limit: 20 });
  const out = [];
  for (const k of list.keys) {
    const p = await env.SUKA_KV.get(k.name, "json");
    if (!p) continue;
    const age = Date.now() - (p.at || 0);
    if (age < 3 * 60 * 1000) { out.push({ key: k.name, wait: true }); continue; } // รอให้ธนาคารยืนยันก่อนสัก 3 นาที
    if (age > 75 * 60 * 1000 || (p.tries || 0) >= 14) {
      // ครบเวลาแล้วยังไม่ผ่าน -> ให้แอดมินตรวจเอง (มีปุ่มยืนยันยอดในหน้าแอดมิน)
      await env.SUKA_KV.delete(k.name);
      await logSlip(env, { at: Date.now(), userId: p.userId, name: p.name, result: "needs_admin", detail: "slip_pending (ตรวจซ้ำ 1 ชม. ยังไม่ผ่าน)" }, {});
      await alertAdmin(env, `⚠️ สลิปจาก ${p.name || "ลูกค้า"} ธนาคารยังไม่ยืนยันหลังตรวจซ้ำ 1 ชม.\nเช็กยอดในแอปธนาคาร แล้วกดปุ่มยืนยันยอดในหน้าแอดมินได้เลย`);
      await pushText(env, p.userId, "ขออภัยที่ล่าช้าค่ะ 🙏 ระบบยังตรวจสลิปจากธนาคารไม่ได้ แอดมินจะตรวจสอบยอดโอนและส่งรหัส/ลิงก์เข้าเรียนให้ในแชตนี้โดยเร็วนะคะ");
      out.push({ key: k.name, gaveUp: true });
      continue;
    }
    p.tries = (p.tries || 0) + 1;
    await env.SUKA_KV.put(k.name, JSON.stringify(p), { expirationTtl: 3 * 3600 });
    const r = await verifySlip(env, { userId: p.userId, b64: p.b64, retry: true }).catch((e) => ({ error: String(e) }));
    if (r && r.pending) { out.push({ key: k.name, tries: p.tries, pending: true }); continue; }
    await env.SUKA_KV.delete(k.name);
    out.push({ key: k.name, done: true });
  }
  return { ok: true, checked: out };
}
