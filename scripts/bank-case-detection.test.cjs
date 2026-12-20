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
    exports, module: { exports }, require: (name) => modules[name] ?? {}, Set, Array, Number, RegExp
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
