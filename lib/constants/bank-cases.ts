export const bankCaseTypes = [
  "Recall",
  "Erroneous transaction",
  "Fraud report"
] as const;

export const erroneousSubtypes = [
  "Duplicate credit",
  "Wrong amount",
  "Reversal mismatch",
  "Other"
] as const;

// Order matters: cases only move forward through this list (steps may be
// skipped), except Awaiting merchant <-> Awaiting bank. Mirrors the
// enforce_bank_case_status_flow trigger in supabase/step-38-bank-cases.sql.
export const bankCaseStatuses = [
  "New",
  "Under review",
  "Funds held",
  "Awaiting merchant",
  "Awaiting bank",
  "Resolved",
  "Closed"
] as const;

export const bankCaseOutcomes = [
  "Returned",
  "Partially returned",
  "Declined",
  "No funds"
] as const;

export const bankCasePriorities = ["Low", "Medium", "High", "Critical"] as const;

export const bankCaseAttachmentCategories = [
  "Bank letter",
  "Statement",
  "Merchant document",
  "Our reply",
  "Other"
] as const;

export const bankCaseTypeGuidance: Record<(typeof bankCaseTypes)[number], string> = {
  Recall: "Check balance, hold the funds, then return or decline.",
  "Erroneous transaction": "Reconcile, then debit or credit.",
  "Fraud report": "Freeze funds, request KYC/evidence, then return the funds or reply to the bank."
};

export const bankCaseAttachmentBucket = "bank-case-attachments";
export const maxBankCaseAttachmentBytes = 20 * 1024 * 1024;

export const bankCaseAttachmentMimeTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "message/rfc822",
  "application/vnd.ms-outlook",
  "application/zip",
  "application/octet-stream"
]);

// Nigeria has no daylight saving, so CRM date-time inputs are read as WAT.
export const bankCaseTimeZone = "Africa/Lagos";
export const bankCaseUtcOffset = "+01:00";
