/*
 * A stand-in for Resend's email API, for local tests only. POST /emails keeps the
 * message and answers like Resend; GET /emails lists what was "sent"; DELETE /emails
 * clears the list. Addresses that start with "reject@" get Resend's 422, "busy@" a 429.
 *   node scripts/email-mock.mjs            (port 4646)
 *   EMAIL_API_BASE=http://localhost:4646 RESEND_API_KEY=re_test_local npx next dev
 */
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.EMAIL_MOCK_PORT || 4646);
let sent = [];
const seenKeys = new Map();

function reply(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    if (req.url === "/emails" && req.method === "GET") return reply(res, 200, { data: sent });
    if (req.url === "/emails" && req.method === "DELETE") { sent = []; seenKeys.clear(); return reply(res, 200, { ok: true }); }
    if (req.url !== "/emails" || req.method !== "POST") return reply(res, 404, { message: "Not found" });
    if (!/^Bearer re_/.test(req.headers.authorization || "")) return reply(res, 401, { message: "Missing API key" });
    let b;
    try { b = JSON.parse(raw); } catch { return reply(res, 400, { message: "Invalid JSON" }); }
    const to = Array.isArray(b.to) ? b.to[0] : b.to;
    for (const f of ["from", "subject", "html"]) if (!b[f]) return reply(res, 422, { message: `Missing \`${f}\` field.` });
    if (!to) return reply(res, 422, { message: "Missing `to` field." });
    if (String(to).startsWith("reject@")) return reply(res, 422, { message: "The domain of the from address is not verified." });
    if (String(to).startsWith("busy@")) return reply(res, 429, { message: "Too many requests." });
    const key = req.headers["idempotency-key"];
    if (key && seenKeys.has(key)) return reply(res, 200, { id: seenKeys.get(key) });
    const id = crypto.randomUUID();
    if (key) seenKeys.set(key, id);
    sent.push({ id, key: key || "", at: new Date().toISOString(), from: b.from, to, subject: b.subject, html: b.html, text: b.text || "", reply_to: b.reply_to || "", headers: b.headers || {} });
    reply(res, 200, { id });
  });
}).listen(PORT, () => console.log(`email mock on :${PORT}`));
