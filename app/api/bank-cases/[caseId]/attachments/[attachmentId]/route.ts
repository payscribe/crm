import { isInlineSafeMimeType } from "@/lib/bank-cases/attachments";
import { getCurrentUserContext } from "@/lib/auth/current-user";
import { bankCaseAttachmentBucket } from "@/lib/constants/bank-cases";
import { hasModulePermission } from "@/lib/permissions/checks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { ticketAttachmentContentDisposition } from "@/lib/support/ticket-attachments";
import type { BankCaseAttachment } from "@/lib/types/bank-cases";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(
  request: Request,
  { params }: { params: { caseId: string; attachmentId: string } }
) {
  const { supabase, currentUser, permissions } = await getCurrentUserContext();
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_view")) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }

  // Read through the user's client so RLS decides access to the record.
  const { data: attachment } = await supabase
    .from("bank_case_attachments")
    .select("*")
    .eq("case_id", decodeURIComponent(params.caseId))
    .eq("attachment_id", params.attachmentId)
    .eq("upload_status", "Uploaded")
    .maybeSingle<BankCaseAttachment>();
  if (!attachment) return NextResponse.json({ error: "Attachment not found" }, { status: 404 });

  const admin = createSupabaseAdminClient({ noStore: true });
  const { data, error } = await admin.storage
    .from(bankCaseAttachmentBucket)
    .download(attachment.storage_path);
  if (error || !data) return NextResponse.json({ error: "Attachment unavailable" }, { status: 404 });

  const inline = isInlineSafeMimeType(attachment.mime_type);
  return new Response(await data.arrayBuffer(), {
    headers: {
      "Content-Type": inline ? attachment.mime_type : "application/octet-stream",
      "Content-Disposition": ticketAttachmentContentDisposition(
        attachment.file_name,
        inline ? "inline" : "attachment"
      ),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store"
    }
  });
}
