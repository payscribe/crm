"use server";

import { uploadBankCaseFile } from "@/lib/bank-cases/attachments";
import { matchBusinessForCase } from "@/lib/bank-cases/business-match";
import { parseLagosDateTime } from "@/lib/bank-cases/dates";
import { isAllowedBankCaseTransition } from "@/lib/bank-cases/status";
import { getCurrentUserContext } from "@/lib/auth/current-user";
import {
  bankCaseAttachmentCategories,
  bankCaseOutcomes,
  bankCasePriorities,
  bankCaseStatuses,
  bankCaseTypes,
  erroneousSubtypes
} from "@/lib/constants/bank-cases";
import { hasModulePermission } from "@/lib/permissions/checks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type {
  BankCase,
  BankCaseAttachmentCategory,
  BankCaseStatus
} from "@/lib/types/bank-cases";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

function text(formData: FormData, key: string) {
  const value = String(formData.get(key) ?? "").trim();
  return value.length > 0 ? value : null;
}

function amount(formData: FormData, key: string) {
  const value = text(formData, key);
  if (value === null) return null;
  const parsed = Number(value.replace(/[,₦\s]/g, ""));
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${key.replace(/_/g, " ")} must be a positive number`);
  }
  return parsed;
}

function oneOf<T extends string>(value: string | null, options: readonly T[]) {
  return value && (options as readonly string[]).includes(value) ? (value as T) : null;
}

function fail(path: string, message: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(message)}`);
}

function casePath(caseId: string) {
  return `/bank-cases/${encodeURIComponent(caseId)}`;
}

// Fields shared by the create and edit forms.
function readCaseFields(formData: FormData) {
  const caseType = oneOf(text(formData, "case_type"), bankCaseTypes);
  if (!caseType) throw new Error("Choose a case type");
  const subject = text(formData, "subject");
  if (!subject) throw new Error("Subject is required");

  return {
    case_type: caseType,
    erroneous_subtype:
      caseType === "Erroneous transaction"
        ? oneOf(text(formData, "erroneous_subtype"), erroneousSubtypes)
        : null,
    priority: oneOf(text(formData, "priority"), bankCasePriorities) ?? "Medium",
    subject,
    summary: text(formData, "summary"),
    bank_partner_id: text(formData, "bank_partner_id"),
    bank_name: text(formData, "bank_name"),
    bank_contact_email: text(formData, "bank_contact_email"),
    bank_reference: text(formData, "bank_reference"),
    date_received: parseLagosDateTime(text(formData, "date_received")) ?? new Date().toISOString(),
    bank_deadline: parseLagosDateTime(text(formData, "bank_deadline")),
    session_id: text(formData, "session_id"),
    transaction_amount: amount(formData, "transaction_amount"),
    transaction_date: parseLagosDateTime(text(formData, "transaction_date")),
    sender_account_number: text(formData, "sender_account_number"),
    sender_account_name: text(formData, "sender_account_name"),
    sender_bank: text(formData, "sender_bank"),
    beneficiary_account_number: text(formData, "beneficiary_account_number"),
    beneficiary_account_name: text(formData, "beneficiary_account_name"),
    business_id: text(formData, "business_id"),
    virtual_account_number: text(formData, "virtual_account_number"),
    our_transaction_id: text(formData, "our_transaction_id"),
    balance_at_receipt: amount(formData, "balance_at_receipt"),
    owner_id: text(formData, "owner_id"),
    amount_held: amount(formData, "amount_held"),
    merchant_response: text(formData, "merchant_response")
  };
}

async function fillBankName<T extends { bank_partner_id: string | null; bank_name: string | null }>(
  supabase: Awaited<ReturnType<typeof getCurrentUserContext>>["supabase"],
  fields: T
) {
  if (fields.bank_partner_id && !fields.bank_name) {
    const { data } = await supabase
      .from("bank_partners")
      .select("bank_name")
      .eq("partner_id", fields.bank_partner_id)
      .maybeSingle<{ bank_name: string }>();
    fields.bank_name = data?.bank_name ?? null;
  }
  return fields;
}

function attachmentFiles(formData: FormData, key = "attachments") {
  return formData
    .getAll(key)
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);
}

export async function createBankCase(formData: FormData) {
  const { supabase, authUser, currentUser, permissions } = await getCurrentUserContext();
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_create")) {
    fail("/bank-cases", "You do not have permission to create bank cases");
  }

  let fields: ReturnType<typeof readCaseFields>;
  try {
    fields = await fillBankName(supabase, readCaseFields(formData));
  } catch (error) {
    fail("/bank-cases", (error as Error).message);
  }

  let businessMatchMethod: string | null = fields.business_id ? "Manual" : null;
  if (!fields.business_id) {
    const match = await matchBusinessForCase(supabase, {
      beneficiaryAccountName: fields.beneficiary_account_name,
      virtualAccountNumber: fields.virtual_account_number
    });
    if (match) {
      fields.business_id = match.businessId;
      businessMatchMethod = match.method;
    }
  }

  const { data: created, error } = await supabase
    .from("bank_cases")
    .insert({
      ...fields,
      business_match_method: businessMatchMethod,
      source: "Manual",
      status: "New",
      created_by: authUser.id
    })
    .select("case_id")
    .single<{ case_id: string }>();

  if (error || !created) {
    fail("/bank-cases", error?.message ?? "Could not create the case");
  }

  const files = attachmentFiles(formData);
  const category =
    oneOf(text(formData, "attachment_category"), bankCaseAttachmentCategories) ?? "Bank letter";
  const failures: string[] = [];
  if (files.length > 0) {
    const admin = createSupabaseAdminClient();
    for (const file of files) {
      try {
        await uploadBankCaseFile({ admin, caseId: created.case_id, category, file, uploadedBy: authUser.id });
      } catch (uploadError) {
        failures.push((uploadError as Error).message);
      }
    }
  }

  revalidatePath("/bank-cases");
  const message = failures.length
    ? `error=${encodeURIComponent(`Case created, but some files failed: ${failures.join("; ")}`)}`
    : "success=Case%20created";
  redirect(`${casePath(created.case_id)}?${message}`);
}

export async function updateBankCaseDetails(formData: FormData) {
  const { supabase, currentUser, permissions } = await getCurrentUserContext();
  const caseId = text(formData, "case_id");
  if (!caseId) fail("/bank-cases", "Case is required");
  const path = casePath(caseId);
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_edit")) {
    fail(path, "You do not have permission to edit bank cases");
  }

  const { data: existing } = await supabase
    .from("bank_cases")
    .select("business_id, business_match_method, status")
    .eq("case_id", caseId)
    .maybeSingle<Pick<BankCase, "business_id" | "business_match_method" | "status">>();
  if (!existing) fail("/bank-cases", "Case not found");
  if (existing.status === "Closed") fail(path, "Closed cases cannot be edited");

  let fields: ReturnType<typeof readCaseFields>;
  try {
    fields = await fillBankName(supabase, readCaseFields(formData));
  } catch (error) {
    fail(path, (error as Error).message);
  }

  let businessMatchMethod = existing.business_match_method;
  if (fields.business_id !== existing.business_id) {
    businessMatchMethod = fields.business_id ? "Manual" : null;
  }
  if (!fields.business_id) {
    const match = await matchBusinessForCase(supabase, {
      beneficiaryAccountName: fields.beneficiary_account_name,
      virtualAccountNumber: fields.virtual_account_number
    });
    if (match) {
      fields.business_id = match.businessId;
      businessMatchMethod = match.method;
    }
  }

  const { error } = await supabase
    .from("bank_cases")
    .update({ ...fields, business_match_method: businessMatchMethod, type_auto_detected: false })
    .eq("case_id", caseId);
  if (error) fail(path, error.message);

  revalidatePath("/bank-cases");
  revalidatePath(path);
  redirect(`${path}?success=Case%20updated`);
}

export async function changeBankCaseStatus(formData: FormData) {
  const { supabase, authUser, currentUser, permissions } = await getCurrentUserContext();
  const caseId = text(formData, "case_id");
  if (!caseId) fail("/bank-cases", "Case is required");
  const path = casePath(caseId);
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_edit")) {
    fail(path, "You do not have permission to edit bank cases");
  }

  const nextStatus = oneOf(text(formData, "status"), bankCaseStatuses);
  if (!nextStatus) fail(path, "Choose the next status");

  const { data: existing } = await supabase
    .from("bank_cases")
    .select("status, outcome, transaction_amount")
    .eq("case_id", caseId)
    .maybeSingle<Pick<BankCase, "status" | "outcome" | "transaction_amount">>();
  if (!existing) fail("/bank-cases", "Case not found");

  if (!isAllowedBankCaseTransition(existing.status, nextStatus as BankCaseStatus)) {
    fail(path, `A case cannot move from ${existing.status} to ${nextStatus}`);
  }

  const update: Record<string, unknown> = { status: nextStatus };
  const note = text(formData, "note");

  if (nextStatus === "Funds held") {
    try {
      const held = amount(formData, "amount_held");
      if (held !== null) update.amount_held = held;
    } catch (error) {
      fail(path, (error as Error).message);
    }
  }

  if (nextStatus === "Resolved" || (nextStatus === "Closed" && !existing.outcome)) {
    const outcome = oneOf(text(formData, "outcome"), bankCaseOutcomes);
    if (!outcome) fail(path, "Choose an outcome to resolve the case");
    let returned: number | null;
    try {
      returned = amount(formData, "amount_returned");
    } catch (error) {
      fail(path, (error as Error).message);
    }
    const returnedAt = text(formData, "returned_at");

    if (outcome === "Returned" || outcome === "Partially returned") {
      if (!returned || returned <= 0 || !returnedAt) {
        fail(path, "Enter the amount returned and the return date");
      }
      if (
        outcome === "Partially returned" &&
        existing.transaction_amount !== null &&
        returned >= Number(existing.transaction_amount)
      ) {
        fail(path, "A partial return must be less than the transaction amount");
      }
    }

    update.outcome = outcome;
    update.amount_returned = returned;
    update.returned_at = returnedAt && /^\d{4}-\d{2}-\d{2}$/.test(returnedAt) ? returnedAt : null;
    update.outcome_notes = text(formData, "outcome_notes");
  }

  const { error } = await supabase.from("bank_cases").update(update).eq("case_id", caseId);
  if (error) fail(path, error.message);

  if (note) {
    await supabase.from("bank_case_events").insert({
      case_id: caseId,
      event_type: "Note",
      note,
      actor_id: authUser.id
    });
  }

  revalidatePath("/bank-cases");
  revalidatePath(path);
  redirect(`${path}?success=${encodeURIComponent(`Status changed to ${nextStatus}`)}`);
}

export async function addBankCaseNote(formData: FormData) {
  const { supabase, authUser, currentUser, permissions } = await getCurrentUserContext();
  const caseId = text(formData, "case_id");
  if (!caseId) fail("/bank-cases", "Case is required");
  const path = casePath(caseId);
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_edit")) {
    fail(path, "You do not have permission to edit bank cases");
  }
  const note = text(formData, "note");
  if (!note) fail(path, "Write a note first");

  const { error } = await supabase.from("bank_case_events").insert({
    case_id: caseId,
    event_type: "Note",
    note,
    actor_id: authUser.id
  });
  if (error) fail(path, error.message);

  revalidatePath(path);
  redirect(`${path}?success=Note%20added`);
}

export async function uploadBankCaseAttachments(formData: FormData) {
  const { supabase, authUser, currentUser, permissions } = await getCurrentUserContext();
  const caseId = text(formData, "case_id");
  if (!caseId) fail("/bank-cases", "Case is required");
  const path = casePath(caseId);
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_edit")) {
    fail(path, "You do not have permission to edit bank cases");
  }

  const { data: existing } = await supabase
    .from("bank_cases")
    .select("status")
    .eq("case_id", caseId)
    .maybeSingle<{ status: BankCaseStatus }>();
  if (!existing) fail("/bank-cases", "Case not found");
  if (existing.status === "Closed") fail(path, "Closed cases cannot take new files");

  const files = attachmentFiles(formData);
  if (files.length === 0) fail(path, "Choose at least one file");
  const category: BankCaseAttachmentCategory =
    oneOf(text(formData, "category"), bankCaseAttachmentCategories) ?? "Other";

  const admin = createSupabaseAdminClient();
  const failures: string[] = [];
  for (const file of files) {
    try {
      await uploadBankCaseFile({ admin, caseId, category, file, uploadedBy: authUser.id });
    } catch (error) {
      failures.push((error as Error).message);
    }
  }
  const saved = files.length - failures.length;
  if (saved > 0) {
    await supabase.from("bank_case_events").insert({
      case_id: caseId,
      event_type: "Attachment added",
      note: `${saved} file${saved === 1 ? "" : "s"} added as ${category}`,
      actor_id: authUser.id
    });
  }

  revalidatePath(path);
  if (failures.length) fail(path, failures.join("; "));
  redirect(`${path}?success=Files%20uploaded`);
}

function listField(formData: FormData, key: string) {
  return Array.from(
    new Set(
      String(formData.get(key) ?? "")
        .split(/[\s,;]+/)
        .map((entry) => entry.trim().toLowerCase().replace(/^@/, ""))
        .filter(Boolean)
    )
  );
}

export async function saveBankPartner(formData: FormData) {
  const { supabase, currentUser, permissions } = await getCurrentUserContext();
  const path = "/bank-cases/banks";
  if (!hasModulePermission(currentUser, permissions, "Settings", "can_edit")) {
    fail(path, "Changing the bank list needs Settings edit permission");
  }

  const partnerId = text(formData, "partner_id");
  const bankName = text(formData, "bank_name");
  if (!bankName) fail(path, "Bank name is required");
  const domains = listField(formData, "email_domains");
  const senders = listField(formData, "sender_emails");
  if (domains.some((domain) => domain.includes("@") || !domain.includes("."))) {
    fail(path, "Domains look like accessbankplc.com, without @");
  }
  if (senders.some((sender) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sender))) {
    fail(path, "Sender addresses must be full email addresses");
  }
  if (domains.includes("payscribe.co")) fail(path, "payscribe.co cannot be a bank domain");
  const hoursText = text(formData, "default_reply_hours");
  const hours = hoursText ? Number(hoursText) : null;
  if (hours !== null && (!Number.isInteger(hours) || hours <= 0)) {
    fail(path, "Reply hours must be a whole number");
  }

  const values = {
    bank_name: bankName,
    email_domains: domains,
    sender_emails: senders,
    default_reply_hours: hours,
    is_active: formData.get("is_active") === "on",
    notes: text(formData, "notes")
  };

  const { error } = partnerId
    ? await supabase.from("bank_partners").update(values).eq("partner_id", partnerId)
    : await supabase.from("bank_partners").insert(values);
  if (error) fail(path, error.message);

  revalidatePath(path);
  redirect(`${path}?success=${encodeURIComponent(`${bankName} saved`)}`);
}
