import {
  addBankCaseNote,
  changeBankCaseStatus,
  updateBankCaseDetails,
  uploadBankCaseAttachments
} from "@/app/bank-cases/actions";
import { AppShell } from "@/components/app-shell";
import { BankCaseFields, Field, inputClass } from "@/components/bank-cases/case-fields";
import { FormModal } from "@/components/ui/form-modal";
import { StatusAlert } from "@/components/ui/status-alert";
import { StatusBadge } from "@/components/ui/status-badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { deadlineState, formatAmount, formatLagosDateTime } from "@/lib/bank-cases/dates";
import {
  bankCasePriorityTone,
  bankCaseStatusTone,
  bankCaseTypeTone,
  isOpenBankCase,
  nextBankCaseStatuses
} from "@/lib/bank-cases/status";
import { getCurrentUserContext } from "@/lib/auth/current-user";
import {
  bankCaseAttachmentCategories,
  bankCaseOutcomes,
  bankCaseStatuses,
  bankCaseTypeGuidance
} from "@/lib/constants/bank-cases";
import { formatDate } from "@/lib/format/date";
import { hasModulePermission } from "@/lib/permissions/checks";
import type {
  BankCase,
  BankCaseAttachment,
  BankCaseEmail,
  BankCaseEvent,
  BankPartner
} from "@/lib/types/bank-cases";
import type { StaffUser } from "@/lib/types/users";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";

export const dynamic = "force-dynamic";

type PageProps = {
  params: { caseId: string };
  searchParams?: { error?: string; success?: string };
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{label}</dt>
      <dd className="mt-1 break-words text-sm text-neutral-900">{children ?? "Not set"}</dd>
    </div>
  );
}

function Panel({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded border border-neutral-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-neutral-950">{title}</h3>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function fileSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default async function BankCasePage({ params, searchParams }: PageProps) {
  const { supabase, currentUser, permissions } = await getCurrentUserContext();
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_view")) {
    redirect("/");
  }
  const canEdit = hasModulePermission(currentUser, permissions, "Bank Cases", "can_edit");
  const caseId = decodeURIComponent(params.caseId);

  const { data: bankCase } = await supabase
    .from("bank_cases")
    .select("*")
    .eq("case_id", caseId)
    .maybeSingle<BankCase>();
  if (!bankCase) notFound();

  const [{ data: emails }, { data: attachments }, { data: events }, { data: staff }, { data: partners }, { data: businesses }] =
    await Promise.all([
      supabase.from("bank_case_emails").select("*").eq("case_id", caseId).order("received_at")
        .returns<BankCaseEmail[]>(),
      supabase.from("bank_case_attachments").select("*").eq("case_id", caseId).order("created_at")
        .returns<BankCaseAttachment[]>(),
      supabase.from("bank_case_events").select("*").eq("case_id", caseId).order("created_at", { ascending: false })
        .returns<BankCaseEvent[]>(),
      supabase.from("users").select("user_id, full_name, status").order("full_name")
        .returns<Pick<StaffUser, "user_id" | "full_name" | "status">[]>(),
      supabase.from("bank_partners").select("partner_id, bank_name").order("bank_name")
        .returns<Pick<BankPartner, "partner_id" | "bank_name">[]>(),
      supabase.from("businesses").select("business_id, business_name").order("business_name").range(0, 4999)
        .returns<Array<{ business_id: string; business_name: string }>>()
    ]);

  const staffById = new Map((staff ?? []).map((member) => [member.user_id, member.full_name]));
  const business = (businesses ?? []).find((b) => b.business_id === bankCase.business_id);
  const open = isOpenBankCase(bankCase.status);
  const locked = bankCase.status === "Closed";
  const due = deadlineState(bankCase.bank_deadline, open);
  const nextStatuses = nextBankCaseStatuses(bankCase.status);
  const currentIndex = bankCaseStatuses.indexOf(bankCase.status);
  const fileUrl = (attachment: BankCaseAttachment) =>
    `/api/bank-cases/${encodeURIComponent(caseId)}/attachments/${attachment.attachment_id}`;

  const renderAttachment = (attachment: BankCaseAttachment) => (
    <li key={attachment.attachment_id} className="flex flex-wrap items-center gap-2 text-sm">
      {attachment.upload_status === "Uploaded" ? (
        <a href={fileUrl(attachment)} className="font-medium text-payscribe-blue hover:underline">
          {attachment.file_name}
        </a>
      ) : (
        <span className="text-neutral-500">{attachment.file_name} (upload pending)</span>
      )}
      <StatusBadge label={attachment.category} tone="slate" />
      <span className="text-xs text-neutral-500">{fileSize(attachment.size_bytes)}</span>
    </li>
  );

  return (
    <AppShell currentUser={currentUser} permissions={permissions}>
      <section className="space-y-6">
        <div className="border-b border-neutral-200 pb-5">
          <Link href="/bank-cases" className="text-sm font-semibold text-payscribe-blue hover:underline">
            ← Bank Cases
          </Link>
          <h2 className="mt-2 break-words text-2xl font-semibold text-neutral-950">{bankCase.subject}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-sm text-neutral-600">{bankCase.case_id}</span>
            <StatusBadge label={bankCase.case_type} tone={bankCaseTypeTone(bankCase.case_type)} />
            {bankCase.erroneous_subtype ? <StatusBadge label={bankCase.erroneous_subtype} tone="purple" /> : null}
            <StatusBadge label={bankCase.status} tone={bankCaseStatusTone(bankCase.status)} />
            {bankCase.outcome ? <StatusBadge label={bankCase.outcome} tone="green" /> : null}
            <StatusBadge label={`${bankCase.priority} priority`} tone={bankCasePriorityTone(bankCase.priority)} />
            {bankCase.source === "Email" ? <StatusBadge label="From email" tone="slate" /> : null}
            {due ? <StatusBadge label={due.label} tone={due.tone} /> : null}
          </div>
          <p className="mt-3 text-sm text-neutral-600">
            <span className="font-semibold">Playbook:</span> {bankCaseTypeGuidance[bankCase.case_type]}
          </p>
          {bankCase.type_auto_detected ? (
            <p className="mt-2 text-sm text-amber-700">
              The case type was guessed from the email wording. Check it and save the details to confirm.
            </p>
          ) : null}
        </div>

        <StatusAlert type="error" message={searchParams?.error} />
        <StatusAlert type="success" message={searchParams?.success} />

        <ol className="flex flex-wrap gap-2">
          {bankCaseStatuses.map((status, index) => (
            <li
              key={status}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                index === currentIndex
                  ? "border-payscribe-blue bg-payscribe-blue text-white"
                  : index < currentIndex
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-neutral-200 bg-white text-neutral-500"
              }`}
            >
              {status}
            </li>
          ))}
        </ol>

        <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
          <div className="space-y-6">
            <Panel
              title="Case details"
              actions={
                canEdit && !locked ? (
                  <FormModal buttonLabel="Edit details" title={`Edit ${bankCase.case_id}`}>
                    <form key={`details-${bankCase.updated_at}`} action={updateBankCaseDetails} className="space-y-5">
                      <input type="hidden" name="case_id" value={bankCase.case_id} />
                      <BankCaseFields
                        bankCase={bankCase}
                        partners={partners ?? []}
                        businesses={businesses ?? []}
                        staffMembers={(staff ?? []).filter((m) => m.status === "Active" || m.user_id === bankCase.owner_id)}
                      />
                      <div className="flex justify-end">
                        <SubmitButton pendingText="Saving...">Save details</SubmitButton>
                      </div>
                    </form>
                  </FormModal>
                ) : null
              }
            >
              <div className="space-y-6">
                <dl className="grid gap-4 sm:grid-cols-3">
                  <Fact label="Bank">{bankCase.bank_name}</Fact>
                  <Fact label="Bank reference">{bankCase.bank_reference}</Fact>
                  <Fact label="Bank contact">{bankCase.bank_contact_email}</Fact>
                  <Fact label="Received">{formatLagosDateTime(bankCase.date_received)}</Fact>
                  <Fact label="Bank deadline">{formatLagosDateTime(bankCase.bank_deadline)}</Fact>
                  <Fact label="Owner">
                    {bankCase.owner_id ? staffById.get(bankCase.owner_id) ?? "Unknown" : <span className="text-amber-700">Unassigned</span>}
                  </Fact>
                </dl>
                <dl className="grid gap-4 border-t border-neutral-100 pt-4 sm:grid-cols-3">
                  <Fact label="Session ID / NIP ref">{bankCase.session_id}</Fact>
                  <Fact label="Amount">{formatAmount(bankCase.transaction_amount)}</Fact>
                  <Fact label="Transaction date">{formatLagosDateTime(bankCase.transaction_date)}</Fact>
                  <Fact label="Sender account">
                    {[bankCase.sender_account_number, bankCase.sender_account_name, bankCase.sender_bank].filter(Boolean).join(" · ") || null}
                  </Fact>
                  <Fact label="Beneficiary account">
                    {[bankCase.beneficiary_account_number, bankCase.beneficiary_account_name].filter(Boolean).join(" · ") || null}
                  </Fact>
                </dl>
                <dl className="grid gap-4 border-t border-neutral-100 pt-4 sm:grid-cols-3">
                  <Fact label="Business">
                    {business ? (
                      <>
                        <Link href={`/businesses/${business.business_id}`} className="text-payscribe-blue hover:underline">
                          {business.business_name}
                        </Link>
                        {bankCase.business_match_method ? (
                          <span className="block text-xs text-neutral-500">{bankCase.business_match_method}</span>
                        ) : null}
                      </>
                    ) : bankCase.business_id ? bankCase.business_id : <span className="text-amber-700">Not linked</span>}
                  </Fact>
                  <Fact label="Virtual account">{bankCase.virtual_account_number}</Fact>
                  <Fact label="Our transaction ID">{bankCase.our_transaction_id}</Fact>
                  <Fact label="Balance when received">{formatAmount(bankCase.balance_at_receipt)}</Fact>
                  <Fact label="Amount held">
                    {formatAmount(bankCase.amount_held)}
                    {bankCase.held_at ? <span className="block text-xs text-neutral-500">since {formatLagosDateTime(bankCase.held_at)}</span> : null}
                  </Fact>
                  <Fact label="Amount returned">
                    {formatAmount(bankCase.amount_returned)}
                    {bankCase.returned_at ? <span className="block text-xs text-neutral-500">on {formatDate(bankCase.returned_at)}</span> : null}
                  </Fact>
                </dl>
                {bankCase.summary || bankCase.merchant_response || bankCase.outcome_notes ? (
                  <dl className="grid gap-4 border-t border-neutral-100 pt-4">
                    {bankCase.summary ? <Fact label="Summary"><span className="whitespace-pre-wrap">{bankCase.summary}</span></Fact> : null}
                    {bankCase.merchant_response ? <Fact label="Merchant response"><span className="whitespace-pre-wrap">{bankCase.merchant_response}</span></Fact> : null}
                    {bankCase.outcome_notes ? <Fact label="Outcome notes"><span className="whitespace-pre-wrap">{bankCase.outcome_notes}</span></Fact> : null}
                  </dl>
                ) : null}
              </div>
            </Panel>

            <Panel title={`Emails (${emails?.length ?? 0})`}>
              {(emails ?? []).length === 0 ? (
                <p className="text-sm text-neutral-500">No emails on this case. It was logged by hand.</p>
              ) : (
                <div className="space-y-4">
                  {(emails ?? []).map((email) => {
                    const files = (attachments ?? []).filter((a) => a.email_id === email.email_id);
                    return (
                      <article key={email.email_id} className="rounded border border-neutral-200">
                        <header className="border-b border-neutral-100 bg-neutral-50 px-4 py-3 text-sm">
                          <div className="font-semibold text-neutral-900">{email.subject}</div>
                          <div className="mt-1 text-xs text-neutral-600">
                            {email.direction === "Inbound" ? "From" : "To"} {email.from_name ? `${email.from_name} <${email.from_email}>` : email.from_email}
                            {" · "}{formatLagosDateTime(email.received_at)}
                          </div>
                        </header>
                        <details className="px-4 py-3" open={(emails ?? []).length === 1}>
                          <summary className="cursor-pointer text-sm font-medium text-payscribe-blue">Show email</summary>
                          <pre className="mt-3 max-h-[480px] overflow-auto whitespace-pre-wrap break-words font-sans text-sm text-neutral-800">
                            {email.body_text}
                          </pre>
                        </details>
                        {files.length ? <ul className="space-y-2 border-t border-neutral-100 px-4 py-3">{files.map(renderAttachment)}</ul> : null}
                      </article>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel title="Evidence">
              {(attachments ?? []).length === 0 ? (
                <p className="text-sm text-neutral-500">No files yet.</p>
              ) : (
                <ul className="space-y-2">{(attachments ?? []).map(renderAttachment)}</ul>
              )}
              {canEdit && !locked ? (
                <form key={`upload-${attachments?.length ?? 0}`} action={uploadBankCaseAttachments} className="mt-4 grid gap-3 border-t border-neutral-100 pt-4 sm:grid-cols-[200px_1fr_auto]">
                  <input type="hidden" name="case_id" value={bankCase.case_id} />
                  <select name="category" defaultValue="Merchant document" className={inputClass}>
                    {bankCaseAttachmentCategories.map((category) => (
                      <option key={category} value={category}>{category}</option>
                    ))}
                  </select>
                  <input type="file" name="attachments" multiple required className="text-sm" />
                  <SubmitButton variant="outline" pendingText="Uploading...">Upload</SubmitButton>
                </form>
              ) : null}
            </Panel>
          </div>

          <div className="space-y-6">
            {canEdit && nextStatuses.length > 0 ? (
              <Panel title="Move case forward">
                <form key={`status-${bankCase.updated_at}`} action={changeBankCaseStatus} className="space-y-4">
                  <input type="hidden" name="case_id" value={bankCase.case_id} />
                  <Field label="Next status">
                    <select name="status" required defaultValue={nextStatuses[0]} className={inputClass}>
                      {nextStatuses.map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                  </Field>
                  {currentIndex < bankCaseStatuses.indexOf("Funds held") ? (
                    <Field label="Amount held (NGN)" hint="When moving to Funds held">
                      <input name="amount_held" inputMode="decimal" defaultValue={bankCase.amount_held ?? ""} className={inputClass} />
                    </Field>
                  ) : null}
                  {!bankCase.outcome ? (
                    <div className="space-y-4 rounded border border-neutral-200 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                        Needed for Resolved / Closed
                      </p>
                      <Field label="Outcome">
                        <select name="outcome" defaultValue="" className={inputClass}>
                          <option value="">Choose outcome</option>
                          {bankCaseOutcomes.map((outcome) => (
                            <option key={outcome} value={outcome}>{outcome}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Amount returned (NGN)" hint="For Returned or Partially returned">
                        <input name="amount_returned" inputMode="decimal" className={inputClass} />
                      </Field>
                      <Field label="Return date">
                        <input name="returned_at" type="date" className={inputClass} />
                      </Field>
                      <Field label="Outcome notes">
                        <textarea name="outcome_notes" rows={2} className={inputClass} />
                      </Field>
                    </div>
                  ) : null}
                  <Field label="Note (optional)">
                    <textarea name="note" rows={2} className={inputClass} />
                  </Field>
                  <SubmitButton pendingText="Saving...">Update status</SubmitButton>
                </form>
              </Panel>
            ) : null}

            <Panel title="Timeline">
              {canEdit && !locked ? (
                <form key={`note-${events?.length ?? 0}`} action={addBankCaseNote} className="mb-4 space-y-2">
                  <input type="hidden" name="case_id" value={bankCase.case_id} />
                  <textarea name="note" rows={2} required placeholder="Add a note" className={inputClass} />
                  <SubmitButton variant="outline" size="sm" pendingText="Adding...">Add note</SubmitButton>
                </form>
              ) : null}
              <ol className="space-y-3">
                {(events ?? []).map((event) => (
                  <li key={event.event_id} className="border-l-2 border-neutral-200 pl-3 text-sm">
                    <div className="font-medium text-neutral-900">
                      {event.event_type === "Status changed"
                        ? `${event.from_status} → ${event.to_status}`
                        : event.event_type}
                    </div>
                    {event.note ? <p className="mt-1 whitespace-pre-wrap text-neutral-700">{event.note}</p> : null}
                    <div className="mt-1 text-xs text-neutral-500">
                      {event.actor_id ? staffById.get(event.actor_id) ?? "Staff" : "System"} · {formatLagosDateTime(event.created_at)}
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
          </div>
        </div>
      </section>
    </AppShell>
  );
}
