import { bankCaseStatuses } from "@/lib/constants/bank-cases";
import type { BankCaseStatus } from "@/lib/types/bank-cases";

const awaitingPair: BankCaseStatus[] = ["Awaiting merchant", "Awaiting bank"];

// Same rule as the enforce_bank_case_status_flow trigger in
// supabase/step-38-bank-cases.sql: forward only (skipping allowed), and the
// two Awaiting statuses may switch back and forth. Closed is final.
export function isAllowedBankCaseTransition(from: BankCaseStatus, to: BankCaseStatus) {
  if (from === to) return false;
  if (awaitingPair.includes(from) && awaitingPair.includes(to)) return true;
  return bankCaseStatuses.indexOf(to) > bankCaseStatuses.indexOf(from);
}

export function nextBankCaseStatuses(from: BankCaseStatus): BankCaseStatus[] {
  return bankCaseStatuses.filter((status) => isAllowedBankCaseTransition(from, status));
}

export function isOpenBankCase(status: BankCaseStatus) {
  return status !== "Resolved" && status !== "Closed";
}

export function bankCaseStatusTone(status: BankCaseStatus) {
  if (status === "New") return "blue" as const;
  if (status === "Under review") return "purple" as const;
  if (status === "Funds held") return "red" as const;
  if (status === "Awaiting merchant" || status === "Awaiting bank") return "amber" as const;
  if (status === "Resolved") return "green" as const;
  return "slate" as const;
}

export function bankCasePriorityTone(priority: string) {
  if (priority === "Critical") return "red" as const;
  if (priority === "High") return "amber" as const;
  if (priority === "Medium") return "blue" as const;
  return "slate" as const;
}

export function bankCaseTypeTone(type: string) {
  if (type === "Fraud report") return "red" as const;
  if (type === "Erroneous transaction") return "purple" as const;
  return "blue" as const;
}
