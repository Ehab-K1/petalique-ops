/*
 * A stand-in for the parts of Stripe's API the app uses, for local end-to-end
 * tests only. Run the app with STRIPE_API_BASE=http://localhost:4545.
 *
 *   node scripts/stripe-mock.mjs            (port 4545, or STRIPE_MOCK_PORT)
 *
 * Test helpers (not Stripe endpoints):
 *   POST /_pay/<session id>   the client pays: the session becomes paid
 *   GET  /_sessions           every session created, with the parameters the app sent
 */
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.STRIPE_MOCK_PORT || 4545);
const sessions = new Map();
const idem = new Map();

/* "a[b][0][c]=1" → { a: { b: [ { c: "1" } ] } } */
function parseForm(body) {
  const out = {};
  for (const [k, v] of new URLSearchParams(body)) {
    const path = k.replace(/\]/g, "").split("[");
    let cur = out;
    path.forEach((p, i) => {
      const last = i === path.length - 1;
      const nextIsIndex = !last && /^\d+$/.test(path[i + 1]);
      if (last) cur[p] = v;
      else cur = cur[p] ??= nextIsIndex ? [] : {};
    });
  }
  return out;
}

const send = (res, status, data) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
};

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname === "/_sessions") return send(res, 200, [...sessions.values()]);
    const payMatch = url.pathname.match(/^\/_pay\/(cs_test_[A-Za-z0-9]+)$/);
    if (payMatch && req.method === "POST") {
      const s = sessions.get(payMatch[1]);
      if (!s) return send(res, 404, { error: { message: "No such session" } });
      if (s.status !== "open") return send(res, 400, { error: { message: `Session is ${s.status}` } });
      Object.assign(s, { status: "complete", payment_status: "paid", payment_intent: "pi_test_" + crypto.randomBytes(8).toString("hex") });
      return send(res, 200, s);
    }

    const auth = req.headers.authorization || "";
    if (!/^Bearer (sk|rk)_test_/.test(auth)) return send(res, 401, { error: { message: "Invalid API key" } });

    if (url.pathname === "/v1/checkout/sessions" && req.method === "POST") {
      const key = req.headers["idempotency-key"];
      if (key && idem.has(key)) return send(res, 200, sessions.get(idem.get(key)));
      const p = parseForm(body);
      const li = p.line_items?.[0];
      const amount = Number(li?.price_data?.unit_amount) * Number(li?.quantity || 1);
      if (!Number.isFinite(amount) || amount < 50) return send(res, 400, { error: { message: "Amount must be at least 50 cents" } });
      const id = "cs_test_" + crypto.randomBytes(12).toString("hex");
      const s = {
        id, object: "checkout.session", livemode: false, mode: p.mode, status: "open", payment_status: "unpaid",
        amount_total: amount, currency: li?.price_data?.currency, url: `http://localhost:${PORT}/pay/${id}`,
        client_reference_id: p.client_reference_id, metadata: p.metadata || {}, customer_email: p.customer_email || null,
        success_url: p.success_url, cancel_url: p.cancel_url, payment_intent: null,
        expires_at: Math.floor(Date.now() / 1000) + 86400, _params: p,
      };
      sessions.set(id, s);
      if (key) idem.set(key, id);
      return send(res, 200, s);
    }
    const one = url.pathname.match(/^\/v1\/checkout\/sessions\/(cs_test_[A-Za-z0-9]+)(\/expire)?$/);
    if (one) {
      const s = sessions.get(one[1]);
      if (!s) return send(res, 404, { error: { message: "No such checkout.session" } });
      if (one[2] && req.method === "POST") {
        if (s.status !== "open") return send(res, 400, { error: { message: "Only open sessions can be expired" } });
        s.status = "expired";
      }
      return send(res, 200, s);
    }
    return send(res, 404, { error: { message: `Unrecognized request URL (${req.method}: ${url.pathname})` } });
  });
}).listen(PORT, () => console.log(`stripe mock on :${PORT}`));
