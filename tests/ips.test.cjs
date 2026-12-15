const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('../fixtures/alex-morgan.json');
require('../core.js');
const Sharing = require('../sharing.js');

function build(states = {}, includeFixtureRecords = true, patientOverride = null) {
  const resources = Object.fromEntries(Object.values(Sharing.TYPE_KEYS).map(key => [key, {state: states[key] || 'ok', records: []}]));
  const patient = patientOverride || fixture.entry.find(entry => entry.resource.resourceType === 'Patient').resource;
  for (const {resource} of includeFixtureRecords ? fixture.entry : []) {
    const key = Sharing.TYPE_KEYS[resource.resourceType];
    if (key) resources[key].records.push(resource);
  }
  let n = 0;
  return Sharing.createDocumentBundle(
    {patient, generatedAt: '2026-12-14T12:00:00Z'}, resources, {}, {includeImmunizations: true},
    () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
  );
}

function entries(bundle, type) { return bundle.entry.filter(entry => entry.resource.resourceType === type); }

test('IPS document has R4 document structure, profile declarations, timestamps and UUID references', () => {
  const bundle = build();
  const composition = bundle.entry[0].resource;
  assert.equal(bundle.resourceType, 'Bundle');
  assert.equal(bundle.type, 'document');
  assert.equal(bundle.timestamp, '2026-12-14T12:00:00Z');
  assert.deepEqual(bundle.meta.profile, ['http://hl7.org/fhir/uv/ips/StructureDefinition/Bundle-uv-ips|2.0.1']);
  assert.equal(composition.resourceType, 'Composition');
  assert.deepEqual(composition.meta.profile, ['http://hl7.org/fhir/uv/ips/StructureDefinition/Composition-uv-ips|2.0.1']);
  assert.equal(composition.title, 'International Patient Summary');
  assert.ok(composition.text.div.includes('International Patient Summary'));
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
});

test('required IPS sections use standard LOINC codes and every section has visible narrative', () => {
  const bundle = build();
  const composition = bundle.entry[0].resource;
  const required = new Map([['11450-4', 'Problems'], ['48765-2', 'Allergies and intolerances'], ['10160-0', 'Medication summary']]);
  for (const [code, title] of required) {
    const section = composition.section.find(item => item.code.coding?.some(coding => coding.code === code));
    assert.ok(section, `required section ${title} exists`);
    assert.ok(section.text?.div.includes('<p>'), `${title} includes narrative`);
    assert.ok(section.entry?.length, `${title} contains the fixture's clinical records`);
  }
  for (const section of composition.section) assert.ok(section.text?.status === 'generated' && section.text.div, `${section.title} has a generated narrative`);
  assert.equal(composition.section.find(item => item.code.coding?.some(coding => coding.code === '11450-4')).code.coding[0].display, 'Problem list - Reported');
  assert.equal(composition.section.find(item => item.code.coding?.some(coding => coding.code === '48765-2')).code.coding[0].display, 'Allergies and adverse reactions Document');
});

test('Encounter references use an open custom section, not the IPS past-problem section', () => {
  const bundle = build();
  const sections = bundle.entry[0].resource.section;
  const encounterSection = sections.find(section => section.title === 'Significant and potentially relevant encounters');
  assert.ok(encounterSection?.entry?.length);
  assert.equal(encounterSection.code.text, 'Significant and potentially relevant encounters');
  assert.ok(encounterSection.entry.every(ref => bundle.entry.find(entry => entry.fullUrl === ref.reference)?.resource.resourceType === 'Encounter'));
  assert.equal(sections.some(section => section.code.coding?.some(coding => coding.code === '11348-0') && section.entry?.some(ref => bundle.entry.find(entry => entry.fullUrl === ref.reference)?.resource.resourceType === 'Encounter')), false);
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
});

test('Vital-sign Observations never enter the IPS Bundle and are disclosed in omissions', () => {
  const bundle = build();
  assert.ok(entries(bundle, 'Observation').every(entry => !entry.resource.category?.some(category => category.coding?.some(coding => coding.code === 'vital-signs'))));
  assert.doesNotMatch(JSON.stringify(bundle), /blood-pressure|Blood pressure panel/);
  assert.match(bundle.entry[0].resource.section.find(section => section.title === 'Sharing scope and omissions').text.div, /vital-sign Observation.*excluded/i);
});

test('empty and failed clinical sections state uncertainty without implying absence or no known allergies', () => {
  const bundle = build({allergies: 'failed', conditions: 'ok', prescriptions: 'ok', reportedMeds: 'ok'}, false);
  const composition = bundle.entry[0].resource;
  const allergy = composition.section.find(section => section.code.coding?.some(coding => coding.code === '48765-2'));
  assert.equal(allergy.emptyReason.coding[0].code, 'unavailable');
  assert.match(allergy.text.div, /could not be fully retrieved/i);
  assert.doesNotMatch(allergy.text.div, /no known allergies/i);
  const problems = composition.section.find(section => section.code.coding?.some(coding => coding.code === '11450-4'));
  assert.equal(problems.emptyReason.coding[0].code, 'unavailable');
  assert.match(problems.text.div, /does not confirm that no relevant information exists/i);
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
});

test('privacy filtering remains in place in IPS output', () => {
  const bundle = build();
  const patient = entries(bundle, 'Patient')[0].resource;
  assert.ok(patient.name?.length);
  assert.equal(patient.birthDate, '1972-05-14');
  assert.equal(patient.identifier, undefined);
  assert.equal(patient.address, undefined);
  assert.doesNotMatch(JSON.stringify(bundle), /MRN|secret address/i);
});

test('known terminology display corrections retain source wording and leave source resources unchanged', () => {
  const original = JSON.stringify(fixture);
  const bundle = build();
  const allergy = entries(bundle, 'AllergyIntolerance')[0].resource.code;
  const vaccine = entries(bundle, 'Immunization')[0].resource.vaccineCode;
  assert.equal(allergy.coding[0].display, 'penicillin G');
  assert.equal(allergy.text, 'Penicillin');
  assert.equal(vaccine.coding[0].display, 'Influenza, split virus, trivalent, PF');
  assert.equal(vaccine.text, 'Influenza, seasonal');
  assert.equal(JSON.stringify(fixture), original);
  assert.match(bundle.entry[0].resource.section.find(section => section.title === 'Sharing scope and omissions').text.div, /terminology display was normalized/);
});

test('missing patient name blocks an IPS share instead of fabricating identity data', () => {
  const patient = structuredClone(fixture.entry.find(entry => entry.resource.resourceType === 'Patient').resource);
  delete patient.name;
  assert.throws(() => build({}, false, patient), /IPS Patient profile requires a patient name/);
  assert.equal(patient.name, undefined);
});
