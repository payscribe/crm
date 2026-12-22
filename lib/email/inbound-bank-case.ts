import {
  bankCaseAttachmentPath,
  normaliseBankCaseMimeType,
  validateBankCaseAttachmentSize
} from "@/lib/bank-cases/attachments";
import { matchBusinessForCase } from "@/lib/bank-cases/business-match";
import {
  extractAmount,
  extractSessionId,
  extractSessionIds,
  findBankPartner,
  guessBankCaseType,
  pickCaseForSessionIds
} from "@/lib/bank-cases/detection";
import { bankCaseAttachmentBucket } from "@/lib/constants/bank-cases";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { BankPartner } from "@/lib/types/bank-cases";
import { NextResponse } from "next/server";

type SupabaseAdmin = ReturnType<typeof createSupabaseAdminClient>;

// Postmark sends Content (base64). The Apps Script sends metadata only and
// uploads each file itself to a signed URL returned in the response, which
// keeps large bank letters clear of the hosting request-size limit.
export type InboundAttachment = {
  Name: string;
  ContentType: string;
  ContentLength: number;
  Content?: string;
  Index?: number;
};

export type InboundBankEmail = {
  provider: "postmark" | "google_apps_script";
  messageId: string;
  threadId: string;
  senderEmail: string;
  senderName: string | null;
  to: string;
  subject: string;
  bodyText: string;
  bodyHtml: string | null;
  receivedAt: Date;
  headers: Array<{ Name: string; Value: string }>;
  attachments: InboundAttachment[];
  rawPayload: unknown;
};

export type PendingUpload = {
  attachmentId: string;
  index: number | null;
  name: string;
  contentType: string;
  signedUrl: string;
};

function isMailingList(headers: InboundBankEmail["headers"]) {
  const header = (name: string) =>
    headers.find((h) => h.Name.toLowerCase() === name.toLowerCase())?.Value ?? "";
  return Boolean(header("List-Id") || header("List-Unsubscribe")) ||
    ["bulk", "list", "junk"].includes(header("Precedence").toLowerCase());
}

/**
 * Routes an inbound email to Bank Cases when the sender is a listed bank.
 * Returns null when the email is not from a bank, so the caller carries on
 * with normal ticket handling.
 */
export async function processInboundBankEmail(email: InboundBankEmail) {
  const sender = email.senderEmail.trim().toLowerCase();
  if (sender.endsWith("@payscribe.co")) return null;

  const supabase = createSupabaseAdminClient({ noStore: true });
  const { data: partners } = await supabase
    .from("bank_partners")
    .select("partner_id, bank_name, email_domains, sender_emails, is_active, default_reply_hours")
    .eq("is_active", true)
    .returns<Pick<BankPartner, "partner_id" | "bank_name" | "email_domains" | "sender_emails" | "is_active" | "default_reply_hours">[]>();

  const partner = findBankPartner(sender, partners ?? []);
  if (!partner) return null;

  // Bank newsletters and marketing are not cases. Auto-submitted or no-reply
  // senders are kept: banks often send recalls from such addresses.
  if (isMailingList(email.headers)) {
    return NextResponse.json({ ignored: true, reason: "bank mailing list email" });
  }

  // Same email seen before (script retry): hand back any uploads still due.
  const { data: knownEmail } = await supabase
    .from("bank_case_emails")
    .select("email_id, case_id")
    .eq("provider_message_id", email.messageId)
    .maybeSingle<{ email_id: string; case_id: string }>();
  if (knownEmail) {
    const uploads = await signPendingUploads(supabase, knownEmail.email_id, email.attachments);
    return NextResponse.json({ duplicate: true, bankCaseId: knownEmail.case_id, uploads });
  }

  // A reply on a thread that already has a case joins that case.
  const { data: threadEmail } = await supabase
    .from("bank_case_emails")
    .select("case_id")
    .eq("provider_thread_id", email.threadId)
    .order("received_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ case_id: string }>();

  let caseId = threadEmail?.case_id ?? null;

  // Otherwise join the case for the same transaction. This covers cases logged
  // by hand and banks that chase on a new thread. Storing the email on the case
  // also ties the thread to it, so later replies match above.
  if (!caseId) {
    const sessionIds = extractSessionIds(email.subject, email.bodyText);
    if (sessionIds.length > 0) {
      const { data: sameTransaction, error } = await supabase
        .from("bank_cases")
        .select("case_id, session_id")
        .in("session_id", sessionIds)
        .order("created_at", { ascending: true })
        .returns<Array<{ case_id: string; session_id: string | null }>>();
      if (error) {
        // A failed lookup must not open a duplicate; the script will retry.
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      caseId = pickCaseForSessionIds(sessionIds, sameTransaction ?? []);
    }
  }

  const newCase = !caseId;

  if (!caseId) {
    const text = `${email.subject}\n${email.bodyText}`;
    const guess = guessBankCaseType(email.subject, email.bodyText);
    const match = await matchBusinessForCase(supabase, { text });
    const deadline = partner.default_reply_hours
      ? new Date(email.receivedAt.getTime() + partner.default_reply_hours * 36e5).toISOString()
      : null;

    const { data: created, error } = await supabase
      .from("bank_cases")
      .insert({
        case_type: guess.caseType,
        erroneous_subtype: guess.erroneousSubtype,
        priority: guess.priority,
        type_auto_detected: true,
        status: "New",
        source: "Email",
        subject: email.subject || `${partner.bank_name} case`,
        bank_partner_id: partner.partner_id,
        bank_name: partner.bank_name,
        bank_contact_email: sender,
        bank_contact_name: email.senderName,
        date_received: email.receivedAt.toISOString(),
        bank_deadline: deadline,
        session_id: extractSessionId(text),
        transaction_amount: extractAmount(text),
        business_id: match?.businessId ?? null,
        business_match_method: match?.method ?? null,
        virtual_account_number: match?.virtualAccountNumber ?? null,
        inbound_email_message_id: email.messageId,
        inbound_email_thread_id: email.threadId
      })
      .select("case_id")
      .single<{ case_id: string }>();

    if (error || !created) {
      await logInboundEvent(supabase, email, null, "Failed", error?.message ?? "Case not created");
      return NextResponse.json({ error: error?.message ?? "Case not created" }, { status: 500 });
    }
    caseId = created.case_id;
  }

  const { data: storedEmail, error: emailError } = await supabase
    .from("bank_case_emails")
    .insert({
      case_id: caseId,
      direction: "Inbound",
      provider: email.provider,
      provider_message_id: email.messageId,
      provider_thread_id: email.threadId,
      from_email: sender,
      from_name: email.senderName,
      to_emails: email.to || null,
      subject: email.subject || "(no subject)",
      body_text: email.bodyText || "(empty email)",
      body_html: email.bodyHtml,
      received_at: email.receivedAt.toISOString()
    })
    .select("email_id")
    .single<{ email_id: string }>();

  if (emailError || !storedEmail) {
    await logInboundEvent(supabase, email, caseId, "Failed", emailError?.message ?? "Email not stored");
    return NextResponse.json({ error: emailError?.message ?? "Email not stored" }, { status: 500 });
  }

  if (!newCase) {
    await supabase.from("bank_case_events").insert({
      case_id: caseId,
      event_type: "Email received",
      note: `From ${sender}: ${email.subject || "(no subject)"}`
    });
  }

  const { uploads, skipped } = await storeAttachments(supabase, caseId, storedEmail.email_id, email.attachments);
  await logInboundEvent(
    supabase,
    email,
    caseId,
    "Processed",
    skipped.length ? `Attachments skipped: ${skipped.join("; ")}` : null
  );

  return NextResponse.json(
    { bankCaseId: caseId, newCase, uploads, skippedAttachments: skipped },
    { status: newCase ? 201 : 200 }
  );
}

async function storeAttachments(
  supabase: SupabaseAdmin,
  caseId: string,
  emailId: string,
  attachments: InboundAttachment[]
) {
  const uploads: PendingUpload[] = [];
  const skipped: string[] = [];

  for (const [position, attachment] of attachments.entries()) {
    const name = attachment.Name || `attachment-${position + 1}`;
    const sizeError = validateBankCaseAttachmentSize(Number(attachment.ContentLength));
    if (sizeError) {
      skipped.push(`${name}: ${sizeError}`);
      continue;
    }

    const attachmentId = crypto.randomUUID();
    const contentType = normaliseBankCaseMimeType(attachment.ContentType);
    const path = bankCaseAttachmentPath(caseId, attachmentId, name);
    // The first file of a bank email is almost always the bank's letter.
    const category = position === 0 ? "Bank letter" : "Other";

    if (attachment.Content) {
      const bytes = Buffer.from(attachment.Content, "base64");
      const { error } = await supabase.storage
        .from(bankCaseAttachmentBucket)
        .upload(path, bytes, { contentType, upsert: false });
      if (error) {
        skipped.push(`${name}: ${error.message}`);
        continue;
      }
      await supabase.from("bank_case_attachments").insert({
        attachment_id: attachmentId, case_id: caseId, email_id: emailId, category,
        file_name: name, mime_type: contentType, size_bytes: bytes.length,
        storage_path: path, upload_status: "Uploaded"
      });
      continue;
    }

    const { error } = await supabase.from("bank_case_attachments").insert({
      attachment_id: attachmentId, case_id: caseId, email_id: emailId, category,
      file_name: name, mime_type: contentType, size_bytes: Number(attachment.ContentLength),
      storage_path: path, upload_status: "Pending"
    });
    if (error) {
      skipped.push(`${name}: ${error.message}`);
      continue;
    }
    const { data: signed, error: signError } = await supabase.storage
      .from(bankCaseAttachmentBucket)
      .createSignedUploadUrl(path);
    if (signError || !signed) {
      skipped.push(`${name}: ${signError?.message ?? "could not sign upload"}`);
      continue;
    }
    uploads.push({
      attachmentId,
      index: typeof attachment.Index === "number" ? attachment.Index : position,
      name,
      contentType,
      signedUrl: signed.signedUrl
    });
  }

  return { uploads, skipped };
}

// On a retry, re-sign uploads that never completed.
async function signPendingUploads(
  supabase: SupabaseAdmin,
  emailId: string,
  attachments: InboundAttachment[]
) {
  const { data: pending } = await supabase
    .from("bank_case_attachments")
    .select("attachment_id, file_name, mime_type, storage_path, created_at")
    .eq("email_id", emailId)
    .eq("upload_status", "Pending")
    .order("created_at")
    .returns<Array<{ attachment_id: string; file_name: string; mime_type: string; storage_path: string }>>();

  const uploads: PendingUpload[] = [];
  for (const row of pending ?? []) {
    const source = attachments.find((attachment) => attachment.Name === row.file_name);
    const { data: signed } = await supabase.storage
      .from(bankCaseAttachmentBucket)
      .createSignedUploadUrl(row.storage_path, { upsert: true });
    if (!signed || !source) continue;
    uploads.push({
      attachmentId: row.attachment_id,
      index: typeof source.Index === "number" ? source.Index : attachments.indexOf(source),
      name: row.file_name,
      contentType: row.mime_type,
      signedUrl: signed.signedUrl
    });
  }
  return uploads;
}

/** Called by the Apps Script after it has uploaded files to the signed URLs. */
export async function confirmBankCaseUploads(attachmentIds: string[]) {
  const supabase = createSupabaseAdminClient({ noStore: true });
  const { data: rows } = await supabase
    .from("bank_case_attachments")
    .select("attachment_id, case_id, storage_path, file_name")
    .in("attachment_id", attachmentIds)
    .eq("upload_status", "Pending")
    .returns<Array<{ attachment_id: string; case_id: string; storage_path: string; file_name: string }>>();

  const confirmed: string[] = [];
  const missing: string[] = [];
  for (const row of rows ?? []) {
    // Signing fails when the object does not exist, so this proves the upload.
    const { error } = await supabase.storage
      .from(bankCaseAttachmentBucket)
      .createSignedUrl(row.storage_path, 60);
    if (error) {
      missing.push(row.attachment_id);
      continue;
    }
    await supabase
      .from("bank_case_attachments")
      .update({ upload_status: "Uploaded" })
      .eq("attachment_id", row.attachment_id);
    confirmed.push(row.attachment_id);
  }
  return { confirmed, missing };
}

async function logInboundEvent(
  supabase: SupabaseAdmin,
  email: InboundBankEmail,
  caseId: string | null,
  status: "Processed" | "Failed",
  errorMessage: string | null
) {
  const values = {
    provider: email.provider,
    provider_message_id: email.messageId,
    provider_thread_id: email.threadId,
    sender_email: email.senderEmail,
    sender_name: email.senderName,
    subject: email.subject || "(no subject)",
    body_text: email.bodyText || "(empty email)",
    received_at: email.receivedAt.toISOString(),
    raw_payload: stripAttachmentContent(email.rawPayload),
    processing_status: status,
    bank_case_id: caseId,
    error_message: errorMessage
  };
  const { error } = await supabase.from("inbound_email_events").insert(values);
  if (error?.message.includes("duplicate key")) {
    await supabase
      .from("inbound_email_events")
      .update({ processing_status: status, bank_case_id: caseId, error_message: errorMessage })
      .eq("provider_message_id", email.messageId);
  }
}

// Don't copy base64 file content into the audit table.
function stripAttachmentContent(payload: unknown) {
  if (!payload || typeof payload !== "object") return payload;
  const copy = { ...(payload as Record<string, unknown>) };
  if (Array.isArray(copy.Attachments)) {
    copy.Attachments = (copy.Attachments as InboundAttachment[]).map(({ Content: _content, ...rest }) => rest);
  }
  return copy;
}
