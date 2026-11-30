// ข่าวที่มีผลต่อทองคำประจำวัน (Forex Factory: USD กล่องแดง/ส้ม) -> LINE ส่วนตัวสุขา
// GET /api/news-daily            ส่งวันละ 1 ครั้ง (จันทร์–ศุกร์ หลัง 06:30 เวลาไทย) ซ้ำไม่ได้
// GET /api/news-daily?preview=1  ดูข้อความโดยไม่ส่ง
const FEED = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const TO = "Uad73450d24642ef2a278b435248bdffe"; // LINE ส่วนตัวสุขา
const DAY = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัส", "ศุกร์", "เสาร์"];
const MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const th = (ms) => new Date(ms + 7 * 3600 * 1000); // อ่านค่าแบบ UTC = เวลาไทย
const hhmm = (d) => String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0");

export async function buildMessage(now = Date.now(), feed = null) {
  const t = th(now);
  const start = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), 7) - 7 * 3600 * 1000; // 07:00 วันนี้ (ไทย)
  const end = start + 24 * 3600 * 1000; // ถึง 07:00 พรุ่งนี้
  let all = feed;
  if (!all) {
    const r = await fetch(FEED, { headers: { "user-agent": "Mozilla/5.0 (suka-news)" }, cf: { cacheTtl: 600 } });
    if (!r.ok) throw new Error("feed " + r.status);
    all = await r.json();
  }
  const items = all
    .filter((e) => e.country === "USD" && (e.impact === "High" || e.impact === "Medium"))
    .map((e) => ({ ...e, ms: Date.parse(e.date) }))
    .filter((e) => e.ms >= start && e.ms < end)
    .sort((a, b) => a.ms - b.ms);
  const head = `🥇 ข่าวทองวันนี้ (${DAY[t.getUTCDay()]} ${t.getUTCDate()} ${MON[t.getUTCMonth()]})`;
  if (!items.length) return { text: `${head}\n✅ วันนี้ไม่มีข่าว USD กล่องแดง/ส้ม\nกราฟเดินตามเทคนิคได้ตามปกติ`, count: 0 };
  const lines = items.map((e) => {
    const d = th(e.ms);
    const nextDay = d.getUTCDate() !== t.getUTCDate() ? " (คืนนี้ข้ามวัน)" : "";
    const fp = [e.forecast && `คาด ${e.forecast}`, e.previous && `ก่อนหน้า ${e.previous}`].filter(Boolean).join(" · ");
    return `${e.impact === "High" ? "🔴" : "🟠"} ${hhmm(d)} น.${nextDay} ${e.title}${fp ? `\n     ${fp}` : ""}`;
  });
  return {
    text: `${head}\n\n${lines.join("\n")}\n\n🔴 กล่องแดง · 🟠 กล่องส้ม (เวลาไทย · ที่มา Forex Factory)`,
    count: items.length,
  };
}

// POST (body = JSON ของ ff_calendar_thisweek.json, header x-news-token) ใช้เมื่อ Forex Factory บล็อก IP ของ Cloudflare (429)
const TOKEN_SHA256 = "ac7430028d8a5cbbbd8e2cf11c05df9e2bba1b4ee7aad8ea902fdfe1cb1403ff";
async function sha256(s) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
export async function onRequestPost(ctx) {
  if ((await sha256(ctx.request.headers.get("x-news-token") || "")) !== TOKEN_SHA256) return new Response(JSON.stringify({ ok: false, error: "auth" }), { status: 401 });
  let feed; try { feed = await ctx.request.json(); } catch (_) { feed = null; }
  if (!Array.isArray(feed)) return new Response(JSON.stringify({ ok: false, error: "feed json" }), { status: 400 });
  return run(ctx, feed);
}
export async function onRequestGet(ctx) { return run(ctx, null); }

async function run({ request, env }, feed) {
  const url = new URL(request.url);
  const now = Date.now();
  let msg;
  try { msg = await buildMessage(now, feed); } catch (e) { return new Response(JSON.stringify({ ok: false, error: String(e.message || e) }), { status: 200 }); }
  if (url.searchParams.get("preview") === "1") return new Response(JSON.stringify({ ok: true, ...msg }), { headers: { "content-type": "application/json; charset=utf-8" } });
  const t = th(now);
  const wd = t.getUTCDay();
  if (wd === 0 || wd === 6) return new Response(JSON.stringify({ ok: true, skipped: "weekend" }));
  if (t.getUTCHours() * 60 + t.getUTCMinutes() < 6 * 60 + 30) return new Response(JSON.stringify({ ok: true, skipped: "too early" }));
  const key = "news:sent:" + t.toISOString().slice(0, 10);
  if (await env.SUKA_KV.get(key)) return new Response(JSON.stringify({ ok: true, skipped: "already sent" }));
  await env.SUKA_KV.put(key, "1", { expirationTtl: 3 * 86400 });
  const r = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.LINE_CHANNEL_TOKEN}` },
    body: JSON.stringify({ to: TO, messages: [{ type: "text", text: msg.text }] }),
  });
  if (!r.ok) { await env.SUKA_KV.delete(key); return new Response(JSON.stringify({ ok: false, line: r.status }), { status: 200 }); }
  return new Response(JSON.stringify({ ok: true, sent: true, count: msg.count }));
}
