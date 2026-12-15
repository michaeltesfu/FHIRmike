const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');
const Sharing = require('../sharing.js');

function ids() { let n = 0; return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`; }
function patient(extra = {}) { return { resourceType: 'Patient', id: 'p1', name: [{use: 'official', given: ['Ari'], family: 'Patient'}], birthDate: '1980-02-03', gender: 'female', identifier: [{system: 'urn:mrn', value: 'MRN-SECRET', type: {coding: [{system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'MR'}]}, assigner: {display: 'North Hospital'}}], address: [{text: 'PRIVATE ADDRESS'}], ...extra }; }
function make(resources = [], choices = {}, additions = {}, states = {}) {
  const map = {};
  for (const [type, key] of Object.entries(Sharing.TYPE_KEYS)) map[key] = {state: states[key] || 'ok', records: resources.filter(r => r.resourceType === type)};
  const bundle = Sharing.createDocumentBundle({patient: patient(), generatedAt: '2026-12-14T12:00:00Z', serverUrl: 'https://fhir.example/r4'}, map, additions, choices, ids());
  return {bundle, map};
}
function all(bundle, type) { return bundle.entry.map(e => e.resource).filter(r => r.resourceType === type); }
function shared(bundle, type) { return all(bundle, type)[0]; }

test('source resources are immutable and the projection is a distinct object graph', () => {
  const source = {resourceType: 'Observation', id: 'o1', status: 'final', code: {text: 'Potassium'}, subject: {reference: 'Patient/p1'}, valueQuantity: {value: 4.1, unit: 'mmol/L'}};
  const original = JSON.stringify(source); const {bundle} = make([source]);
  assert.equal(JSON.stringify(source), original);
  assert.notEqual(shared(bundle, 'Observation'), source);
});
test('shared report includes significant and potentially relevant encounters but omits routine encounters with a notice', () => {
  const significant = {resourceType: 'Encounter', id: 'e-emergency', status: 'finished', class: {code: 'EMER', display: 'Emergency'}, subject: {reference: 'Patient/p1'}};
  const potential = {resourceType: 'Encounter', id: 'e-reason', status: 'finished', class: {code: 'AMB', display: 'Ambulatory'}, reasonCode: [{text: 'Chest discomfort'}], subject: {reference: 'Patient/p1'}};
  const routine = {resourceType: 'Encounter', id: 'e-routine', status: 'finished', class: {code: 'AMB', display: 'Ambulatory'}, type: [{text: 'Routine follow-up'}], subject: {reference: 'Patient/p1'}};
  const sourceSnapshot = JSON.stringify([significant, potential, routine]);
  const {bundle} = make([significant, potential, routine]);
  const included = all(bundle, 'Encounter');
  assert.equal(included.length, 2);
  assert.ok(included.some(r => r.class && r.class.code === 'EMER'));
  assert.ok(included.some(r => r.reasonCode && r.reasonCode[0].text === 'Chest discomfort'));
  assert.doesNotMatch(JSON.stringify(bundle), /Routine follow-up|e-routine/);
  assert.equal(JSON.stringify([significant, potential, routine]), sourceSnapshot);
  const composition = shared(bundle, 'Composition');
  const omitted = composition.section.find(section => section.title === 'Other retrieved encounters not included');
  assert.match(omitted.text.div, /1 retrieved routine encounter/);
  assert.match(omitted.text.div, /Source FHIR records were not changed/);
  assert.equal(composition.section.find(section => section.title === 'Significant and potentially relevant encounters').entry.length, 2);
});
test('Patient keeps name, DOB and gender but excludes identifiers and addresses by default', () => {
  const {bundle} = make(); const p = shared(bundle, 'Patient');
  assert.equal(Core.displayName(p), 'Ari Patient'); assert.equal(p.birthDate, '1980-02-03'); assert.equal(p.gender, 'female');
  assert.equal(p.identifier, undefined); assert.equal(p.address, undefined);
});
test('source MRN appears only after explicit opt-in and retains issuing source', () => {
  const {bundle} = make([], {includeMrn: true}); const p = shared(bundle, 'Patient');
  assert.equal(p.identifier[0].value, 'MRN-SECRET'); assert.equal(p.identifier[0].assigner.display, 'North Hospital');
  const noIssuer = patient({identifier: [{system: 'urn:mrn', value: 'X', type: {coding: [{system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'MR'}]}}]});
  const map = {}; for (const key of Object.values(Sharing.TYPE_KEYS)) map[key] = {state: 'ok', records: []};
  const b = Sharing.createDocumentBundle({patient: noIssuer, generatedAt: '2026-12-14'}, map, {}, {includeMrn: true}, ids());
  assert.equal(shared(b, 'Patient').identifier, undefined);
});
test('only coded emergency contacts or patient-confirmed ambiguous contacts are included', () => {
  const p = patient({contact: [
    {relationship: [{coding: [{system: 'http://terminology.hl7.org/CodeSystem/v2-0131', code: 'C', display: 'Emergency Contact'}]}], name: {text: 'Coded Contact'}, telecom: [{system: 'phone', value: '222'}]},
    {relationship: [{text: 'Friend'}], name: {text: 'Ordinary Friend'}, telecom: [{system: 'phone', value: '333'}]}
  ]});
  const map = {}; for (const key of Object.values(Sharing.TYPE_KEYS)) map[key] = {state: 'ok', records: []};
  const selected = 'Patient.contact/p1#1';
  const bundle = Sharing.createDocumentBundle({patient: p, generatedAt: '2026-12-14'}, map, {}, {confirmedContacts: [selected]}, ids());
  const contacts = shared(bundle, 'Patient').contact;
  assert.deepEqual(contacts.map(c => c.name.text), ['Coded Contact', 'Ordinary Friend']);
  assert.match(JSON.stringify(bundle.entry[0].resource.section), /Clinical record.*Patient-confirmed/);
  const ordinary = JSON.stringify(bundle).match(/Ordinary Friend/);
  assert.ok(ordinary);
  const {bundle: excluded} = make([{resourceType: 'RelatedPerson', id: 'rp', active: true, patient: {reference: 'Patient/p1'}, relationship: [{text: 'Friend'}], name: [{text: 'Unconfirmed'}]}]);
  assert.equal(all(excluded, 'RelatedPerson').length, 0);
});
test('standard Next-of-Kin relationship code is recognized and source versus patient confirmation is disclosed', () => {
  assert.equal(Sharing.isExplicitContact({coding: [{system: 'http://terminology.hl7.org/CodeSystem/v3-RoleCode', code: 'NOK'}]}), true);
  const {bundle} = make([{resourceType: 'RelatedPerson', id: 'rp', active: true, patient: {reference: 'Patient/p1'}, relationship: [{text: 'Spouse'}], name: [{text: 'Sam'}], telecom: [{system: 'phone', value: '555'}]}], {confirmedContacts: ['RelatedPerson/rp#0']});
  assert.equal(all(bundle, 'RelatedPerson').length, 1);
  assert.match(shared(bundle, 'Composition').section.find(s => s.title === 'Emergency contact').text.div, /Patient-confirmed/);
});
test('non-eligible inactive contacts are not included, even if source-listed', () => {
  const {bundle} = make([{resourceType: 'RelatedPerson', id: 'rp', active: false, patient: {reference: 'Patient/p1'}, relationship: [{text: 'Emergency contact'}], name: [{text: 'Inactive'}]}]);
  assert.equal(all(bundle, 'RelatedPerson').length, 0);
});
test('sensitive unreviewed extensions and unsupported attachments are not copied and are disclosed', () => {
  const {bundle} = make([
    {resourceType: 'Condition', id: 'c', subject: {reference: 'Patient/p1'}, code: {text: 'Asthma'}, extension: [{url: 'urn:private', valueString: 'SENSITIVE EXT'}]},
    {resourceType: 'DiagnosticReport', id: 'd', subject: {reference: 'Patient/p1'}, status: 'final', code: {text: 'Scan'}, conclusion: 'Reviewed summary', presentedForm: [{contentType: 'application/pdf', data: 'BASE64SECRET'}]}
  ]);
  assert.doesNotMatch(JSON.stringify(bundle), /SENSITIVE EXT|BASE64SECRET/);
  const scope = shared(bundle, 'Composition').section.find(s => s.title === 'Sharing scope and omissions').text.div;
  assert.match(scope, /extension data/); assert.match(scope, /attachment that was not included/); assert.match(scope, /outside the reviewed sharing allowlist/);
});
test('attachment without reviewable structured results blocks sharing', () => {
  const map = {}; for (const key of Object.values(Sharing.TYPE_KEYS)) map[key] = {state: 'ok', records: []};
  map.reports.records = [{resourceType: 'DiagnosticReport', id: 'd', subject: {reference: 'Patient/p1'}, status: 'final', code: {text: 'Scan'}, presentedForm: [{contentType: 'application/pdf', data: 'SECRET'}]}];
  assert.throws(() => Sharing.createDocumentBundle({patient: patient(), generatedAt: '2026-12-14'}, map, {}, {}, ids()), /omission could make the report misleading/);
});
test('restricted, very-restricted, and unknown security labels exclude only that resource with a visible notice', () => {
  for (const [id, label] of [
    ['restricted', {coding: [{system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality', code: 'R'}]}],
    ['very-restricted', {coding: [{system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality', code: 'V'}]}],
    ['unknown', {coding: [{system: 'urn:unknown', code: 'X'}]}]
  ]) {
    const {bundle} = make([
      {resourceType: 'Condition', id, subject: {reference: 'Patient/p1'}, code: {text: 'Private condition'}, meta: {security: [label]}},
      {resourceType: 'Condition', id: 'safe-condition', subject: {reference: 'Patient/p1'}, code: {text: 'Asthma'}}
    ]);
    assert.equal(all(bundle, 'Condition').length, 1);
    assert.equal(shared(bundle, 'Condition').code.text, 'Asthma');
    assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
    assert.match(shared(bundle, 'Composition').section.find(s => s.title === 'Sharing scope and omissions').text.div, /Condition was excluded.*(?:security|confidentiality) label/);
  }
});
test('an essential result dependency on a security-excluded resource blocks the entire share', () => {
  assert.throws(() => make([
    {resourceType: 'Observation', id: 'restricted-result', subject: {reference: 'Patient/p1'}, status: 'final', code: {text: 'Sensitive result'}, meta: {security: [{coding: [{system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality', code: 'R'}]}]}},
    {resourceType: 'DiagnosticReport', id: 'report', subject: {reference: 'Patient/p1'}, status: 'final', code: {text: 'Lab report'}, result: [{reference: 'Observation/restricted-result'}]}
  ]), /Excluding a restricted or unknown-security resource leaves a required clinical dependency unresolved/);
});
test('modifier extensions retain their existing fail-closed behavior', () => {
  const map = {}; for (const key of Object.values(Sharing.TYPE_KEYS)) map[key] = {state: 'ok', records: []};
  map.conditions.records = [{resourceType: 'Condition', id: 'c', subject: {reference: 'Patient/p1'}, modifierExtension: [{url: 'urn:unknown', valueBoolean: true}]}];
  assert.throws(() => Sharing.createDocumentBundle({patient: patient(), generatedAt: '2026-12-14'}, map, {}, {}, ids()), /blocked by a privacy\/security review requirement/);
});
test('clinically meaningful medication, allergy, condition and observation fields survive projection', () => {
  const resources = [
    {resourceType: 'MedicationRequest', id: 'm', status: 'active', intent: 'order', subject: {reference: 'Patient/p1'}, medicationCodeableConcept: {coding: [{system: 'urn:rx', code: 'r1', display: 'Rescue inhaler'}]}, authoredOn: '2025-01-02', dosageInstruction: [{text: 'Use as needed'}]},
    {resourceType: 'AllergyIntolerance', id: 'a', patient: {reference: 'Patient/p1'}, code: {text: 'Peanut'}, criticality: 'high', reaction: [{manifestation: [{text: 'Anaphylaxis'}]}]},
    {resourceType: 'Condition', id: 'c', subject: {reference: 'Patient/p1'}, code: {text: 'Asthma'}, clinicalStatus: {text: 'active'}, onsetDateTime: '2019-01-01'},
    {resourceType: 'Observation', id: 'o', subject: {reference: 'Patient/p1'}, status: 'final', code: {text: 'Oxygen saturation'}, valueQuantity: {value: 96, unit: '%'}, effectiveDateTime: '2026-01-01'}
  ];
  const {bundle} = make(resources);
  assert.equal(shared(bundle, 'MedicationRequest').dosageInstruction[0].text, 'Use as needed');
  assert.equal(shared(bundle, 'AllergyIntolerance').reaction[0].manifestation[0].text, 'Anaphylaxis');
  assert.equal(shared(bundle, 'Condition').code.text, 'Asthma');
  assert.equal(shared(bundle, 'Observation').valueQuantity.value, 96);
});
test('all primary resource IDs are replaced and retained internal references resolve', () => {
  const resources = [
    {resourceType: 'Encounter', id: 'e1', status: 'finished', class: {code: 'EMER'}, subject: {reference: 'Patient/p1'}},
    {resourceType: 'Condition', id: 'c1', subject: {reference: 'Patient/p1'}, encounter: {reference: 'Encounter/e1'}, code: {text: 'Asthma'}}
  ];
  const {bundle} = make(resources);
  assert.notEqual(shared(bundle, 'Patient').id, 'p1'); assert.notEqual(shared(bundle, 'Condition').id, 'c1');
  assert.equal(shared(bundle, 'Condition').encounter.reference, `urn:uuid:${shared(bundle, 'Encounter').id}`);
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
});
test('contained resource IDs and #references remain intact and valid', () => {
  const {bundle} = make([{resourceType: 'MedicationRequest', id: 'm1', status: 'active', subject: {reference: 'Patient/p1'}, medicationReference: {reference: '#med1'}, contained: [{resourceType: 'Medication', id: 'med1', code: {text: 'Rescue medicine'}}]}]);
  const m = shared(bundle, 'MedicationRequest');
  assert.equal(m.medicationReference.reference, '#med1'); assert.equal(m.contained[0].id, 'med1');
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
});
test('missing optional practitioner/organization references do not block and are disclosed', () => {
  const {bundle} = make([{resourceType: 'Procedure', id: 'pr', status: 'completed', subject: {reference: 'Patient/p1'}, code: {text: 'Procedure'}, performer: [{actor: {reference: 'Organization/not-in-report', display: 'Clinic'}}]}]);
  assert.equal(all(bundle, 'Procedure').length, 1);
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
  assert.match(shared(bundle, 'Composition').section.find(s => s.title === 'Sharing scope and omissions').text.div, /outside the reviewed sharing allowlist/);
});
test('missing essential subject and medication dependencies are safely excluded', () => {
  const {bundle} = make([
    {resourceType: 'Observation', id: 'bad-o', status: 'final', subject: {reference: 'Patient/missing'}, code: {text: 'unsafe observation'}, valueQuantity: {value: 1, unit: 'x'}},
    {resourceType: 'MedicationRequest', id: 'bad-m', status: 'active', subject: {reference: 'Patient/p1'}, medicationReference: {reference: 'Medication/missing'}}
  ]);
  assert.equal(all(bundle, 'Observation').length, 0); assert.equal(all(bundle, 'MedicationRequest').length, 0);
  assert.match(shared(bundle, 'Composition').section.find(s => s.title === 'Sharing scope and omissions').text.div, /Required clinical dependency/);
});
test('identifier-only patient references do not silently survive projection', () => {
  const {bundle} = make([{resourceType: 'Condition', id: 'c', subject: {identifier: {system: 'urn:patient', value: 'SECRET'}, display: 'Some Patient'}, code: {text: 'Asthma'}}]);
  assert.equal(all(bundle, 'Condition').length, 0);
  assert.doesNotMatch(JSON.stringify(bundle), /SECRET/);
});
test('preview model is derived from the exact bundle and approval invalidates after any projection change', () => {
  const {bundle} = make([{resourceType: 'Condition', id: 'c', subject: {reference: 'Patient/p1'}, code: {text: 'Asthma'}}]);
  const preview = Sharing.viewModel(bundle, {});
  assert.deepEqual(preview.patient, shared(bundle, 'Patient'));
  assert.deepEqual(preview.resources.conditions.records, all(bundle, 'Condition'));
  const approved = Sharing.approvalSnapshot(bundle);
  assert.equal(Sharing.approvalMatches(approved, bundle), true);
  const changed = JSON.parse(JSON.stringify(bundle)); changed.entry.find(e => e.resource.resourceType === 'Condition').resource.code.text = 'Changed';
  assert.equal(Sharing.approvalMatches(approved, changed), false);
});
test('preview IDs remain stable for an unchanged report and readable detail values match the bundle', () => {
  const source = [{resourceType: 'Observation', id: 'o', subject: {reference: 'Patient/p1'}, status: 'final', code: {text: 'Oxygen saturation'}, valueQuantity: {value: 97, unit: '%'}}];
  const makeStable = () => { const stable = new Map(); return key => { if (!stable.has(key)) stable.set(key, `00000000-0000-4000-8000-${String(stable.size + 1).padStart(12, '0')}`); return stable.get(key); }; };
  const map = {}; for (const key of Object.values(Sharing.TYPE_KEYS)) map[key] = {state: 'ok', records: source.filter(r => Sharing.TYPE_KEYS[r.resourceType] === key)};
  const report = {patient: patient(), generatedAt: '2026-12-14'}; const stable = makeStable();
  const one = Sharing.createDocumentBundle(report, map, {}, {}, stable);
  const two = Sharing.createDocumentBundle(report, map, {}, {}, stable);
  assert.equal(Sharing.approvalSnapshot(one), Sharing.approvalSnapshot(two));
  assert.ok(Sharing.readableDetails(shared(one, 'Observation')).some(item => item.value === '97 %'));
});
test('narrative is escaped, visible in preview, and patient additions stay distinguished', () => {
  const note = '<check dosage>';
  const {bundle} = make([{resourceType: 'Condition', id: 'c', subject: {reference: 'Patient/p1'}, code: {text: 'Asthma'}, note: [{text: note}]}], {}, {note: 'May be inaccurate'});
  const comp = shared(bundle, 'Composition');
  const noteDiv = comp.section.find(s => s.title === 'Clinical notes included').text.div;
  assert.match(noteDiv, /&lt;check dosage&gt;/);
  assert.match(comp.section.find(s => s.title === 'Patient-provided information').text.div, /Patient-provided/);
  const preview = Sharing.viewModel(bundle, {});
  assert.deepEqual(preview.composition, comp);
});
test('eligible FHIR labels are retained while unknown source identifiers are excluded', () => {
  const {bundle} = make([{resourceType: 'Condition', id: 'c', identifier: [{system: 'private', value: 'INTERNAL'}], meta: {security: [{coding: [{system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality', code: 'N'}]}]}, subject: {reference: 'Patient/p1'}, code: {text: 'Asthma'}}]);
  const c = shared(bundle, 'Condition');
  assert.equal(c.identifier, undefined); assert.equal(c.meta.security[0].coding[0].code, 'N');
  assert.doesNotMatch(JSON.stringify(bundle), /INTERNAL/);
});
