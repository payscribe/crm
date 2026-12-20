import { saveBankPartner } from "@/app/bank-cases/actions";
import { AppShell } from "@/components/app-shell";
import { Field, inputClass } from "@/components/bank-cases/case-fields";
import { EmptyTableRow } from "@/components/ui/empty-table-row";
import { FormModal } from "@/components/ui/form-modal";
import { PageHeader } from "@/components/ui/page-header";
import { StatusAlert } from "@/components/ui/status-alert";
import { StatusBadge } from "@/components/ui/status-badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { getCurrentUserContext } from "@/lib/auth/current-user";
import { hasModulePermission } from "@/lib/permissions/checks";
import type { BankPartner } from "@/lib/types/bank-cases";
import Link from "next/link";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

function PartnerForm({ partner }: { partner?: BankPartner }) {
  return (
    <form action={saveBankPartner} className="grid gap-4 sm:grid-cols-2">
      {partner ? <input type="hidden" name="partner_id" value={partner.partner_id} /> : null}
      <Field label="Bank name">
        <input name="bank_name" required defaultValue={partner?.bank_name ?? ""} className={inputClass} />
      </Field>
      <Field label="Usual reply window (hours)" hint="Optional. Sets the deadline on emailed cases.">
        <input name="default_reply_hours" inputMode="numeric" defaultValue={partner?.default_reply_hours ?? ""} className={inputClass} />
      </Field>
      <Field label="Email domains" hint="One per line, e.g. accessbankplc.com. Subdomains match too.">
        <textarea name="email_domains" rows={3} defaultValue={partner?.email_domains.join("\n") ?? ""} className={inputClass} />
      </Field>
      <Field label="Specific sender addresses" hint="Optional. For banks that write from a shared or public domain.">
        <textarea name="sender_emails" rows={3} defaultValue={partner?.sender_emails.join("\n") ?? ""} className={inputClass} />
      </Field>
      <Field label="Notes">
        <input name="notes" defaultValue={partner?.notes ?? ""} className={inputClass} />
      </Field>
      <label className="flex items-center gap-2 self-end text-sm font-medium text-neutral-800">
        <input type="checkbox" name="is_active" defaultChecked={partner?.is_active ?? true} />
        Active (emails from this bank open cases)
      </label>
      <div className="flex justify-end sm:col-span-2">
        <SubmitButton pendingText="Saving...">Save bank</SubmitButton>
      </div>
    </form>
  );
}

export default async function BankPartnersPage({
  searchParams
}: {
  searchParams?: { error?: string; success?: string };
}) {
  const { supabase, currentUser, permissions } = await getCurrentUserContext();
  if (!hasModulePermission(currentUser, permissions, "Bank Cases", "can_view")) {
    redirect("/");
  }
  const canManage = hasModulePermission(currentUser, permissions, "Settings", "can_edit");

  const { data: partners } = await supabase
    .from("bank_partners")
    .select("*")
    .order("bank_name")
    .returns<BankPartner[]>();

  return (
    <AppShell currentUser={currentUser} permissions={permissions}>
      <section>
        <Link href="/bank-cases" className="text-sm font-semibold text-payscribe-blue hover:underline">
          ← Bank Cases
        </Link>
        <div className="mt-2">
          <PageHeader
            eyebrow="Bank Cases"
            title="Bank email list"
            description="An email to support@ becomes a bank case, not a ticket, when the sender's domain or address is listed here for an active bank. Forwarded emails are matched on the original sender (Reply-To). Changing this list needs Settings edit permission."
            actions={
              canManage ? (
                <FormModal buttonLabel="Add bank" title="Add bank" size="default">
                  <PartnerForm />
                </FormModal>
              ) : null
            }
          />
        </div>

        <StatusAlert type="error" message={searchParams?.error} />
        <StatusAlert type="success" message={searchParams?.success} />

        <div className="mt-6 overflow-x-auto rounded border border-neutral-200 bg-white">
          <table className="min-w-[760px] divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-3">Bank</th>
                <th className="px-4 py-3">Domains</th>
                <th className="px-4 py-3">Sender addresses</th>
                <th className="px-4 py-3">Reply window</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {(partners ?? []).map((partner) => (
                <tr key={partner.partner_id} className="align-top">
                  <td className="px-4 py-4 font-semibold text-neutral-900">
                    {partner.bank_name}
                    {partner.notes ? <div className="text-xs font-normal text-neutral-500">{partner.notes}</div> : null}
                  </td>
                  <td className="px-4 py-4 text-neutral-700">{partner.email_domains.join(", ") || "None"}</td>
                  <td className="px-4 py-4 text-neutral-700">{partner.sender_emails.join(", ") || "None"}</td>
                  <td className="px-4 py-4 text-neutral-700">
                    {partner.default_reply_hours ? `${partner.default_reply_hours}h` : "Not set"}
                  </td>
                  <td className="px-4 py-4">
                    <StatusBadge label={partner.is_active ? "Active" : "Off"} tone={partner.is_active ? "green" : "slate"} />
                  </td>
                  <td className="px-4 py-4 text-right">
                    {canManage ? (
                      <FormModal buttonLabel="Edit" title={`Edit ${partner.bank_name}`} size="default">
                        <PartnerForm partner={partner} />
                      </FormModal>
                    ) : null}
                  </td>
                </tr>
              ))}
              {(partners ?? []).length === 0 ? <EmptyTableRow colSpan={6} message="No banks listed yet." /> : null}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}
