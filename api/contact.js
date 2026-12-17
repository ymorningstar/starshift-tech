/**
 * Vercel Serverless Endpoint: POST /api/contact
 * Sends project briefs directly to CONTACT_TO_EMAIL (default hello@starshift.tech)
 * via RESEND_API_KEY, WEB3FORMS_ACCESS_KEY, or NOTIFY_WEBHOOK_URL.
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

  const name = String(body?.name || "").trim().slice(0, 120);
  const email = String(body?.email || "").trim().slice(0, 254);
  const track = String(body?.track || "").trim().slice(0, 160);
  const message = String(body?.message || "").trim().slice(0, 5000);
  const lang = body?.lang === "ar" ? "ar" : "en";

  if (!name || !EMAIL_RE.test(email) || !message) {
    return res.status(400).json({ ok: false, error: "Name, valid email, and brief are required" });
  }

  const resendKey = process.env.RESEND_API_KEY;
  const web3Key = process.env.WEB3FORMS_ACCESS_KEY;
  const webhookUrl = process.env.NOTIFY_WEBHOOK_URL;
  const toEmail = process.env.CONTACT_TO_EMAIL || "hello@starshift.tech";
  const fromEmail = process.env.RESEND_FROM || "StarShift <hello@starshift.tech>";

  try {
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
          subject: `[StarShift Inquiry] ${track || "Project Brief"} — ${name}`,
          text: `Name: ${name}\nEmail: ${email}\nTrack: ${track}\nLanguage: ${lang}\n\nBrief:\n${message}`,
        }),
      });
      if (!r.ok) throw new Error(`Resend HTTP ${r.status}`);
      return res.status(200).json({ ok: true, mode: "resend" });
    }

    if (web3Key) {
      const r = await fetch("https://api.web3forms.com/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          access_key: web3Key,
          subject: `[StarShift Inquiry] ${track} — ${name}`,
          from_name: name,
          email,
          message: `Track: ${track}\nLanguage: ${lang}\n\n${message}`,
        }),
      });
      if (!r.ok) throw new Error(`Web3Forms HTTP ${r.status}`);
      return res.status(200).json({ ok: true, mode: "web3forms" });
    }

    if (webhookUrl) {
      await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: `**New StarShift Brief (${lang})**\n**Name:** ${name}\n**Email:** ${email}\n**Focus:** ${track}\n\`\`\`\n${message.slice(0, 1500)}\n\`\`\``,
        }),
      });
      return res.status(200).json({ ok: true, mode: "webhook" });
    }

    return res.status(200).json({ ok: true, mode: "mailto_fallback" });
  } catch (err) {
    return res.status(502).json({ ok: false, error: err?.message || "Upstream error" });
  }
}
