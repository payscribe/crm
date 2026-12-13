import { supportJson, supportOptions } from "@/lib/support/api";
import { turnstileSiteKey } from "@/lib/support/turnstile";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: Request) {
  return supportOptions(request);
}

/** What the widget needs to know before it shows anything: today, the captcha key. */
export async function GET(request: Request) {
  return supportJson(request, { turnstile_site_key: turnstileSiteKey() || null });
}
