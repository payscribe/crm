/**
 * Cloudflare Turnstile for the support widget: a new widget ticket needs a
 * token (see public/support-widget.js), so bots can't flood the ticket queue,
 * Slack and merchants' inboxes.
 *
 * Off until both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set. If
 * Cloudflare can't be reached we let the ticket through and log it; a missing
 * or rejected token is refused.
 */

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function turnstileSiteKey() {
  const site = process.env.TURNSTILE_SITE_KEY ?? "";
  const secret = process.env.TURNSTILE_SECRET_KEY ?? "";
  return site && secret ? site : "";
}

function clientIp(request: Request) {
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    ""
  );
}

export async function turnstilePassed(request: Request, token: unknown) {
  if (!turnstileSiteKey()) {
    return true;
  }

  const ip = clientIp(request);
  if (typeof token !== "string" || token.trim() === "" || token.length > 2048) {
    console.warn(`[turnstile] no token on ${new URL(request.url).pathname} from ${ip}`);
    return false;
  }

  const form = new URLSearchParams({
    secret: process.env.TURNSTILE_SECRET_KEY ?? "",
    response: token.trim()
  });
  if (ip) {
    form.set("remoteip", ip);
  }

  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      console.error(`[turnstile] siteverify returned ${response.status}, letting it through`);
      return true;
    }
    const result = (await response.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!result.success) {
      console.warn(`[turnstile] rejected from ${ip}: ${(result["error-codes"] ?? []).join(",")}`);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[turnstile] siteverify unreachable, letting it through", error);
    return true;
  }
}
