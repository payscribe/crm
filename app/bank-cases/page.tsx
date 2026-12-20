import { createBankCase } from "@/app/bank-cases/actions";
import { AppShell } from "@/components/app-shell";
import { BankCaseFields, inputClass } from "@/components/bank-cases/case-fields";
import { EmptyTableRow } from "@/components/ui/empty-table-row";
import { FormModal } from "@/components/ui/form-modal";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader } from "@/components/ui/page-header";
import { StatusAlert } from "@/components/ui/status-alert";
import { StatusBadge } from "@/components/ui/status-badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { deadlineState, formatAmount, formatLagosDateTime } from "@/lib/bank-cases/dates";
import {
  bankCasePriorityTone,
  bankCaseStatusTone,
  bankCaseTypeTone,
  isOpenBankCase
} from "@/lib/bank-cases/status";
import { getCurrentUserContext } from "@/lib/auth/current-user";
import {
  bankCaseAttachmentCategories,
  bankCaseStatuses,
  bankCaseTypes
} from "@/lib/constants/bank-cases";
import { hasModulePermission } from "@/lib/permissions/checks";
import type { BankCase, BankPartner } from "@/lib/types/bank-cases";
import type { StaffUser } from "@/lib/types/users";
import Link from "next/link";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams?: {
    q?: string;
    type?: string;
    status?: string;
    bank?: string;
    owner?: string;
    view?: string;
    error?: string;
    success?: string;
  };
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BankCasesPage({ searchParams }: PageProps) {
  const { supabase, currentUser, permissions } = await getCurrentUserContext();
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_view")) {
    redirect("/");
  }
  const canCreate = hasModulePermission(currentUser, permissions, "Bank Cases", "can_create");

  const query = (searchParams?.q ?? "").trim().replace(/[,%()]/g, " ");
  const type = searchParams?.type ?? "";
  const status = searchParams?.status ?? "";
  const bank = searchParams?.bank ?? "";
  const owner = searchParams?.owner ?? "";
  const view = searchParams?.view === "all" ? "all" : "open";

  let casesQuery = supabase.from("bank_cases").select("*");
  if (query) {
    casesQuery = casesQuery.or(
      [
        "case_id", "subject", "bank_reference", "session_id", "our_transaction_id",
        "beneficiary_account_number", "beneficiary_account_name", "virtual_account_number",
        "sender_account_number", "bank_name"
      ].map((column) => `${column}.ilike.%${query}%`).join(",")
    );
  }
  if ((bankCaseTypes as readonly string[]).includes(type)) casesQuery = casesQuery.eq("case_type", type);
  if ((bankCaseStatuses as readonly string[]).includes(status)) {
    casesQuery = casesQuery.eq("status", status);
  } else if (view === "open") {
    casesQuery = casesQuery.not("status", "in", "(Resolved,Closed)");
  }
  if (uuidPattern.test(bank)) casesQuery = casesQuery.eq("bank_partner_id", bank);
  if (owner === "unassigned") casesQuery = casesQuery.is("owner_id", null);
  else if (uuidPattern.test(owner)) casesQuery = casesQuery.eq("owner_id", owner);

  const [{ data: cases }, { data: partners }, { data: staff }, { data: businesses }, { data: openCases }] =
    await Promise.all([
      casesQuery.order("date_received", { ascending: false }).limit(500).returns<BankCase[]>(),
      supabase.from("bank_partners").select("partner_id, bank_name").order("bank_name")
        .returns<Pick<BankPartner, "partner_id" | "bank_name">[]>(),
      supabase.from("users").select("user_id, full_name").eq("status", "Active").order("full_name")
        .returns<Pick<StaffUser, "user_id" | "full_name">[]>(),
      supabase.from("businesses").select("business_id, business_name").order("business_name").range(0, 4999)
        .returns<Array<{ business_id: string; business_name: string }>>(),
      supabase.from("bank_cases").select("case_type, status, bank_deadline, owner_id")
        .not("status", "in", "(Resolved,Closed)")
        .returns<Pick<BankCase, "case_type" | "status" | "bank_deadline" | "owner_id">[]>()
    ]);

  const records = cases ?? [];
  const open = openCases ?? [];
  const now = Date.now();
  const staffById = new Map((staff ?? []).map((member) => [member.user_id, member.full_name]));
  const businessById = new Map((businesses ?? []).map((b) => [b.business_id, b.business_name]));

  const metrics = [
    ["Open cases", open.length],
    ["Open fraud reports", open.filter((c) => c.case_type === "Fraud report").length],
    ["Due within 24h", open.filter((c) => c.bank_deadline && new Date(c.bank_deadline).getTime() - now <= 864e5 && new Date(c.bank_deadline).getTime() >= now).length],
    ["Past bank deadline", open.filter((c) => c.bank_deadline && new Date(c.bank_deadline).getTime() < now).length],
    ["Unassigned", open.filter((c) => !c.owner_id).length]
  ] as const;

  return (
    <AppShell currentUser={currentUser} permissions={permissions}>
      <section>
        <PageHeader
          eyebrow="Bank Cases"
          title="Recalls, Erroneous Transactions & Fraud Reports"
          description="Cases raised by partner banks. Bank emails to support@ open a case here automatically; you can also log one by hand."
          actions={
            <Link
              href="/bank-cases/banks"
              className="rounded border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-800 transition hover:border-payscribe-blue hover:text-payscribe-blue"
            >
              Bank email list
            </Link>
          }
        />

        <StatusAlert type="error" message={searchParams?.error} />
        <StatusAlert type="success" message={searchParams?.success} />

        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {metrics.map(([label, value]) => (
            <MetricCard key={label} label={label} value={value} density="compact" />
          ))}
        </div>

        {canCreate ? (
          <div className="mt-6 flex justify-end">
            <FormModal
              buttonLabel="New Bank Case"
              title="New Bank Case"
              description="Log a recall, erroneous transaction or fraud report that did not arrive by email. It starts as New."
            >
              <form action={createBankCase} className="space-y-5">
                <BankCaseFields
                  partners={partners ?? []}
                  businesses={businesses ?? []}
                  staffMembers={staff ?? []}
                />
                <fieldset className="rounded border border-neutral-200 p-4">
                  <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-payscribe-blue">
                    Evidence
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-[220px_1fr]">
                    <select name="attachment_category" defaultValue="Bank letter" className={inputClass}>
                      {bankCaseAttachmentCategories.map((category) => (
                        <option key={category} value={category}>{category}</option>
                      ))}
                    </select>
                    <input type="file" name="attachments" multiple className="text-sm" />
                  </div>
                  <p className="mt-2 text-xs text-neutral-500">Up to 20 MB per file.</p>
                </fieldset>
                <div className="flex justify-end">
                  <SubmitButton pendingText="Creating...">Create case</SubmitButton>
                </div>
              </form>
            </FormModal>
          </div>
        ) : null}

        <div className="mt-6 rounded border border-neutral-200 bg-white p-4">
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_170px_170px_170px_170px_130px_auto]">
            <input
              name="q"
              defaultValue={searchParams?.q ?? ""}
              placeholder="Case ID, reference, session ID, account, subject"
              className={`${inputClass} sm:col-span-2 lg:col-span-1`}
            />
            <select name="type" defaultValue={type} className={inputClass}>
              <option value="">All types</option>
              {bankCaseTypes.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <select name="status" defaultValue={status} className={inputClass}>
              <option value="">Any status</option>
              {bankCaseStatuses.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <select name="bank" defaultValue={bank} className={inputClass}>
              <option value="">All banks</option>
              {(partners ?? []).map((p) => <option key={p.partner_id} value={p.partner_id}>{p.bank_name}</option>)}
            </select>
            <select name="owner" defaultValue={owner} className={inputClass}>
              <option value="">All owners</option>
              <option value="unassigned">Unassigned</option>
              {(staff ?? []).map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name}</option>)}
            </select>
            <select name="view" defaultValue={view} className={inputClass} aria-label="Open or all">
              <option value="open">Open only</option>
              <option value="all">Include resolved</option>
            </select>
            <SubmitButton variant="dark" pendingText="Filtering...">Filter</SubmitButton>
          </form>
        </div>

        <div className="mt-6 overflow-x-auto rounded border border-neutral-200 bg-white">
          <table className="min-w-[1080px] divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-3">Case</th>
                <th className="px-4 py-3">Bank</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3">Received</th>
                <th className="px-4 py-3">Bank deadline</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {records.map((bankCase) => {
                const due = deadlineState(bankCase.bank_deadline, isOpenBankCase(bankCase.status));
                return (
                  <tr key={bankCase.case_id} className="align-top">
                    <td className="px-4 py-4">
                      <Link href={`/bank-cases/${bankCase.case_id}`} className="font-semibold text-payscribe-blue hover:underline">
                        {bankCase.subject}
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                        <span>{bankCase.case_id}</span>
                        <StatusBadge label={bankCase.case_type} tone={bankCaseTypeTone(bankCase.case_type)} />
                        <StatusBadge label={bankCase.priority} tone={bankCasePriorityTone(bankCase.priority)} />
                        {bankCase.source === "Email" ? <StatusBadge label="Email" tone="slate" /> : null}
                      </div>
                    </td>
                    <td className="px-4 py-4 text-neutral-700">
                      {bankCase.bank_name ?? "Unknown"}
                      {bankCase.bank_reference ? <div className="text-xs text-neutral-500">{bankCase.bank_reference}</div> : null}
                    </td>
                    <td className="px-4 py-4 text-neutral-700">{formatAmount(bankCase.transaction_amount)}</td>
                    <td className="px-4 py-4 text-neutral-700">
                      {bankCase.business_id ? businessById.get(bankCase.business_id) ?? bankCase.business_id : (
                        <span className="text-amber-700">Not linked</span>
                      )}
                    </td>
                    <td className="px-4 py-4">
                      <StatusBadge label={bankCase.status} tone={bankCaseStatusTone(bankCase.status)} />
                      {bankCase.outcome ? <div className="mt-1 text-xs text-neutral-500">{bankCase.outcome}</div> : null}
                    </td>
                    <td className="px-4 py-4 text-neutral-700">
                      {bankCase.owner_id ? staffById.get(bankCase.owner_id) ?? "Unknown" : <span className="text-amber-700">Unassigned</span>}
                    </td>
                    <td className="px-4 py-4 text-neutral-700">{formatLagosDateTime(bankCase.date_received)}</td>
                    <td className="px-4 py-4 text-neutral-700">
                      {formatLagosDateTime(bankCase.bank_deadline)}
                      {due ? <div className="mt-1"><StatusBadge label={due.label} tone={due.tone} /></div> : null}
                    </td>
                  </tr>
                );
              })}
              {records.length === 0 ? <EmptyTableRow colSpan={8} message="No bank cases found." /> : null}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}
