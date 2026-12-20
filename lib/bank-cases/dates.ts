import { bankCaseTimeZone, bankCaseUtcOffset } from "@/lib/constants/bank-cases";

// <input type="datetime-local"> values carry no zone. Staff work in Lagos
// time, but the server runs in UTC, so read them as WAT explicitly.
export function parseLagosDateTime(value: string | null) {
  if (!value) return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return new Date(`${text}T00:00:00${bankCaseUtcOffset}`).toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(text)) {
    const date = new Date(`${text}${text.length === 16 ? ":00" : ""}${bankCaseUtcOffset}`);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

// ISO timestamp -> "YYYY-MM-DDTHH:mm" in Lagos time, for input defaults.
export function toLagosInputValue(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: bankCaseTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function formatLagosDateTime(value: string | null | undefined) {
  if (!value) return "Not set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not set";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: bankCaseTimeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(date);
}

export function formatAmount(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return "Not set";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "Not set";
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(amount);
}

export function deadlineState(deadline: string | null, open: boolean) {
  if (!deadline || !open) return null;
  const hoursLeft = (new Date(deadline).getTime() - Date.now()) / 36e5;
  if (hoursLeft < 0) return { label: "Overdue", tone: "red" as const };
  if (hoursLeft <= 24) return { label: "Due within 24h", tone: "amber" as const };
  if (hoursLeft <= 72) return { label: "Due within 72h", tone: "blue" as const };
  return null;
}
