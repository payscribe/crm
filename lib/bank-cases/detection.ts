import type {
  BankCasePriority,
  BankCaseType,
  BankPartner,
  ErroneousSubtype
} from "@/lib/types/bank-cases";

// The bank-email rule: the sender's domain (or a subdomain of it) is in an
// active partner's email_domains, or the exact sender address is in its
// sender_emails. Partners are edited on /bank-cases/banks.
export function findBankPartner(
  senderEmail: string,
  partners: Pick<BankPartner, "partner_id" | "bank_name" | "email_domains" | "sender_emails" | "is_active" | "default_reply_hours">[]
) {
  const email = senderEmail.trim().toLowerCase();
  const domain = email.split("@")[1] ?? "";
  if (!domain) return null;

  return (
    partners.find(
      (partner) =>
        partner.is_active &&
        (partner.sender_emails.some((address) => address.trim().toLowerCase() === email) ||
          partner.email_domains.some((entry) => {
            const partnerDomain = entry.trim().toLowerCase().replace(/^@/, "");
            return Boolean(partnerDomain) &&
              (domain === partnerDomain || domain.endsWith(`.${partnerDomain}`));
          }))
    ) ?? null
  );
}

// Guess the case type from the wording. Staff confirm it on the case.
export function guessBankCaseType(subject: string, body: string): {
  caseType: BankCaseType;
  erroneousSubtype: ErroneousSubtype | null;
  priority: BankCasePriority;
} {
  const text = `${subject}\n${body.slice(0, 4000)}`.toLowerCase();

  if (/fraud|scam|unauthori[sz]ed|stolen|compromised|social engineering/.test(text)) {
    return { caseType: "Fraud report", erroneousSubtype: null, priority: "High" };
  }

  if (/duplicate|double credit|credited twice/.test(text)) {
    return { caseType: "Erroneous transaction", erroneousSubtype: "Duplicate credit", priority: "Medium" };
  }
  if (/wrong amount|excess (?:credit|amount)|over.?credit|incorrect amount/.test(text)) {
    return { caseType: "Erroneous transaction", erroneousSubtype: "Wrong amount", priority: "Medium" };
  }
  if (/reversal/.test(text)) {
    return { caseType: "Erroneous transaction", erroneousSubtype: "Reversal mismatch", priority: "Medium" };
  }
  if (/erroneous|mistaken|wrong(?:ly)? (?:credit|transfer|beneficiary|account)/.test(text)) {
    return { caseType: "Erroneous transaction", erroneousSubtype: "Other", priority: "Medium" };
  }

  return { caseType: "Recall", erroneousSubtype: null, priority: "Medium" };
}

// NIP session IDs are 30 digits.
export function extractSessionId(text: string) {
  return text.match(/(?<!\d)\d{30}(?!\d)/)?.[0] ?? null;
}

// Session IDs that say which transaction an email is about, in order. IDs in
// the subject win over the body, which may quote other transactions.
export function extractSessionIds(subject: string, body: string) {
  for (const text of [subject, body]) {
    const ids = Array.from(new Set(text.match(/(?<!\d)\d{30}(?!\d)/g) ?? []));
    if (ids.length > 0) return ids;
  }
  return [];
}

// Picks the existing case an email belongs to. Banks often report several
// linked transfers in one email and the case is logged under the first, so the
// first ID must match. If another ID belongs to a different case the email
// covers both, and no single case is safe to join. Cases come oldest first.
export function pickCaseForSessionIds(
  sessionIds: string[],
  cases: Array<{ case_id: string; session_id: string | null }>
) {
  const matched = cases.filter((row) => row.session_id && sessionIds.includes(row.session_id));
  if (matched.some((row) => row.session_id !== sessionIds[0])) return null;
  return matched[0]?.case_id ?? null;
}

export function extractAmount(text: string) {
  const patterns = [
    /amount[^\d\n]{0,25}?(?:NGN|₦|N)\s?([\d,]+(?:\.\d{1,2})?)/i,
    /(?:NGN|₦)\s?([\d,]+(?:\.\d{1,2})?)/i,
    /amount\s*[:\-]\s*([\d,]+(?:\.\d{1,2})?)/i
  ];
  for (const pattern of patterns) {
    const raw = text.match(pattern)?.[1];
    if (!raw) continue;
    const amount = Number(raw.replace(/,/g, ""));
    if (Number.isFinite(amount) && amount > 0) return amount;
  }
  return null;
}

// 10-digit NUBAN account numbers mentioned in the email.
export function extractAccountNumbers(text: string) {
  return Array.from(new Set(text.match(/(?<!\d)\d{10}(?!\d)/g) ?? []));
}
