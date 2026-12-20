import { verifyGoogleScriptRequest } from "@/lib/email/google-script-auth";
import { confirmBankCaseUploads } from "@/lib/email/inbound-bank-case";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The Apps Script calls this after uploading bank-email attachments to the
// signed URLs it was given, so the CRM marks them as available.
export async function POST(request: Request) {
  const rejected = verifyGoogleScriptRequest(request);
  if (rejected) return rejected;

  let body: { attachmentIds?: unknown };
  try {
    body = (await request.json()) as { attachmentIds?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }
  const ids = Array.isArray(body.attachmentIds)
    ? body.attachmentIds.filter((id): id is string => typeof id === "string" && uuidPattern.test(id))
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: "attachmentIds is required" }, { status: 400 });
  }

  const result = await confirmBankCaseUploads(ids.slice(0, 50));
  return NextResponse.json(result, { status: result.missing.length ? 207 : 200 });
}
