import type {
  bankCaseAttachmentCategories,
  bankCaseOutcomes,
  bankCasePriorities,
  bankCaseStatuses,
  bankCaseTypes,
  erroneousSubtypes
} from "@/lib/constants/bank-cases";

export type BankCaseType = (typeof bankCaseTypes)[number];
export type ErroneousSubtype = (typeof erroneousSubtypes)[number];
export type BankCaseStatus = (typeof bankCaseStatuses)[number];
export type BankCaseOutcome = (typeof bankCaseOutcomes)[number];
export type BankCasePriority = (typeof bankCasePriorities)[number];
export type BankCaseAttachmentCategory = (typeof bankCaseAttachmentCategories)[number];

export type BankPartner = {
  partner_id: string;
  bank_name: string;
  email_domains: string[];
  sender_emails: string[];
  default_reply_hours: number | null;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type BankCase = {
  case_id: string;
  case_type: BankCaseType;
  erroneous_subtype: ErroneousSubtype | null;
  status: BankCaseStatus;
  outcome: BankCaseOutcome | null;
  priority: BankCasePriority;
  source: "Manual" | "Email";
  subject: string;
  summary: string | null;

  bank_partner_id: string | null;
  bank_name: string | null;
  bank_contact_email: string | null;
  bank_contact_name: string | null;
  bank_reference: string | null;
  date_received: string;
  bank_deadline: string | null;

  session_id: string | null;
  transaction_amount: number | null;
  transaction_date: string | null;
  sender_account_number: string | null;
  sender_account_name: string | null;
  sender_bank: string | null;
  beneficiary_account_number: string | null;
  beneficiary_account_name: string | null;

  business_id: string | null;
  business_match_method: string | null;
  virtual_account_number: string | null;
  our_transaction_id: string | null;
  balance_at_receipt: number | null;

  owner_id: string | null;
  amount_held: number | null;
  held_at: string | null;
  amount_returned: number | null;
  returned_at: string | null;
  merchant_response: string | null;
  outcome_notes: string | null;
  resolved_at: string | null;
  closed_at: string | null;

  type_auto_detected: boolean;
  inbound_email_message_id: string | null;
  inbound_email_thread_id: string | null;

  compliance_routed_at: string | null;
  deadline_alert_72h_sent_at: string | null;
  deadline_alert_24h_sent_at: string | null;
  deadline_missed_alert_sent_at: string | null;
  merchant_contacted_at: string | null;
  merchant_reminder_sent_at: string | null;
  escalated_at: string | null;

  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type BankCaseEmail = {
  email_id: string;
  case_id: string;
  direction: "Inbound" | "Outbound";
  provider: string;
  provider_message_id: string;
  provider_thread_id: string | null;
  from_email: string;
  from_name: string | null;
  to_emails: string | null;
  subject: string;
  body_text: string;
  body_html: string | null;
  received_at: string;
  created_at: string;
};

export type BankCaseAttachment = {
  attachment_id: string;
  case_id: string;
  email_id: string | null;
  category: BankCaseAttachmentCategory;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  upload_status: "Pending" | "Uploaded";
  uploaded_by: string | null;
  created_at: string;
};

export type BankCaseEvent = {
  event_id: string;
  case_id: string;
  event_type:
    | "Created"
    | "Status changed"
    | "Note"
    | "Email received"
    | "Attachment added"
    | "Updated";
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  actor_id: string | null;
  created_at: string;
};
