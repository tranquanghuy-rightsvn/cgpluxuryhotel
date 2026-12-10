/* AsiaPay PayDollar PayGate — "Client Post Through Browser" (https://developer.asiapay.com/integration-guide).
   Luồng:
     - Trình duyệt khách POST form (merchantId, orderRef, amount, currCode, ..., secureHash) sang payForm.jsp
     - PayDollar gửi Datafeed (POST form, server-to-server) tới URL khai báo trong Merchant Admin
       > Profile > Payment Options. Trang datafeed phải in ra "OK".
     - successUrl / failUrl / cancelUrl chỉ để HIỂN THỊ (tài liệu: "DO NOT use this URL to update your system").
     Datafeed là nguồn trạng thái DUY NHẤT. Không dùng Merchant API (orderApi.jsp, Query): AsiaPay chặn mọi request
     từ Cloudflare Workers (403, error code 1106 — đã thử cả test.paydollar.com và www.paydollar.com, 10/12/2026).
   Secure hash (mục "Manual Secure Hashing"):
     - gửi đi:  SHA1( merchantId|orderRef|currCode|amount|payType|secret )
     - datafeed: SHA1( src|prc|successcode|Ref|PayRef|Cur|Amt|payerAuth|secret )
     SHA-1 là mặc định; tài khoản đặt SHA-256 thì đổi biến ASIAPAY_HASH_ALGO. Kết quả hex chữ thường
     (ví dụ trong tài liệu: 56100908|1280204670187|344|10|N|gMAVIEGVpqHvxoNEqbrZRuBDFT1B0icW
      -> 13068c0ef09139ea711d36bde16785a2d30b9a30). */

const enc = new TextEncoder();

const base = (env) => (env.ASIAPAY_BASE_URL || "https://test.paydollar.com/b2cDemo").replace(/\/$/, "");
export const CURRENCY = { VND: "704", USD: "840" };
/* Ngôn ngữ trang thanh toán (tham số lang). PayDollar không có tiếng Hàn -> tiếng Anh. */
const LANG = { vi: "V", en: "E", ko: "E", zh: "X", ru: "R", de: "G" };

async function digest(env, s) {
  const algo = String(env.ASIAPAY_HASH_ALGO || "SHA-1").toUpperCase() === "SHA-256" ? "SHA-256" : "SHA-1";
  const buf = new Uint8Array(await crypto.subtle.digest(algo, enc.encode(s)));
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function requestHash(env, f) {
  return digest(env, [f.merchantId, f.orderRef, f.currCode, f.amount, f.payType, env.ASIAPAY_SECURE_HASH_SECRET].join("|"));
}

/* Datafeed: secureHash có thể chứa nhiều giá trị cách nhau dấu phẩy (giai đoạn đổi secret) -> khớp 1 cái là được. */
export async function verifyDatafeed(env, p) {
  const want = await digest(env, [p.src, p.prc, p.successcode, p.Ref, p.PayRef, p.Cur, p.Amt, p.payerAuth, env.ASIAPAY_SECURE_HASH_SECRET].map((v) => v ?? "").join("|"));
  return String(p.secureHash || "").split(",").some((h) => sameText(h.trim().toLowerCase(), want));
}

/* Các trường form POST sang trang thanh toán PayDollar */
export async function payForm(env, { ref, amount, lang, back }) {
  const f = {
    merchantId: env.ASIAPAY_MERCHANT_ID,
    orderRef: ref, // ≤ 35 ký tự
    currCode: CURRENCY[env.ASIAPAY_CURRENCY || "VND"],
    amount: String(amount), // VND: số nguyên, không phần thập phân
    payType: "N", // Normal Payment (Sale)
    payMethod: env.ASIAPAY_PAY_METHOD || "CC",
    lang: LANG[lang] || "E",
    mpsMode: "NIL",
    successUrl: back("ok"),
    failUrl: back("fail"),
    cancelUrl: back("cancel"),
    redirect: "3", // tự quay về site sau 3 giây ở trang kết quả PayDollar
  };
  f.secureHash = await requestHash(env, f);
  return { action: base(env) + "/eng/payment/payForm.jsp", fields: f };
}
