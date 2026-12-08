/*
 * Local stand-in for Neon's HTTP SQL endpoint, backed by a local Postgres, so
 * the app (with its real @neondatabase/serverless driver) can run against a
 * throwaway database. Development / testing only — never used on Vercel.
 *
 *   createdb pf_dev
 *   PGHOST=/tmp PGUSER=postgres PGDB=pf_dev node scripts/neon-local.mjs
 *   # .env.local:
 *   #   DATABASE_URL=postgres://u:p@localhost:4444/pf_dev
 *   #   NEON_LOCAL_FETCH_ENDPOINT=http://localhost:4444/sql
 *   npm run dev
 */
import http from "node:http";
import pg from "pg";

const pool = new pg.Pool({
  host: process.env.PGHOST || "/tmp",
  user: process.env.PGUSER || "postgres",
  database: process.env.PGDB || "pf_dev",
  max: 20,
});
const raw = { getTypeParser: () => (v) => v };

async function runOne(client, q) {
  const r = await client.query({ text: q.query, values: q.params || [], rowMode: "array", types: raw });
  return {
    fields: r.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
    rows: r.rows,
    command: r.command,
    rowCount: r.rowCount,
  };
}

http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const j = JSON.parse(body || "{}");
  const client = await pool.connect();
  try {
    let out;
    if (Array.isArray(j.queries)) {
      const iso = req.headers["neon-batch-isolation-level"];
      await client.query(iso ? `BEGIN ISOLATION LEVEL ${iso.replace(/([a-z])([A-Z])/g, "$1 $2").toUpperCase()}` : "BEGIN");
      try {
        const results = [];
        for (const q of j.queries) results.push(await runOne(client, q));
        await client.query("COMMIT");
        out = { results };
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      }
    } else {
      out = await runOne(client, j);
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
  } catch (e) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: e.message, code: e.code, detail: e.detail, constraint: e.constraint }));
  } finally {
    client.release();
  }
}).listen(Number(process.env.SHIM_PORT || 4444), () => console.log(`Neon HTTP stand-in on :${process.env.SHIM_PORT || 4444}`));
