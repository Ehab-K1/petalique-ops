import { route, HttpError } from "@/lib/api";
import { decodeImage } from "@/lib/media";
import { cardScanEnabled, readBusinessCard } from "@/lib/card-scan";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/* GET — is card reading switched on? */
export const GET = route(async () => ({ enabled: cardScanEnabled() }));

/* POST { data } — read a business-card photo into lead fields */
export const POST = route(async ({ body }) => {
  if (!cardScanEnabled()) {
    throw new HttpError(501, "Card reading isn't switched on yet. The owner can add an Anthropic API key (ANTHROPIC_API_KEY) in Vercel to turn it on.");
  }
  const img = decodeImage(body.data, 4_000_000);
  if (!img || img.tooBig) throw new HttpError(400, "That photo couldn't be read. Try again in good light.");
  try {
    const fields = await readBusinessCard(img.b64, img.mime);
    if (!fields.readable) {
      return { fields, warning: "Couldn't make out a business card in that photo — the details are blank for you to type in." };
    }
    return { fields };
  } catch (err) {
    console.error("scan-card", err);
    throw new HttpError(502, "The card reader didn't answer. Try again, or type the details in while you look at the photo.");
  }
});
