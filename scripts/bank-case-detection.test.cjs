const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, modules = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, module: { exports }, require: (name) => modules[name] ?? {}, Set, Array, Number, RegExp, Date
  });
  return exports;
}

const detection = load("lib/bank-cases/detection.ts");
const constants = load("lib/constants/bank-cases.ts");
const status = load("lib/bank-cases/status.ts", { "@/lib/constants/bank-cases": constants });

const partners = [
  { partner_id: "p1", bank_name: "Access", email_domains: ["accessbankplc.com"], sender_emails: [], is_active: true },
  { partner_id: "p2", bank_name: "9PSB", email_domains: [], sender_emails: ["recalls@gmail.com"], is_active: true },
  { partner_id: "p3", bank_name: "Old", email_domains: ["oldbank.com"], sender_emails: [], is_active: false }
];

test("matches bank domains, subdomains and listed addresses only", () => {
  assert.equal(detection.findBankPartner("Ops@AccessBankPLC.com", partners).bank_name, "Access");
  assert.equal(detection.findBankPartner("x@mail.accessbankplc.com", partners).bank_name, "Access");
  assert.equal(detection.findBankPartner("recalls@gmail.com", partners).bank_name, "9PSB");
  assert.equal(detection.findBankPartner("someone@gmail.com", partners), null);
  assert.equal(detection.findBankPartner("x@notaccessbankplc.com", partners), null);
  assert.equal(detection.findBankPartner("x@oldbank.com", partners), null);
});

test("guesses the case type from the wording", () => {
  assert.equal(detection.guessBankCaseType("Fraudulent transfer report", "").caseType, "Fraud report");
  const duplicate = detection.guessBankCaseType("Duplicate credit", "");
  assert.equal(duplicate.caseType, "Erroneous transaction");
  assert.equal(duplicate.erroneousSubtype, "Duplicate credit");
  assert.equal(detection.guessBankCaseType("Request for recall of funds", "").caseType, "Recall");
});

test("extracts the NIP session ID and amount", () => {
  const body = "Session ID: 000013260101120000123456789012 Amount: NGN 150,000.50 to 0123456789";
  assert.equal(detection.extractSessionId(body), "000013260101120000123456789012");
  assert.equal(detection.extractAmount(body), 150000.5);
  assert.deepEqual(Array.from(detection.extractAccountNumbers(body)), ["0123456789"]);
});

test("status moves forward only, except between the two Awaiting states", () => {
  assert.equal(status.isAllowedBankCaseTransition("New", "Funds held"), true);
  assert.equal(status.isAllowedBankCaseTransition("Funds held", "Under review"), false);
  assert.equal(status.isAllowedBankCaseTransition("Awaiting bank", "Awaiting merchant"), true);
  assert.equal(status.isAllowedBankCaseTransition("Closed", "Resolved"), false);
  assert.deepEqual(Array.from(status.nextBankCaseStatuses("Resolved")), ["Closed"]);
});

const SESSION = "100033261208230409835280575943";
const OTHER_SESSION = "100004261213074810180609205135";

test("picks the case an email's session IDs belong to", () => {
  const ids = (subject, body) => Array.from(detection.extractSessionIds(subject, body));
  assert.deepEqual(ids("Re: recall", `'${SESSION}\n${SESSION} ${OTHER_SESSION}`), [SESSION, OTHER_SESSION]);
  assert.deepEqual(ids(`Re: ${SESSION}`, OTHER_SESSION), [SESSION]);
  assert.deepEqual(ids("Re: recall", "no id"), []);

  const first = { case_id: "BC-1", session_id: SESSION };
  const second = { case_id: "BC-2", session_id: OTHER_SESSION };
  const pick = detection.pickCaseForSessionIds;
  assert.equal(pick([SESSION, OTHER_SESSION], [first]), "BC-1");
  assert.equal(pick([SESSION, OTHER_SESSION], [second]), null);
  assert.equal(pick([SESSION, OTHER_SESSION], [first, second]), null);
  assert.equal(pick([SESSION], [first, { case_id: "BC-9", session_id: SESSION }]), "BC-1");
});

function fakeSupabase(tables, inserts = []) {
  return {
    inserts,
    from(table) {
      const filters = [];
      let inserted = null;
      const rows = () => inserted ? [inserted] : (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      const query = {
        select: () => query, not: () => query, order: () => query, limit: () => query, returns: () => query,
        eq: (column, value) => { filters.push((row) => row[column] === value); return query; },
        in: (column, values) => { filters.push((row) => values.includes(row[column])); return query; },
        range: () => query,
        insert: (row) => {
          inserted = { case_id: "BC-NEW", email_id: "E-NEW", ...row };
          inserts.push({ table, row });
          return query;
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: tables.failOn === table ? { message: "down" } : null }),
        single: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve) => resolve({ data: rows(), error: tables.failOn === table ? { message: "down" } : null })
      };
      return query;
    }
  };
}

const matcher = load("lib/bank-cases/business-match.ts", { "@/lib/bank-cases/detection": detection });
const businesses = [
  { business_id: "1213", business_name: "support@payscribe.co" },
  { business_id: "610", business_name: "Payscribe Business" },
  { business_id: "1323", business_name: "merchant@gmail.com" },
  { business_id: "7", business_name: "Example Stores" }
];

test("never links a case to Payscribe's own records or to words in addresses", async () => {
  const match = (text) => matcher.matchBusinessForCase(fakeSupabase({ businesses }), { text });
  assert.equal(await match("To: support@payscribe.co, Payscribe Business"), null);
  assert.equal(await match("see https://x.com/example-stores or example.stores@bank.com"), null);
  assert.equal((await match("cc support@payscribe.co for Example Stores")).businessId, "7");
  assert.equal((await match("customer Merchant@Gmail.com")).businessId, "1323");
});

function intake(tables) {
  const supabase = fakeSupabase({ bank_partners: [{ ...partners[0], default_reply_hours: null }], businesses, ...tables });
  const bank = load("lib/email/inbound-bank-case.ts", {
    "@/lib/bank-cases/detection": detection,
    "@/lib/bank-cases/business-match": matcher,
    "@/lib/supabase/admin": { createSupabaseAdminClient: () => supabase },
    "next/server": { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } }
  });
  const send = () => bank.processInboundBankEmail({
    provider: "google_apps_script", messageId: "m1", threadId: "t1", senderEmail: "ops@accessbankplc.com",
    senderName: null, to: "support@payscribe.co", subject: "Re: recall", bodyText: `Reminder\n${SESSION}`,
    bodyHtml: null, receivedAt: new Date(), headers: [], attachments: [], rawPayload: {}
  });
  return { send, inserts: supabase.inserts };
}

test("a reply joins the hand-entered case with the same session ID", async () => {
  const { send, inserts } = intake({ bank_cases: [{ case_id: "BC-00003", session_id: SESSION }] });
  const response = await send();
  assert.equal(response.body.bankCaseId, "BC-00003");
  assert.equal(response.body.newCase, false);
  assert.equal(inserts.some((entry) => entry.table === "bank_cases"), false);
  assert.equal(inserts.find((entry) => entry.table === "bank_case_emails").row.provider_thread_id, "t1");
});

test("an unknown transaction still opens a case, and a failed lookup does not", async () => {
  const fresh = intake({ bank_cases: [] });
  assert.equal((await fresh.send()).status, 201);
  const failing = intake({ bank_cases: [], failOn: "bank_cases" });
  assert.equal((await failing.send()).status, 500);
  assert.equal(failing.inserts.length, 0);
});
