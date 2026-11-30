// บอท LINE: ลูกค้าขอเข้าใช้ "กราฟสำหรับวางแผนเทรด" (เฉพาะลูกค้า IB สายงานสุขา)
// 1) ทักคำว่า กราฟวางแผนเทรด -> ให้เลือกโบรก (ปุ่ม HFM / Exness)
// 2) เลือกโบรก -> ส่งขั้นตอน สมัครใหม่ / ย้ายเข้าพาร์ทเนอร์ แล้วรอเลขบัญชี + อีเมล
// 3) ลูกค้าส่ง "เลขบัญชีเทรด + อีเมล" -> เก็บคำขอ planreq:<uid> แจ้งแอดมิน -> แอดมินอนุมัติในหน้าแอดมิน ระบบส่งรหัสให้ลูกค้าเอง
const DRAW_URL = "https://www.zuka-t4tacademy.com/chart/draw/";
const nrm = (x) => String(x || "").replace(/\s+/g, "").toLowerCase();
export const PLAN_WORDS = ["กราฟวางแผนเทรด", "กราฟวางแผน", "กราฟสำหรับวางแผนเทรด", "เครื่องมือกราฟวางแผนเทรด", "ต้องการเข้าใช้กราฟวางแผนเทรด", "ต้องการเข้าใช้เครื่องมือกราฟวางแผนเทรด", "ขอรหัสกราฟวางแผนเทรด", "ขอรหัสเข้ากราฟวางแผนเทรด"].map(nrm);
const PICK = { [nrm("กราฟวางแผน HFM")]: "hfm", [nrm("กราฟวางแผน Exness")]: "exn" };
const BNAME = { hfm: "HFM", exn: "Exness" };

const STEPS = {
  hfm:
    "📌 ขั้นตอน HFM (รหัส IB สุขา: 30478829)\n\n" +
    "🆕 ยังไม่เคยมีบัญชี HFM\n" +
    "1) สมัครผ่านลิงก์สุขา\nhttps://register.hfm.com/sv/en/new-live-account/?refid=30478829\n(ถ้าหน้าสมัครมีช่อง IB / Referral ใส่ 30478829)\n" +
    "2) ยืนยันอีเมล และยืนยันตัวตนใน myHFM\n3) เปิดบัญชีเทรด แล้วฝากเงิน\n\n" +
    "🔁 มีบัญชี HFM อยู่แล้ว ต้องการย้ายเข้าพาร์ทเนอร์สุขา\n" +
    "• บัญชีเดิมยังไม่อยู่กับ IB ใคร: ทัก Live Chat ใน myHFM ขอผูกบัญชีกับ IB 30478829\n" +
    "• บัญชีเดิมอยู่กับ IB อื่นแล้ว: ขอฝ่ายบริการลูกค้าเปิดบัญชีเทรดใหม่ภายใต้ IB 30478829 แล้วโอนเงินไปบัญชีใหม่",
  exn:
    "📌 ขั้นตอน Exness (รหัสพาร์ทเนอร์สุขา: d4nl4ml05k)\n\n" +
    "🆕 ยังไม่เคยมีบัญชี Exness\n" +
    "1) สมัครผ่านลิงก์สุขา\nhttps://one.toexness.com/a/d4nl4ml05k\n(ถ้ามีช่อง Partner code ใส่ d4nl4ml05k)\n" +
    "2) ยืนยันอีเมล เบอร์โทร และยืนยันตัวตนใน Personal Area\n3) เปิดบัญชีเทรด แล้วฝากเงิน\n\n" +
    "🔁 มีบัญชี Exness อยู่แล้ว ต้องการย้ายเข้าพาร์ทเนอร์สุขา\n" +
    "• ทางที่ 1 (เร็วที่สุด): สมัคร Exness ใหม่ผ่านลิงก์สุขา ด้วยอีเมลใหม่ที่ไม่เคยใช้กับ Exness\n" +
    "• ทางที่ 2: ทัก Live Chat ใน Personal Area ขอเปลี่ยนพาร์ทเนอร์เป็น d4nl4ml05k เมื่ออนุมัติแล้วให้เปิดบัญชีเทรดใหม่ แล้วโอนเงินไปบัญชีใหม่",
};
const SEND_HOW = (b) =>
  `\n\n✅ ทำครบแล้ว ส่งข้อความในแชตนี้ 1 ข้อความ:\nเลขบัญชีเทรดที่เปิดใหม่ + อีเมลที่ใช้สมัคร ${BNAME[b]}\nตัวอย่าง: 12345678 name@gmail.com\n\nแอดมินตรวจว่าเข้าพาร์ทเนอร์สุขาเรียบร้อย แล้วจะส่งรหัสเข้ากราฟวางแผนเทรดให้ในแชตนี้ค่ะ 🙏`;

const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/;

// คืน true ถ้าข้อความนี้เป็นของขั้นตอนกราฟวางแผนเทรด (จัดการแล้ว)
export async function planBot(ev, env, userId, ctx) {
  const raw = String(ev.message.text || "");
  const t = nrm(raw);
  const { replyMessages, displayName, pushText, adminUser } = ctx;
  if (PLAN_WORDS.includes(t) || t.startsWith(nrm("ขอรหัสเข้ากราฟวางแผนเทรด"))) {
    await replyMessages(ev.replyToken, env, [{
      type: "text",
      text: "กราฟสำหรับวางแผนเทรด 📈 ใช้ได้เฉพาะลูกค้าที่ต่อ IB สายงานสุขาค่ะ\n\nเลือกโบรกที่ต้องการเปิดบัญชี / ย้ายเข้าพาร์ทเนอร์\n1. HFM\n2. Exness",
      quickReply: { items: [
        { type: "action", action: { type: "message", label: "1. HFM", text: "กราฟวางแผน HFM" } },
        { type: "action", action: { type: "message", label: "2. Exness", text: "กราฟวางแผน Exness" } },
      ] },
    }]);
    return true;
  }
  if (PICK[t]) {
    const b = PICK[t];
    if (userId) await env.SUKA_KV.put("planstep:" + userId, b, { expirationTtl: 30 * 86400 });
    await replyMessages(ev.replyToken, env, [{ type: "text", text: STEPS[b] + SEND_HOW(b) }]);
    return true;
  }
  if (!userId) return false;
  const step = await env.SUKA_KV.get("planstep:" + userId);
  if (!step) return false;
  const em = raw.match(EMAIL_RE), ac = raw.replace(EMAIL_RE, " ").match(/\b[1-9]\d{4,13}\b/); // ไม่รับเลขขึ้นต้น 0 (เบอร์โทร)
  if (!em && !ac) return false; // ข้อความอื่น ปล่อยให้แอดมินตอบ
  if (!em || !ac) {
    await replyMessages(ev.replyToken, env, [{ type: "text", text: `ขาด${!ac ? "เลขบัญชีเทรด" : "อีเมลที่ใช้สมัคร"}ค่ะ รบกวนส่งทั้ง 2 อย่างในข้อความเดียว\nตัวอย่าง: 12345678 name@gmail.com` }]);
    return true;
  }
  const name = await displayName(userId, env);
  const req = { uid: userId, name, broker: step, acct: ac[0], email: em[0].toLowerCase(), at: Date.now(), status: "pending" };
  await env.SUKA_KV.put("planreq:" + userId, JSON.stringify(req));
  await pushText(env, adminUser, `🔔 ขอเข้ากราฟวางแผนเทรด\nชื่อ LINE: ${name || "-"}\nโบรก: ${BNAME[step]}\nเลขบัญชีเทรด: ${req.acct}\nอีเมล: ${req.email}\n\nตรวจในหน้า Partner แล้วกดอนุมัติในหน้าแอดมิน (หัวข้อ สิทธิ์กราฟสำหรับวางแผนเทรด) ระบบจะส่งรหัสให้ลูกค้าเอง`);
  await replyMessages(ev.replyToken, env, [{ type: "text", text: `ได้รับข้อมูลแล้วค่ะ 🙏\nโบรก: ${BNAME[step]}\nเลขบัญชีเทรด: ${req.acct}\nอีเมล: ${req.email}\n\nแอดมินจะตรวจว่าย้ายเข้าพาร์ทเนอร์สุขาเรียบร้อย แล้วส่งรหัสเข้ากราฟวางแผนเทรดให้ในแชตนี้นะคะ\n(ส่งข้อมูลผิด ส่งใหม่ได้เลย ระบบใช้ข้อความล่าสุด)` }]);
  return true;
}
export { DRAW_URL };
