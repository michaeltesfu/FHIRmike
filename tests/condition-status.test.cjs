const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../core.js");
const Sharing = require("../sharing.js");

const system = "http://terminology.hl7.org/CodeSystem/condition-clinical";
function condition(code, extra = {}) {
  return {
    resourceType: "Condition", id: "demo-condition",
    code: { text: "Synthetic condition" },
    clinicalStatus: { coding: [{ system, code }] },
    ...extra
  };
}

test("FHIR clinical-status codes distinguish current and historical conditions", () => {
  for (const code of ["active", "recurrence", "relapse"]) {
    assert.equal(Core.conditionState(condition(code)), "active", code);
  }
  for (const code of ["inactive", "remission", "resolved"]) {
    assert.equal(Core.conditionState(condition(code)), "historical", code);
  }
  assert.equal(Core.conditionState(condition("active", {
    clinicalStatus: { coding: [{ code: "active" }] }
  })), "active");
});

test("missing, unrecognized and conflicting statuses remain unclassified", () => {
  const statuses = [
    undefined, {}, { text: "active" }, { coding: [] },
    { coding: [{ system, code: "not-active" }] },
    { coding: [{ system, code: "Active" }] },
    { coding: [{ system: "https://example.test/other", code: "active" }] },
    { coding: [{ system, code: "active" }, { system, code: "inactive" }] },
    { coding: [{ system, code: "active" }], text: "Inactive" },
    { coding: [{ system, code: "active" }], text: "Not active" },
    { coding: [{ system, code: "active", display: "Uncertain" }] },
    { coding: [{ system, code: "resolved", display: "Active" }] },
    { coding: [{ system, code: "recurrence" }, { system, code: "relapse" }] }
  ];
  for (const clinicalStatus of statuses) {
    assert.equal(Core.conditionState(condition("active", { clinicalStatus })), "unclassified",
      JSON.stringify(clinicalStatus));
  }
  assert.equal(Core.conditionState(null), "unclassified");
});

test("classification preserves source status and does not mutate conditions", () => {
  const resource = condition("inactive");
  const original = JSON.stringify(resource);
  assert.equal(Core.conditionState(resource), "historical");
  assert.equal(JSON.stringify(resource), original);
  const encounter = { class: { code: "AMB" }, diagnosis: [{ condition: { reference: "Condition/demo-condition" } }] };
  const result = Core.encounterClassification(encounter, [resource]);
  assert.ok(!result.indicators.includes("linked to an active recorded condition"));
});

test("clinical document retains statuses and marks uncertain classification", () => {
  const patient = { resourceType: "Patient", id: "demo", name: [{ given: ["Demo"], family: "Patient" }] };
  const conditions = [
    condition("inactive"),
    condition("active", { id: "uncertain", clinicalStatus: {
      coding: [{ system, code: "active" }, { system, code: "inactive" }]
    } })
  ].map(r => ({ ...r, subject: { reference: "Patient/demo" } }));
  const before = JSON.stringify(conditions);
  const resources = Object.fromEntries(Object.values(Sharing.TYPE_KEYS).map(key => [key, { state: "ok", records: [] }]));
  resources.conditions.records = conditions;
  let n = 0;
  const bundle = Sharing.createDocumentBundle(
    { patient, generatedAt: "2026-12-19T12:00:00Z" }, resources, {}, {},
    () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`
  );
  const included = bundle.entry.filter(e => e.resource.resourceType === "Condition").map(e => e.resource);
  assert.equal(included.length, 2);
  assert.deepEqual(included.map(Core.conditionState).sort(), ["historical", "unclassified"]);
  const composition = bundle.entry.find(e => e.resource.resourceType === "Composition").resource;
  const problems = composition.section.find(s => s.title === "Problems");
  assert.match(problems.text.div, /inactive/);
  assert.match(problems.text.div, /Clinical status classification: uncertain/);
  assert.equal(JSON.stringify(conditions), before);
});
