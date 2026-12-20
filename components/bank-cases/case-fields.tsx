import { toLagosInputValue } from "@/lib/bank-cases/dates";
import {
  bankCasePriorities,
  bankCaseTypes,
  erroneousSubtypes
} from "@/lib/constants/bank-cases";
import type { BankCase, BankPartner } from "@/lib/types/bank-cases";
import type { StaffUser } from "@/lib/types/users";
import type { ReactNode } from "react";

export const inputClass =
  "w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-payscribe-blue focus:ring-2 focus:ring-payscribe-blue/20";

export function Field({
  label,
  hint,
  children,
  wide = false
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={`block text-sm ${wide ? "sm:col-span-2 lg:col-span-3" : ""}`}>
      <span className="font-medium text-neutral-800">{label}</span>
      <div className="mt-1">{children}</div>
      {hint ? <span className="mt-1 block text-xs text-neutral-500">{hint}</span> : null}
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded border border-neutral-200 p-4">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-payscribe-blue">
        {title}
      </legend>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </fieldset>
  );
}

export function BankCaseFields({
  bankCase,
  partners,
  businesses,
  staffMembers
}: {
  bankCase?: BankCase;
  partners: Pick<BankPartner, "partner_id" | "bank_name">[];
  businesses: Array<{ business_id: string; business_name: string }>;
  staffMembers: Pick<StaffUser, "user_id" | "full_name">[];
}) {
  const c = bankCase;
  return (
    <div className="space-y-5">
      <Section title="Case">
        <Field label="Case type">
          <select name="case_type" required defaultValue={c?.case_type ?? "Recall"} className={inputClass}>
            {bankCaseTypes.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </Field>
        <Field label="Erroneous type" hint="Only used for erroneous transactions">
          <select name="erroneous_subtype" defaultValue={c?.erroneous_subtype ?? ""} className={inputClass}>
            <option value="">Not applicable</option>
            {erroneousSubtypes.map((subtype) => (
              <option key={subtype} value={subtype}>{subtype}</option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select name="priority" defaultValue={c?.priority ?? "Medium"} className={inputClass}>
            {bankCasePriorities.map((priority) => (
              <option key={priority} value={priority}>{priority}</option>
            ))}
          </select>
        </Field>
        <Field label="Subject" wide>
          <input name="subject" required defaultValue={c?.subject ?? ""} className={inputClass} />
        </Field>
        <Field label="Summary" wide>
          <textarea name="summary" rows={3} defaultValue={c?.summary ?? ""} className={inputClass} />
        </Field>
        <Field label="Owner">
          <select name="owner_id" defaultValue={c?.owner_id ?? ""} className={inputClass}>
            <option value="">Unassigned</option>
            {staffMembers.map((staff) => (
              <option key={staff.user_id} value={staff.user_id}>{staff.full_name}</option>
            ))}
          </select>
        </Field>
      </Section>

      <Section title="Source (bank)">
        <Field label="Bank">
          <select name="bank_partner_id" defaultValue={c?.bank_partner_id ?? ""} className={inputClass}>
            <option value="">Other / not listed</option>
            {partners.map((partner) => (
              <option key={partner.partner_id} value={partner.partner_id}>{partner.bank_name}</option>
            ))}
          </select>
        </Field>
        <Field label="Bank name" hint="Fill in if the bank is not listed">
          <input name="bank_name" defaultValue={c?.bank_partner_id ? "" : c?.bank_name ?? ""} className={inputClass} />
        </Field>
        <Field label="Bank contact email">
          <input name="bank_contact_email" type="email" defaultValue={c?.bank_contact_email ?? ""} className={inputClass} />
        </Field>
        <Field label="Bank reference">
          <input name="bank_reference" defaultValue={c?.bank_reference ?? ""} className={inputClass} />
        </Field>
        <Field label="Date received (WAT)">
          <input name="date_received" type="datetime-local" defaultValue={toLagosInputValue(c?.date_received ?? new Date().toISOString())} className={inputClass} />
        </Field>
        <Field label="Bank reply deadline (WAT)">
          <input name="bank_deadline" type="datetime-local" defaultValue={toLagosInputValue(c?.bank_deadline)} className={inputClass} />
        </Field>
      </Section>

      <Section title="Transaction">
        <Field label="Session ID / NIP reference">
          <input name="session_id" defaultValue={c?.session_id ?? ""} className={inputClass} />
        </Field>
        <Field label="Amount (NGN)">
          <input name="transaction_amount" inputMode="decimal" defaultValue={c?.transaction_amount ?? ""} className={inputClass} />
        </Field>
        <Field label="Transaction date (WAT)">
          <input name="transaction_date" type="datetime-local" defaultValue={toLagosInputValue(c?.transaction_date)} className={inputClass} />
        </Field>
        <Field label="Sender account number">
          <input name="sender_account_number" defaultValue={c?.sender_account_number ?? ""} className={inputClass} />
        </Field>
        <Field label="Sender account name">
          <input name="sender_account_name" defaultValue={c?.sender_account_name ?? ""} className={inputClass} />
        </Field>
        <Field label="Sender bank">
          <input name="sender_bank" defaultValue={c?.sender_bank ?? ""} className={inputClass} />
        </Field>
        <Field label="Beneficiary account number">
          <input name="beneficiary_account_number" defaultValue={c?.beneficiary_account_number ?? ""} className={inputClass} />
        </Field>
        <Field label="Beneficiary account name" hint="Used to find the business if none is picked">
          <input name="beneficiary_account_name" defaultValue={c?.beneficiary_account_name ?? ""} className={inputClass} />
        </Field>
      </Section>

      <Section title="Our side">
        <Field label="Merchant / business">
          <select name="business_id" defaultValue={c?.business_id ?? ""} className={inputClass}>
            <option value="">Not linked (try to match automatically)</option>
            {businesses.map((business) => (
              <option key={business.business_id} value={business.business_id}>
                {business.business_name} ({business.business_id})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Virtual account">
          <input name="virtual_account_number" defaultValue={c?.virtual_account_number ?? ""} className={inputClass} />
        </Field>
        <Field label="Our transaction ID">
          <input name="our_transaction_id" defaultValue={c?.our_transaction_id ?? ""} className={inputClass} />
        </Field>
        <Field label="Balance available when received (NGN)">
          <input name="balance_at_receipt" inputMode="decimal" defaultValue={c?.balance_at_receipt ?? ""} className={inputClass} />
        </Field>
        <Field label="Amount held (NGN)">
          <input name="amount_held" inputMode="decimal" defaultValue={c?.amount_held ?? ""} className={inputClass} />
        </Field>
        <Field label="Merchant response" wide>
          <textarea name="merchant_response" rows={2} defaultValue={c?.merchant_response ?? ""} className={inputClass} />
        </Field>
      </Section>
    </div>
  );
}
