import { extractAccountNumbers } from "@/lib/bank-cases/detection";
import type { SupabaseClient } from "@supabase/supabase-js";

export type BusinessMatch = {
  businessId: string;
  method: string;
  virtualAccountNumber: string | null;
};

function normaliseName(value: string) {
  return value
    .toLowerCase()
    .replace(/\b(ltd|limited|plc|nig|nigeria|enterprises?|ventures?|services?)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Some merchants are saved under their email address instead of a name.
function isEmailAddress(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

// Our own records (e.g. "support@payscribe.co") are in every bank email.
function isOwnBusiness(name: string) {
  return /\bpayscribe\b/i.test(name);
}

function extractEmailAddresses(text: string) {
  return new Set((text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []).map((address) => address.toLowerCase()));
}

function withoutAddressesAndLinks(text: string) {
  return text
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+/gi, " ")
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, " ");
}

// Links a case to a business, most reliable rule first:
// 1. a virtual account already linked to a business on an earlier case;
// 2. the beneficiary account name equals a business name;
// 3. exactly one business name (8+ characters) appears in the email text. A
//    business saved under an email address needs that exact address.
// Payscribe's own business records are never matched.
// Anything else is left for staff to pick.
export async function matchBusinessForCase(
  supabase: SupabaseClient,
  {
    beneficiaryAccountName,
    virtualAccountNumber,
    text
  }: {
    beneficiaryAccountName?: string | null;
    virtualAccountNumber?: string | null;
    text?: string | null;
  }
): Promise<BusinessMatch | null> {
  const accountNumbers = [
    ...(virtualAccountNumber ? [virtualAccountNumber.trim()] : []),
    ...extractAccountNumbers(text ?? "")
  ].filter(Boolean);

  if (accountNumbers.length > 0) {
    const { data } = await supabase
      .from("bank_cases")
      .select("business_id, virtual_account_number")
      .in("virtual_account_number", accountNumbers)
      .not("business_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .returns<Array<{ business_id: string; virtual_account_number: string }>>();
    const previous = data?.[0];
    if (previous) {
      return {
        businessId: previous.business_id,
        method: "Auto: virtual account on an earlier case",
        virtualAccountNumber: previous.virtual_account_number
      };
    }
  }

  const businesses: Array<{ business_id: string; business_name: string }> = [];
  for (let from = 0; ; from += 1000) {
    const { data: page } = await supabase
      .from("businesses")
      .select("business_id, business_name")
      .order("business_id")
      .range(from, from + 999)
      .returns<Array<{ business_id: string; business_name: string }>>();
    businesses.push(...(page ?? []).filter((business) => !isOwnBusiness(business.business_name)));
    if (!page || page.length < 1000) break;
  }
  if (businesses.length === 0) return null;

  if (beneficiaryAccountName?.trim()) {
    const wanted = normaliseName(beneficiaryAccountName);
    const matches = businesses.filter((business) => {
      const name = normaliseName(business.business_name);
      return name.length > 0 && (name === wanted || wanted.endsWith(` ${name}`) || wanted.startsWith(`${name} `));
    });
    if (matches.length === 1) {
      return {
        businessId: matches[0].business_id,
        method: "Auto: beneficiary account name",
        virtualAccountNumber: null
      };
    }
  }

  if (text?.trim()) {
    const haystack = ` ${normaliseName(withoutAddressesAndLinks(text))} `;
    const addresses = extractEmailAddresses(text);
    const matches = businesses.filter((business) => {
      if (isEmailAddress(business.business_name)) {
        return addresses.has(business.business_name.trim().toLowerCase());
      }
      const name = normaliseName(business.business_name);
      return name.length >= 8 && haystack.includes(` ${name} `);
    });
    if (matches.length === 1) {
      return {
        businessId: matches[0].business_id,
        method: "Auto: business name in email (check)",
        virtualAccountNumber: null
      };
    }
  }

  return null;
}
