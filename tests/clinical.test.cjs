const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');

test('medication categories separate active, discontinued, and patient-reported records without asserting use', () => {
  const active = Core.medicationSummary({resourceType: 'MedicationRequest', status: 'active', medicationCodeableConcept: {text: 'Albuterol'}});
  const stopped = Core.medicationSummary({resourceType: 'MedicationRequest', status: 'stopped', medicationCodeableConcept: {text: 'Old medicine'}});
  const reported = Core.medicationSummary({resourceType: 'MedicationStatement', status: 'active', informationSource: {reference: 'urn:uuid:patient'}, medicationCodeableConcept: {text: 'Metformin'}}, 'urn:uuid:patient');
  assert.equal(active.category, 'Active prescriptions');
  assert.equal(active.provenance, 'Prescribed; use not confirmed');
  assert.equal(stopped.category, 'Discontinued prescriptions');
  assert.match(stopped.provenance, /Not current/);
  assert.equal(reported.category, 'Patient-reported medications');
  assert.equal(reported.provenance, 'Patient-reported use');
});

test('medication summary shows documented dose, route, frequency, and dates', () => {
  const summary = Core.medicationSummary({
    resourceType: 'MedicationRequest', status: 'active', authoredOn: '2026-01-01',
    medicationCodeableConcept: {text: 'Example medicine'},
    dosageInstruction: [{doseAndRate: [{doseQuantity: {value: 2, unit: 'tablet'}}], route: {text: 'oral'}, timing: {repeat: {frequency: 2, period: 1, periodUnit: 'd'}}}],
    dispenseRequest: {validityPeriod: {start: '2026-01-01', end: '2026-02-01'}}
  });
  assert.equal(summary.dose, '2 tablet');
  assert.equal(summary.route, 'oral');
  assert.equal(summary.frequency, '2 time(s) per 1 d');
  assert.match(summary.dates.join(' '), /Ordered/);
  assert.match(summary.dates.join(' '), /Prescription starts/);
  assert.match(summary.dates.join(' '), /Prescription ends/);
});

test('missing medication details and uncertain reporters are explicitly identified', () => {
  const missing = Core.medicationSummary({resourceType: 'MedicationStatement', status: 'unknown', medicationCodeableConcept: {text: 'Unknown source medicine'}});
  assert.equal(missing.category, 'Medication statements · reporter uncertain');
  assert.match(missing.missing.join('; '), /dosage not recorded/);
  assert.match(missing.missing.join('; '), /route not recorded/);
  assert.match(missing.missing.join('; '), /frequency not recorded/);
  assert.match(missing.missing.join('; '), /medication dates not recorded/);
  assert.match(missing.missing.join('; '), /reporter not recorded/);
});

test('medication name resolves from a contained Medication reference', () => {
  const summary = Core.medicationSummary({resourceType: 'MedicationRequest', status: 'active', medicationReference: {reference: '#med'}, contained: [{resourceType: 'Medication', id: 'med', code: {text: 'Contained medicine'}}]});
  assert.equal(summary.name, 'Contained medicine');
});

test('encounter classification uses explicit emergency, inpatient, and acute documentation only', () => {
  const emergency = {class: {system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'EMER'}};
  const inpatient = {class: {system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'IMP'}};
  const acute = {type: [{text: 'Acute medical event'}]};
  const routine = {class: {code: 'AMB', display: 'Ambulatory'}, type: [{text: 'Routine follow-up'}]};
  const ambiguous = {class: {display: 'Hospital clinic'} };
  assert.equal(Core.encounterSignificance(emergency), 'Emergency visit');
  assert.equal(Core.encounterSignificance(inpatient), 'Hospitalization');
  assert.equal(Core.encounterSignificance(acute), 'Acute or urgent event');
  assert.equal(Core.encounterIsSignificant(routine), false);
  assert.equal(Core.encounterIsSignificant(ambiguous), false);
});

test('encounter details show documented date, type, reason, diagnosis, and disposition only', () => {
  const condition = {resourceType: 'Condition', id: 'c1', code: {text: 'Pneumonia'}};
  const encounter = {
    id: 'e1', class: {code: 'EMER', display: 'Emergency'}, type: [{text: 'Emergency visit'}],
    period: {start: '2026-02-01', end: '2026-02-02'}, reasonCode: [{text: 'Shortness of breath'}],
    diagnosis: [{condition: {reference: 'urn:uuid:c1'}}], hospitalization: {dischargeDisposition: {text: 'Home'}}
  };
  const details = Core.encounterDetails(encounter, [condition]);
  assert.equal(details.date, 'Feb 1, 2026 – Feb 2, 2026');
  assert.equal(details.reason, 'Shortness of breath');
  assert.equal(details.diagnosis, 'Pneumonia');
  assert.equal(details.outcome, 'Home');
  const missing = Core.encounterDetails({class: {code: 'EMER'}}, []);
  assert.equal(missing.date, 'Date not recorded');
  assert.equal(missing.reason, 'Reason not recorded');
  assert.equal(missing.diagnosis, 'Associated diagnosis not recorded');
  assert.equal(missing.outcome, 'Outcome/disposition not recorded');
});

test('procedure significance and details rely on documented category, encounter, and fields', () => {
  const emergency = {resourceType: 'Encounter', id: 'e1', class: {code: 'EMER'}};
  const procedure = {resourceType: 'Procedure', category: {text: 'Surgical procedure'}, code: {text: 'Appendectomy'}, encounter: {reference: 'urn:uuid:e1'}, performedPeriod: {start: '2025-12-01'}, reasonCode: [{text: 'Appendicitis'}], outcome: {text: 'Completed'}, complication: [{text: 'None documented'}], followUp: [{text: 'Surgical review'}]};
  assert.equal(Core.procedureIsSignificant(procedure, []), true);
  assert.equal(Core.procedureIsSignificant({encounter: {reference: 'urn:uuid:e1'}}, [emergency]), true);
  const details = Core.procedureDetails(procedure, [], []);
  assert.equal(details.name, 'Appendectomy');
  assert.equal(details.reason, 'Appendicitis');
  assert.equal(details.outcome, 'Completed');
  assert.equal(details.complications, 'None documented');
  assert.equal(details.followUp, 'Surgical review');
  const missing = Core.procedureDetails({code: {text: 'Procedure'}}, [], []);
  assert.equal(missing.date, 'Date not recorded');
  assert.equal(missing.reason, 'Reason not recorded');
  assert.equal(missing.outcome, 'Outcome not recorded');
  assert.equal(missing.complications, 'Complications not recorded');
  assert.equal(missing.followUp, 'Follow-up not recorded');
});

test('investigation associations use documented condition and result names and support custom rules', () => {
  const diabetes = {resourceType: 'Condition', code: {text: 'Type 2 diabetes mellitus'}};
  const kidney = {resourceType: 'Condition', code: {text: 'Chronic kidney disease'}};
  const hba1c = {resourceType: 'Observation', code: {text: 'HbA1c'}, effectiveDateTime: '2026-03-01'};
  const egfr = {resourceType: 'Observation', code: {text: 'eGFR'}, effectiveDateTime: '2026-03-02'};
  const other = {resourceType: 'Observation', code: {text: 'Complete blood count'}, effectiveDateTime: '2026-03-03'};
  const groups = Core.investigationGroups([hba1c, egfr, other], [], [diabetes, kidney], '2026-03-31T12:00:00Z');
  assert.deepEqual(groups.associations.map(group => group.association), ['Diabetes', 'Kidney disease']);
  assert.equal(groups.associations[0].results[0], hba1c);
  assert.equal(groups.associations[1].results[0], egfr);
  assert.deepEqual(groups.other, [other]);
  const custom = Core.investigationGroups([other], [], [{code: {text: 'Asthma'}}], '2026-03-31', [{name: 'Custom', condition: /asthma/i, result: /blood count/i}]);
  assert.equal(custom.associations[0].association, 'Custom');
});

test('investigation results distinguish recent, historical, undated, and future dates without saying current', () => {
  const asOf = '2026-03-31T12:00:00Z';
  assert.match(Core.resultRecency({effectiveDateTime: '2026-03-20'}, asOf), /^Recent result/);
  assert.equal(Core.resultRecency({effectiveDateTime: '2025-01-01'}, asOf), 'Historical result');
  assert.equal(Core.resultRecency({}, asOf), 'Date not recorded');
  assert.equal(Core.resultRecency({effectiveDateTime: '2027-01-01'}, asOf), 'Future-dated result');
  assert.doesNotMatch(Core.resultRecency({effectiveDateTime: '2026-03-20'}, asOf), /current/i);
});

test('result summary includes units, reference ranges, and interpretations when present', () => {
  const result = Core.finding({resourceType: 'Observation', code: {text: 'Creatinine'}, valueQuantity: {value: 90, unit: 'umol/L'}, referenceRange: [{low: {value: 60, unit: 'umol/L'}, high: {value: 110, unit: 'umol/L'}}], interpretation: [{text: 'Normal'}]});
  assert.equal(result.value, '90 umol/L');
  assert.equal(result.referenceRange, 'low 60 umol/L; high 110 umol/L');
  assert.equal(result.interpretation, 'Normal');
});

test('vital-sign observations are excluded from query, report grouping, and results', () => {
  const url = Core.observationSearchPath('patient/1');
  assert.match(url, /patient=patient%2F1/);
  assert.ok(url.includes('category:not=http%3A%2F%2Fterminology.hl7.org%2FCodeSystem%2Fobservation-category%7Cvital-signs'));
  const vital = {resourceType: 'Observation', category: [{coding: [{system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs'}]}], code: {text: 'Blood pressure'}};
  const lab = {resourceType: 'Observation', category: [{coding: [{system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory'}]}], code: {text: 'Creatinine'}};
  assert.equal(Core.isVitalSignObservation(vital), true);
  const groups = Core.investigationGroups([vital, lab], [], [], '2026-03-31');
  assert.deepEqual(groups.all, [lab]);
});
