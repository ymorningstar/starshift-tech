/**
 * Vercel Serverless Endpoint: POST /api/subscribe
 * Supports:
 *  - RESEND_API_KEY (+ optional RESEND_AUDIENCE_ID)
 *  - BUTTONDOWN_API_KEY
 *  - WEB3FORMS_ACCESS_KEY
 *  - NOTIFY_WEBHOOK_URL (Discord/Slack/Telegram bridge)
 * Falls back gracefully to the contact page (email is handed over via
 * sessionStorage in the browser — never placed in a URL query string).
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ ok: false, error: "Invalid JSON body" });
    }
  }

  const email = String(body?.email || "").trim().slice(0, 254);
  const lang = body?.lang === "ar" ? "ar" : "en";
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ ok: false, error: "Invalid email address" });
  }

  const resendKey = process.env.RESEND_API_KEY;
  const resendAudience = process.env.RESEND_AUDIENCE_ID;
  const buttondownKey = process.env.BUTTONDOWN_API_KEY;
  const web3Key = process.env.WEB3FORMS_ACCESS_KEY;
  const webhookUrl = process.env.NOTIFY_WEBHOOK_URL;
  const toEmail = process.env.CONTACT_TO_EMAIL || "hello@starshift.tech";
  const fromEmail = process.env.RESEND_FROM || "StarShift <hello@starshift.tech>";

  try {
    if (resendKey && resendAudience) {
      const r = await fetch(`https://api.resend.com/audiences/${resendAudience}/contacts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, unsubscribed: false }),
      });
      if (!r.ok) throw new Error(`Resend Audience HTTP ${r.status}`);
      return res.status(200).json({ ok: true, mode: "resend" });
    }

    if (resendKey) {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [toEmail],
          reply_to: email,
          subject: `[StarShift Newsletter] New subscriber (${lang.toUpperCase()}): ${email}`,
          text: `New newsletter / sprint subscriber on starshift.tech:\nEmail: ${email}\nLanguage: ${lang}`,
        }),
      });
      if (!r.ok) throw new Error(`Resend Email HTTP ${r.status}`);
      return res.status(200).json({ ok: true, mode: "resend_notify" });
    }

    if (buttondownKey) {
      const r = await fetch("https://api.buttondown.com/v1/subscribers", {
        method: "POST",
        headers: {
          Authorization: `Token ${buttondownKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email_address: email, tags: ["starshift.tech", lang] }),
      });
      if (!r.ok && r.status !== 409) throw new Error(`Buttondown HTTP ${r.status}`);
      return res.status(200).json({ ok: true, mode: "buttondown" });
    }

    if (web3Key) {
      const r = await fetch("https://api.web3forms.com/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          access_key: web3Key,
          subject: `[StarShift Newsletter] Subscriber (${lang.toUpperCase()})`,
          from_name: "StarShift Newsletter",
          email,
          message: `Subscriber email: ${email} (${lang})`,
        }),
      });
      if (!r.ok) throw new Error(`Web3Forms HTTP ${r.status}`);
      return res.status(200).json({ ok: true, mode: "web3forms" });
    }

    if (webhookUrl) {
      await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: `[StarShift Newsletter] ${email} (${lang})` }),
      });
      return res.status(200).json({ ok: true, mode: "webhook" });
    }

    const base = lang === "ar" ? "/ar/contact/" : "/contact/";
    return res.status(200).json({
      ok: true,
      mode: "not_configured",
      redirect: base,
    });
  } catch (err) {
    return res.status(502).json({ ok: false, error: err?.message || "Upstream error" });
  }
}
