const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');
const Sharing = require('../sharing.js');
const fixture = require('../fixtures/alex-morgan.json');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('FHIR fixture is a coherent synthetic R4 Bundle', () => {
  assert.equal(fixture.resourceType, 'Bundle');
  const fullUrls = fixture.entry.map(entry => entry.fullUrl);
  assert.equal(new Set(fullUrls).size, fullUrls.length);
  assert.ok(fixture.entry.every(entry => entry.resource && entry.resource.id));
  assert.equal(Core.displayName(fixture.entry[0].resource), 'Alex Morgan');
});

test('patient names handle absent lists and partial HumanName fields', () => {
  assert.equal(Core.displayName({}), 'Name not recorded');
  assert.equal(Core.displayName({name: [{}]}), 'Name not recorded');
  assert.equal(Core.displayName({name: [{given: ['Alex', 'R.']}]}), 'Alex R.');
});

test('date and quantity presentation retains source precision and units', () => {
  assert.equal(Core.ageFromDate('1972-05-14', new Date('2026-05-13T12:00:00Z')), 53);
  assert.equal(Core.ageFromDate('1972-05-14', new Date('2026-05-14T00:00:00Z')), 54);
  assert.equal(Core.quantityLabel({value: 128, unit: 'mmHg'}), '128 mmHg');
  assert.equal(Core.quantityLabel(null), 'Not recorded');
});

test('authorized patient filtering recognizes relative and absolute references', () => {
  assert.equal(Core.resourcePatientId({subject: {reference: 'Patient/alex-morgan'}}), 'alex-morgan');
  assert.equal(Core.resourcePatientId({patient: {reference: 'https://fhir.example/r4/Patient/alex-morgan/_history/4'}}), 'alex-morgan');
});

test('pagination follows every page and rejects resources for another patient', async () => {
  const seen = [];
  const result = await Core.collectSearchPages(async url => {
    seen.push(url);
    if (url.includes('page=2')) return {resourceType: 'Bundle', entry: [{resource: {resourceType: 'Condition', id: 'other', subject: {reference: 'Patient/other'}}}, {resource: {resourceType: 'Condition', id: 'mine', subject: {reference: 'Patient/alex-morgan'}}}]};
    return {resourceType: 'Bundle', entry: [{resource: {resourceType: 'Condition', id: 'first', subject: {reference: 'Patient/alex-morgan'}}}], link: [{relation: 'next', url: 'https://fhir.example/r4/Condition?page=2'}]};
  }, 'Condition?patient=alex-morgan', 'alex-morgan', 'https://fhir.example/r4');
  assert.equal(result.state, 'partial');
  assert.match(result.message, /outside the authorized patient context/);
  assert.equal(result.pages, 2);
  assert.deepEqual(result.records.map(resource => resource.id), ['first', 'mine']);
  assert.equal(seen.length, 2);
});

test('pagination failures after a page remain partial instead of empty', async () => {
  const result = await Core.collectSearchPages(async url => {
    if (url.includes('page=2')) throw new Error('network error');
    return {resourceType: 'Bundle', entry: [{resource: {resourceType: 'Observation', id: 'one'}}], link: [{relation: 'next', url: 'https://fhir.example/r4/Observation?page=2'}]};
  }, 'Observation?patient=alex-morgan', 'alex-morgan', 'https://fhir.example/r4');
  assert.equal(result.state, 'partial');
  assert.equal(result.count, 1);
});

test('cross-origin pagination URLs are rejected before an authorized request', async () => {
  let calls = 0;
  const result = await Core.collectSearchPages(async () => {
    calls++;
    return {resourceType: 'Bundle', entry: [], link: [{relation: 'next', url: 'https://attacker.example/steal'}]};
  }, 'Observation?patient=alex-morgan', 'alex-morgan', 'https://fhir.example/r4');
  assert.equal(result.state, 'partial');
  assert.match(result.message, /could not be retrieved/);
  assert.equal(calls, 1);
});

test('encounter selection keeps inpatient history out of the routine category', () => {
  const encounters = fixture.entry.filter(entry => entry.resource.resourceType === 'Encounter').map(entry => entry.resource);
  assert.deepEqual(encounters.map(Core.encounterIsSignificant), [true, false]);
});

test('procedure grouping uses an explicit source category and keeps unclassified procedures accessible', () => {
  const procedure = fixture.entry.find(entry => entry.resource.resourceType === 'Procedure').resource;
  assert.equal(Core.procedureIsSignificant(procedure, []), true);
  assert.equal(Core.procedureIsSignificant({id: 'routine', category: {text: 'routine clinic procedure'}}, []), false);
});

test('MedicationRequest is a prescription, while a stopped order is explicitly not current', () => {
  const requests = fixture.entry.filter(entry => entry.resource.resourceType === 'MedicationRequest').map(entry => entry.resource);
  assert.equal(Core.medicationLabel(requests[0]).provenance, 'Prescribed; use not confirmed');
  assert.match(Core.medicationLabel(requests[1]).provenance, /Not current/);
  const statement = fixture.entry.find(entry => entry.resource.resourceType === 'MedicationStatement').resource;
  assert.equal(Core.medicationLabel(statement).provenance, 'Patient-reported use');
  assert.equal(Core.conditionState(fixture.entry.find(entry => entry.resource.id === 'type-2-diabetes').resource), 'active');
});

test('document Bundle clones resources, resolves UUID references, and respects immunization exclusion', () => {
  const map = {};
  fixture.entry.forEach(({resource}) => {
    const key = ({Patient: 'patient', AllergyIntolerance: 'allergies', Condition: 'conditions', MedicationRequest: 'prescriptions', MedicationStatement: 'reportedMeds', Encounter: 'encounters', Procedure: 'procedures', Observation: 'observations', DiagnosticReport: 'reports', Immunization: 'immunizations'})[resource.resourceType];
    (map[key] ||= {state: 'ok', records: []});
    if (key !== 'patient') map[key].records.push(resource);
  });
  const patient = fixture.entry.find(entry => entry.resource.resourceType === 'Patient').resource;
  patient.identifier = [{system: 'private-id', value: 'SECRET-ID'}];
  patient.address = [{text: 'SECRET ADDRESS'}];
  patient.contact = [
    {relationship: [{text: 'General contact'}], name: {text: 'Do not share'}, telecom: [{system: 'phone', value: '111'}]},
    {relationship: [{text: 'Emergency contact'}], name: {text: 'Share this contact'}, telecom: [{system: 'phone', value: '222'}, {system: 'email', value: 'private@example.test'}]}
  ];
  let counter = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
  const original = JSON.stringify(fixture);
  const bundle = Sharing.createDocumentBundle({patient, generatedAt: '2026-12-14T12:00:00Z'}, map, {contact: null, note: '<verify>'}, {includeImmunizations: false}, uuid);
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
  assert.equal(bundle.entry[0].resource.resourceType, 'Composition');
  assert.equal(bundle.entry.some(entry => entry.resource.resourceType === 'Immunization'), false);
  const bundledPatient = bundle.entry.find(entry => entry.resource.resourceType === 'Patient').resource;
  assert.equal(bundledPatient.identifier, undefined);
  assert.equal(bundledPatient.address, undefined);
  assert.equal(bundledPatient.contact.length, 1);
  assert.equal(bundledPatient.contact[0].name.text, 'Share this contact');
  assert.deepEqual(bundledPatient.contact[0].telecom, [{system: 'phone', value: '222'}]);
  assert.doesNotMatch(JSON.stringify(bundle), /SECRET-ID|SECRET ADDRESS|Do not share|private@example\.test/);
  assert.equal(bundle.entry[0].resource.section.find(section => section.title === 'Immunizations').emptyReason.coding[0].code, 'withheld');
  assert.match(bundle.entry[0].resource.section.find(section => section.title === 'Patient-provided information').text.div, /&lt;verify&gt;/);
  assert.equal(JSON.stringify(fixture), original, 'source resources are not mutated');
});

test('a failed allergy retrieval is represented as unavailable in the shared document', () => {
  const patient = fixture.entry.find(entry => entry.resource.resourceType === 'Patient').resource;
  const resources = {allergies: {state: 'failed', records: [], count: 0}, conditions: {state: 'ok', records: []}};
  let counter = 0;
  const uuid = () => `10000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
  const bundle = Sharing.createDocumentBundle({patient, generatedAt: '2026-12-14T12:00:00Z'}, resources, {}, {includeImmunizations: true}, uuid);
  const allergySection = bundle.entry[0].resource.section.find(section => section.title === 'Allergies and intolerances');
  assert.equal(allergySection.emptyReason.coding[0].code, 'unavailable');
  assert.match(allergySection.text.div, /could not be fully retrieved/);
});

test('allergy wording does not convert an empty result into a negative finding', () => {
  assert.match(Core.allergySummary({state: 'ok'}, []), /does not confirm/);
  assert.match(Core.allergySummary({state: 'failed'}, []), /unavailable/);
  assert.match(Core.allergyEntryLabel({code: {text: 'No known allergies'}}), /Explicitly documented/);
});

test('empty, missing, and historical clinical data stays explicit', () => {
  const patient = {resourceType: 'Patient', id: 'empty-patient', name: [{text: 'Synthetic patient'}]};
  const emptyResources = {};
  ['conditions','allergies','prescriptions','reportedMeds','encounters','procedures','observations','reports','immunizations'].forEach(key => emptyResources[key] = {state: 'ok', records: [], count: 0});
  let counter = 0;
  const uuid = () => `20000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
  const bundle = Sharing.createDocumentBundle({patient, generatedAt: '2026-12-14T12:00:00Z'}, emptyResources, {}, {includeImmunizations: true}, uuid);
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
  assert.ok(bundle.entry[0].resource.section.every(section => section.emptyReason));
  const old = Core.finding({resourceType: 'Observation', code: {text: 'Example result'}, effectiveDateTime: '2013-02-01', valueQuantity: {value: 4, unit: 'mg/L'}});
  assert.equal(old.date, '2013-02-01');
  assert.equal(Core.conceptText({text: 'No known allergies'}), 'No known allergies');
  assert.throws(() => Sharing.createDocumentBundle({patient: {resourceType: 'Patient', id: 'missing-name', name: []}, generatedAt: '2026-12-14T12:00:00Z'}, emptyResources, {}, {includeImmunizations: true}, uuid), /IPS Patient profile requires a patient name/);
});

test('SMART Health Link parsing rejects malformed, unsupported, and expired links', () => {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const base = {url: 'https://api.example/shl/demo', key: 'A'.repeat(43), v: 1};
  const link = `https://app.example/viewer.html#shlink:/${encode(base)}`;
  assert.equal(Core.decodeShlink(link).url, base.url);
  assert.throws(() => Core.decodeShlink('https://app.example/viewer.html#broken'), /does not contain/);
  assert.throws(() => Core.decodeShlink('https://app.example/viewer.html#shlink:/abc'), /malformed/);
  assert.throws(() => Core.decodeShlink(`shlink:/${encode({...base, exp: 1})}`), /expired/);
  assert.throws(() => Core.decodeShlink(`shlink:/${encode({...base, v: 2})}`), /version/);
});

test('static pages include their relative assets and keep the viewer independent of SMART login', () => {
  const root = path.join(__dirname, '..');
  const patientHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const viewerHtml = fs.readFileSync(path.join(root, 'viewer.html'), 'utf8');
  const ids = [...patientHtml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'patient page ids are unique');
  assert.match(patientHtml, /id="approve-check"/);
  assert.match(patientHtml, /id="share"[^>]*disabled/);
  assert.match(patientHtml, /id="revoke-share"/);
  assert.match(viewerHtml, /meta name="referrer" content="no-referrer"/);
  assert.doesNotMatch(viewerHtml, /fhirclient|FHIR\.oauth2/);
  assert.doesNotMatch(viewerHtml, /<input|<textarea|<form/i);
  ['index.html','launch.html','launch/launch.html','health.html','viewer.html'].forEach(page => {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    [...html.matchAll(/(?:src|href)="((?:\.\.?\/)[^"#?]+)"/g)].forEach(match => {
      const asset = path.resolve(path.dirname(path.join(root, page)), match[1]);
      assert.ok(fs.existsSync(asset), `relative asset exists: ${page} -> ${match[1]}`);
    });
    [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach((match, index) => new vm.Script(match[1], {filename: `${page} inline script ${index + 1}`}));
  });
});
