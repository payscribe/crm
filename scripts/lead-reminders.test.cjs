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
  vm.runInNewContext(compiled, { exports, module: { exports }, require: (name) => modules[name] ?? {} });
  return exports;
}

const { buildLeadAutomationEvents } = load("lib/automations/lead-events.ts", {
  "@/lib/leads/status": load("lib/leads/status.ts"),
  "@/lib/notifications/ticket-messages": { slackFieldTable: (title) => title, withSlackMentions: (text) => text }
});

// Overdue, Hot, and New without contact: every reminder rule applies.
const lead = {
  lead_id: "PS-1", full_name: "Test", business_name: null, product_interest: [], assigned_to: "u1",
  stage: "New", status: "Hot", next_followup_date: "2026-01-01", last_contact_date: null,
  created_at: "2026-01-01T00:00:00Z"
};
const rules = (changes) => Array.from(
  buildLeadAutomationEvents({ leads: [{ ...lead, ...changes }], staffMembers: [] }), (event) => event.rule_key
);

test("an active lead gets every reminder that applies", () => {
  assert.deepEqual(rules({}), ["lead_follow_up_due", "lead_status_hot", "lead_new_stage_no_contact_48h"]);
  assert.deepEqual(rules({ next_followup_date: null }), ["lead_status_hot", "lead_new_stage_no_contact_48h"]);
});

test("a closed lead gets no reminders, whichever field closed it", () => {
  assert.deepEqual(rules({ stage: "Closed Lost" }), []);
  assert.deepEqual(rules({ stage: "Converted" }), []);
  assert.deepEqual(rules({ status: "Closed Lost" }), []);
  assert.deepEqual(rules({ status: "Closed Won" }), []);
});
