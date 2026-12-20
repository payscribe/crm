import {
  bankCaseAttachmentBucket,
  bankCaseAttachmentMimeTypes,
  maxBankCaseAttachmentBytes
} from "@/lib/constants/bank-cases";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { BankCaseAttachmentCategory } from "@/lib/types/bank-cases";

type SupabaseAdmin = ReturnType<typeof createSupabaseAdminClient>;

export function safeBankCaseFileName(name: string) {
  return (
    name
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120) || "attachment"
  );
}

export function bankCaseAttachmentPath(caseId: string, attachmentId: string, fileName: string) {
  return `${caseId}/${attachmentId}-${safeBankCaseFileName(fileName)}`;
}

export function normaliseBankCaseMimeType(mimeType: string | null | undefined) {
  const type = String(mimeType ?? "").split(";")[0].trim().toLowerCase();
  return bankCaseAttachmentMimeTypes.has(type) ? type : "application/octet-stream";
}

export function validateBankCaseAttachmentSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "The file is empty.";
  if (size > maxBankCaseAttachmentBytes) return "Attachments must be no larger than 20 MB.";
  return null;
}

// Staff upload from the case page: stored straight away.
export async function uploadBankCaseFile({
  admin,
  caseId,
  category,
  file,
  uploadedBy,
  emailId = null
}: {
  admin: SupabaseAdmin;
  caseId: string;
  category: BankCaseAttachmentCategory;
  file: File | { name: string; type: string; size: number; bytes: ArrayBuffer };
  uploadedBy: string | null;
  emailId?: string | null;
}) {
  const sizeError = validateBankCaseAttachmentSize(file.size);
  if (sizeError) throw new Error(`${file.name}: ${sizeError}`);

  const attachmentId = crypto.randomUUID();
  const mimeType = normaliseBankCaseMimeType(file.type);
  const path = bankCaseAttachmentPath(caseId, attachmentId, file.name);
  const bytes = file instanceof File ? await file.arrayBuffer() : file.bytes;

  const { error: uploadError } = await admin.storage
    .from(bankCaseAttachmentBucket)
    .upload(path, bytes, { contentType: mimeType, upsert: false });
  if (uploadError) throw new Error(`${file.name}: ${uploadError.message}`);

  const { error } = await admin.from("bank_case_attachments").insert({
    attachment_id: attachmentId,
    case_id: caseId,
    email_id: emailId,
    category,
    file_name: file.name,
    mime_type: mimeType,
    size_bytes: file.size,
    storage_path: path,
    upload_status: "Uploaded",
    uploaded_by: uploadedBy
  });
  if (error) {
    await admin.storage.from(bankCaseAttachmentBucket).remove([path]);
    throw new Error(`${file.name}: ${error.message}`);
  }
  return attachmentId;
}

// Types a browser can show inline without risk; everything else downloads.
export function isInlineSafeMimeType(mimeType: string) {
  return ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "text/plain"].includes(mimeType);
}
