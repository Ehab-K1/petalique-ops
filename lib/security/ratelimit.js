/*
 * Fixed-window counters in the database, for anything that can be hammered:
 * the public order form, card reading, password checks. `hit` counts this
 * request and says whether it is still within the limit.
 */
export async function hit(sql, key, limit, windowSec) {
  try {
    const rows = await sql`INSERT INTO rate_hits (key, window_start, n)
      VALUES (${String(key).slice(0, 200)}, to_timestamp(floor(extract(epoch FROM now()) / ${windowSec}) * ${windowSec}), 1)
      ON CONFLICT (key, window_start) DO UPDATE SET n = rate_hits.n + 1
      RETURNING n`;
    const n = rows[0]?.n || 1;
    return { ok: n <= limit, n };
  } catch {
    // never block real work because the counter table isn't there yet
    return { ok: true, n: 0 };
  }
}
