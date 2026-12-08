import { route } from "@/lib/api";
import { findDuplicates } from "@/lib/crm";

/* Live duplicate check while typing a new lead. */
export const POST = route(async ({ sql, body: b }) => {
  const duplicates = await findDuplicates(sql, b || {});
  return { duplicates };
});
