/* Small, dependency-free FHIR presentation helpers shared by the patient and recipient views. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.EmergencyCore = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function conceptText(concept) {
    if (!concept) return "";
    if (concept.text) return concept.text;
    var coding = Array.isArray(concept.coding) ? concept.coding : [];
    var item = coding.find(function (code) { return code.display || code.code; });
    return item ? (item.display || item.code) : "";
  }
  function displayName(patient) {
    var names = Array.isArray(patient && patient.name) ? patient.name : [];
    var name = names.find(function (item) { return item && item.use === "official"; }) || names[0];
    if (!name) return "Name not recorded";
    if (name.text) return name.text;
    var given = Array.isArray(name.given) ? name.given.filter(Boolean).join(" ") : "";
    return [given, name.family || "", Array.isArray(name.suffix) ? name.suffix.join(" ") : name.suffix || ""].filter(Boolean).join(" ") || "Name not recorded";
  }
  function ageFromDate(date, now) {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
    var birth = new Date(date + "T00:00:00Z");
    if (Number.isNaN(birth.getTime())) return "";
    var today = now || new Date();
    var age = today.getUTCFullYear() - birth.getUTCFullYear();
    if (today.getUTCMonth() < birth.getUTCMonth() || (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate())) age--;
    return age >= 0 ? age : "";
  }
  function resourcePatientId(resource) {
    var ref = resource && (resource.patient || resource.subject);
    if (ref && typeof ref.reference === "string") {
      var match = ref.reference.match(/(?:^|\/)Patient\/([^/]+)(?:\/_history\/[^/]+)?$/);
      if (match) return match[1];
      if (!ref.reference.includes("/")) return ref.reference;
    }
    return "";
  }
  function resultDate(resource) {
    return (resource && resource.effectiveDateTime) || (resource && resource.effectivePeriod && (resource.effectivePeriod.end || resource.effectivePeriod.start)) || (resource && resource.occurrenceDateTime) || (resource && resource.performedDateTime) || (resource && resource.performedPeriod && (resource.performedPeriod.end || resource.performedPeriod.start)) || (resource && resource.issued) || (resource && resource.authoredOn) || (resource && resource.dateAsserted) || (resource && resource.recordedDate) || (resource && resource.date) || "";
  }
  function dateLabel(value) {
    if (!value) return "Date not recorded";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    var dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: dateOnly ? "UTC" : undefined }).format(date);
  }
  function quantityLabel(quantity) {
    if (!quantity || quantity.value == null) return "Not recorded";
    return String(quantity.value) + (quantity.unit ? " " + quantity.unit : quantity.code ? " " + quantity.code : "");
  }
  function statusState(status) {
    if (status === "loading") return "loading";
    if (status === "ok" && status.count > 0) return "records";
    if (status === "ok") return "empty";
    if (status === "partial") return "partial";
    if (status === "unavailable") return "unavailable";
    return "failed";
  }
  function allergySummary(status, entries) {
    if (!status || status.state === "failed" || status.state === "unavailable") return "Allergy information unavailable";
    if (status.state === "loading") return "Loading allergy information";
    if (entries && entries.length) return "Documented allergies or intolerances";
    return "No allergy entries were returned. This does not confirm no known allergies.";
  }
  function allergyEntryLabel(resource) {
    var value = conceptText(resource && resource.code).toLowerCase();
    return /\bno known allerg(?:y|ies)\b|\bnkda\b|\bnka\b/.test(value) ? "Explicitly documented: no known allergies" : "Documented allergy or intolerance";
  }
  function conditionState(resource) {
    var status = resource && resource.clinicalStatus;
    var coding = status && Array.isArray(status.coding) ? status.coding : [];
    var codes = ["active", "recurrence", "relapse", "inactive", "remission", "resolved"];
    var systems = [
      "http://terminology.hl7.org/CodeSystem/condition-clinical",
      "http://hl7.org/fhir/condition-clinical"
    ];
    if (!coding.length) return "unclassified";
    var code = null;
    for (var i = 0; i < coding.length; i++) {
      var item = coding[i];
      if (!item || (item.system && !systems.includes(item.system)) || !codes.includes(item.code)) return "unclassified";
      if (code && code !== item.code) return "unclassified";
      code = item.code;
      var display = typeof item.display === "string" ? item.display.trim().toLowerCase() : "";
      if (display && display !== code) return "unclassified";
    }
    var label = typeof status.text === "string" ? status.text.trim().toLowerCase() : "";
    if (label && label !== code) return "unclassified";
    return ["active", "recurrence", "relapse"].includes(code) ? "active" : "historical";
  }
  function encounterIsSignificant(encounter) {
    return !!encounterSignificance(encounter);
  }
  function encounterClassification(encounter, conditions) {
    var significance = encounterSignificance(encounter);
    if (significance) return { category: "significant", significance: significance, indicators: [significance] };
    var indicators = [];
    if ((encounter && encounter.reasonCode || []).some(function (item) { return !!conceptText(item); }) || (encounter && encounter.reasonReference || []).length) indicators.push("documented reason");
    if ((encounter && encounter.diagnosis || []).some(function (item) { return !!(item && item.condition && (item.condition.reference || item.condition.display || item.condition.identifier)); })) indicators.push("associated diagnosis");
    var hospitalization = encounter && encounter.hospitalization;
    if (hospitalization && Object.keys(hospitalization).some(function (key) { return hospitalization[key] !== undefined && hospitalization[key] !== null; })) indicators.push("hospitalization details");
    var references = [];
    (encounter && encounter.reasonReference || []).forEach(function (item) { if (item && item.reference) references.push(item.reference); });
    (encounter && encounter.diagnosis || []).forEach(function (item) { if (item && item.condition && item.condition.reference) references.push(item.condition.reference); });
    var linkedCondition = (conditions || []).some(function (condition) {
      if (conditionState(condition) !== "active") return false;
      return references.some(function (reference) { return reference === "urn:uuid:" + condition.id || reference.endsWith("Condition/" + condition.id) || reference === "Condition/" + condition.id; });
    });
    if (linkedCondition) indicators.push("linked to an active recorded condition");
    return indicators.length ? { category: "potential", significance: "Potentially relevant · unclassified", indicators: Array.from(new Set(indicators)) } : { category: "routine", significance: "Routine or unclassified", indicators: [] };
  }
  function encounterSignificance(encounter) {
    var entries = (encounter && encounter.type || []).slice();
    if (encounter && encounter.class) entries.push(encounter.class);
    (encounter && encounter.classHistory || []).forEach(function (item) { if (item.class) entries.push(item.class); });
    var terms = entries.map(function (entry) { return [entry.text, entry.display, entry.code].concat((entry.coding || []).reduce(function (values, coding) { return values.concat([coding.display, coding.code]); }, [])).filter(Boolean).join(" ").toLowerCase(); }).join(" ");
    var codes = entries.reduce(function (values, entry) { values.push(String(entry.code || "").toUpperCase()); (entry.coding || []).forEach(function (coding) { values.push(String(coding.code || "").toUpperCase()); }); return values; }, []);
    if (codes.includes("EMER") || /\bemergency(?: department)?\b|\bemergency visit\b/.test(terms)) return "Emergency visit";
    if (codes.includes("IMP") || /\binpatient\b|\bhospitali[sz]ation\b|\bhospital admission\b/.test(terms)) return "Hospitalization";
    if (/\bacute (?:care|medical event|episode)\b|\burgent care\b/.test(terms)) return "Acute or urgent event";
    return "";
  }
  function procedureIsSignificant(procedure, encounters) {
    var category = conceptText(procedure && procedure.category).toLowerCase();
    if (/surgical procedure|operative procedure/.test(category)) return true;
    var reference = procedure && procedure.encounter && procedure.encounter.reference;
    if (!reference) return false;
    return (encounters || []).some(function (encounter) {
      return encounterIsSignificant(encounter) && (reference === "urn:uuid:" + encounter.id || reference.indexOf("Encounter/" + encounter.id) >= 0);
    });
  }
  function medicationCategory(resource, patientReference) {
    var status = String(resource && resource.status || "").toLowerCase();
    if (resource && resource.resourceType === "MedicationStatement") {
      var source = resource.informationSource && resource.informationSource.reference || "";
      var isPatient = patientReference && source === patientReference || /(^|\/)Patient\/[^/]+$/.test(source);
      return isPatient ? "Patient-reported medications" : "Medication statements · reporter uncertain";
    }
    if (status === "active") return "Active prescriptions";
    if (["cancelled", "stopped", "entered-in-error", "not-taken"].includes(status)) return "Discontinued prescriptions";
    if (status === "completed") return "Completed prescriptions";
    return "Prescriptions · status uncertain";
  }
  function medicationSummary(resource, patientReference) {
    var reference = resource.medicationReference && resource.medicationReference.reference || "";
    var containedMedication = reference.charAt(0) === "#" && (resource.contained || []).find(function (contained) { return contained.id === reference.slice(1) && contained.resourceType === "Medication"; });
    var name = conceptText(resource.medicationCodeableConcept) || conceptText(containedMedication && containedMedication.code) || (resource.medicationReference && resource.medicationReference.display) || "Medication name not recorded";
    var status = resource.status || "status not recorded";
    var provenance = resource.resourceType === "MedicationRequest" ? "Prescribed; use not confirmed" : "Medication statement; use and reporter details are only as recorded.";
    if (resource.resourceType === "MedicationStatement") {
      var source = resource.informationSource;
      var reference = source && source.reference || "";
      var sourceName = source && (source.display || conceptText(source)) || "";
      var isPatient = patientReference && reference === patientReference || /(^|\/)Patient\/[^/]+$/.test(reference);
      provenance = isPatient ? "Patient-reported use" : sourceName ? "Reported use · Source: " + sourceName : "Reported medication use · Reporter not recorded";
    }
    if (resource.resourceType === "MedicationRequest" && ["cancelled", "stopped", "entered-in-error", "not-taken"].includes(String(status).toLowerCase())) provenance = "Not current (" + status + "); prescribed use is not confirmed.";
    var directions = resource.dosageInstruction || resource.dosage || [];
    var doses = [], routes = [], frequencies = [];
    directions.forEach(function (direction) {
      if (direction.text) doses.push(direction.text);
      var doseAndRate = direction.doseAndRate || [];
      doseAndRate.forEach(function (rate) { if (rate.doseQuantity) doses.push(quantityLabel(rate.doseQuantity)); });
      if (direction.doseQuantity) doses.push(quantityLabel(direction.doseQuantity));
      if (direction.route) routes.push(conceptText(direction.route));
      var repeat = direction.timing && direction.timing.repeat;
      if (repeat) {
        var frequency = repeat.frequency == null ? "" : String(repeat.frequency) + (repeat.frequencyMax && repeat.frequencyMax !== repeat.frequency ? "–" + repeat.frequencyMax : "");
        var period = repeat.period == null ? "" : String(repeat.period) + " " + (repeat.periodUnit || "period");
        var frequencyText = [frequency && (frequency + " time(s)"), period && ("per " + period)].filter(Boolean).join(" ");
        if (frequencyText) frequencies.push(frequencyText);
      }
      if (direction.timing && direction.timing.code) frequencies.push(conceptText(direction.timing.code));
    });
    var dates = [];
    if (resource.authoredOn) dates.push("Ordered " + dateLabel(resource.authoredOn));
    if (resource.dispenseRequest && resource.dispenseRequest.validityPeriod) {
      var validity = resource.dispenseRequest.validityPeriod;
      if (validity.start) dates.push("Prescription starts " + dateLabel(validity.start));
      if (validity.end) dates.push("Prescription ends " + dateLabel(validity.end));
    }
    if (resource.effectiveDateTime) dates.push("Effective " + dateLabel(resource.effectiveDateTime));
    if (resource.effectivePeriod) {
      if (resource.effectivePeriod.start) dates.push("Effective from " + dateLabel(resource.effectivePeriod.start));
      if (resource.effectivePeriod.end) dates.push("Effective through " + dateLabel(resource.effectivePeriod.end));
    }
    if (resource.dateAsserted) dates.push("Recorded " + dateLabel(resource.dateAsserted));
    var missing = [];
    if (!doses.length) missing.push("dosage not recorded");
    if (!routes.filter(Boolean).length) missing.push("route not recorded");
    if (!frequencies.filter(Boolean).length) missing.push("frequency not recorded");
    if (!dates.length) missing.push("medication dates not recorded");
    if (resource.resourceType === "MedicationStatement" && !resource.informationSource) missing.push("reporter not recorded");
    return { name: name, status: status, category: medicationCategory(resource, patientReference), provenance: provenance, dose: Array.from(new Set(doses)).join("; ") || "", route: Array.from(new Set(routes.filter(Boolean))).join("; ") || "", frequency: Array.from(new Set(frequencies.filter(Boolean))).join("; ") || "", dates: dates, missing: missing };
  }
  function medicationLabel(resource, patientReference) { var summary = medicationSummary(resource, patientReference); return { name: summary.name, status: summary.status, provenance: summary.provenance, category: summary.category }; }
  function observationSearchPath(patientId) { return "Observation?patient=" + encodeURIComponent(patientId) + "&_count=100&category:not=http%3A%2F%2Fterminology.hl7.org%2FCodeSystem%2Fobservation-category%7Cvital-signs"; }
  function observationFallbackSearchPath(patientId) { return "Observation?patient=" + encodeURIComponent(patientId) + "&_count=100"; }
  function isVitalSignObservation(resource) {
    var standardSystem = "http://terminology.hl7.org/CodeSystem/observation-category";
    return (resource && resource.category || []).some(function (category) {
      if (/\bvital signs?\b/i.test(category.text || "")) return true;
      return (category.coding || []).some(function (coding) {
        return coding.code === "vital-signs" && (!coding.system || coding.system === standardSystem) || /\bvital signs?\b/i.test(coding.display || "");
      });
    });
  }
  var INVESTIGATION_ASSOCIATIONS = [
    { name: "Diabetes", condition: /\bdiabet(?:es|ic)\b/i, result: /\b(?:hba1c|hemoglobin a1c|glycated hemoglobin|glucose)\b/i },
    { name: "Kidney disease", condition: /\b(?:kidney|renal|ckd)\b/i, result: /\b(?:creatinine|egfr|estimated glomerular filtration)\b/i }
  ];
  function chronologicalResults(resources) {
    return (resources || []).map(function (resource, index) { var date = resultDate(resource); var timestamp = date ? Date.parse(date) : NaN; return { resource: resource, index: index, timestamp: Number.isFinite(timestamp) ? timestamp : -Infinity }; }).sort(function (a, b) { return b.timestamp - a.timestamp || a.index - b.index; }).map(function (item) { return item.resource; });
  }
  function investigationGroups(observations, reports, conditions, asOf, associations) {
    var rules = associations || INVESTIGATION_ASSOCIATIONS;
    var results = chronologicalResults((observations || []).filter(function (resource) { return !isVitalSignObservation(resource); }).concat(reports || []));
    var groups = [];
    var associated = new Set();
    (conditions || []).forEach(function (condition) {
      var conditionName = conceptText(condition.code) || "Condition name not recorded";
      rules.forEach(function (rule) {
        if (!rule.condition.test(conditionName)) return;
        var matches = results.filter(function (result) { return rule.result.test(conceptText(result.code)); });
        if (!matches.length) return;
        matches.forEach(function (result) { associated.add(result); });
        groups.push({ condition: conditionName, association: rule.name, results: matches });
      });
    });
    groups.forEach(function (group) { group.results = chronologicalResults(group.results); });
    return { associations: groups, other: chronologicalResults(results.filter(function (result) { return !associated.has(result); })), all: results };
  }
  function encounterDetails(encounter, conditions) {
    function conditionName(ref) {
      var reference = ref && ref.reference || "";
      var match = reference.match(/(?:^|\/)Condition\/([^/]+)$/);
      var resolved = (conditions || []).find(function (condition) { return reference === "urn:uuid:" + condition.id || match && match[1] === condition.id; });
      return conceptText(resolved && resolved.code) || ref && ref.display || "";
    }
    var type = (encounter.type || []).map(conceptText).filter(Boolean).join(", ") || (encounter.class && (encounter.class.display || encounter.class.code)) || "Encounter type not recorded";
    var dates = [encounter.period && encounter.period.start, encounter.period && encounter.period.end].filter(Boolean).map(dateLabel);
    var reasons = (encounter.reasonCode || []).map(conceptText).filter(Boolean);
    (encounter.reasonReference || []).map(conditionName).filter(Boolean).forEach(function (value) { reasons.push(value); });
    var diagnoses = (encounter.diagnosis || []).map(function (diagnosis) { return conditionName(diagnosis.condition); }).filter(Boolean);
    var disposition = conceptText(encounter.hospitalization && encounter.hospitalization.dischargeDisposition);
    return { significance: encounterClassification(encounter, conditions).significance, type: type, date: dates.length ? dates.join(" – ") : "Date not recorded", reason: Array.from(new Set(reasons)).join(", ") || "Reason not recorded", diagnosis: Array.from(new Set(diagnoses)).join(", ") || "Associated diagnosis not recorded", outcome: disposition || "Outcome/disposition not recorded", status: encounter.status || "Status not recorded" };
  }
  function procedureDetails(procedure, encounters, conditions) {
    function conditionName(ref) {
      var reference = ref && ref.reference || "";
      var match = reference.match(/(?:^|\/)Condition\/([^/]+)$/);
      var resolved = (conditions || []).find(function (condition) { return reference === "urn:uuid:" + condition.id || match && match[1] === condition.id; });
      return conceptText(resolved && resolved.code) || ref && ref.display || "";
    }
    var date = procedure.performedDateTime || procedure.performedPeriod && (procedure.performedPeriod.start || procedure.performedPeriod.end) || procedure.performedString || "";
    var reasons = (procedure.reasonCode || []).map(conceptText).filter(Boolean);
    (procedure.reasonReference || []).map(conditionName).filter(Boolean).forEach(function (value) { reasons.push(value); });
    var complications = (procedure.complication || []).map(conceptText).filter(Boolean);
    (procedure.complicationDetail || []).map(conditionName).filter(Boolean).forEach(function (value) { complications.push(value); });
    return {
      significant: procedureIsSignificant(procedure, encounters),
      name: conceptText(procedure.code) || "Procedure name not recorded",
      date: date ? dateLabel(date) : "Date not recorded",
      reason: Array.from(new Set(reasons)).join(", ") || "Reason not recorded",
      outcome: conceptText(procedure.outcome) || "Outcome not recorded",
      complications: Array.from(new Set(complications)).join(", ") || "Complications not recorded",
      followUp: (procedure.followUp || []).map(conceptText).filter(Boolean).join(", ") || "Follow-up not recorded"
    };
  }
  function finding(resource) {
    var name = conceptText(resource.code) || resource.resourceType || "Finding";
    var value = "";
    if (resource.valueQuantity) value = quantityLabel(resource.valueQuantity);
    else if (resource.valueCodeableConcept) value = conceptText(resource.valueCodeableConcept);
    else if (resource.valueString) value = resource.valueString;
    else if (resource.valueBoolean != null) value = resource.valueBoolean ? "Yes" : "No";
    else if (Array.isArray(resource.component) && resource.component.length) value = resource.component.map(function (component) { var componentValue = component.valueQuantity ? quantityLabel(component.valueQuantity) : conceptText(component.valueCodeableConcept) || component.valueString || "Not recorded"; return [conceptText(component.code) || "Component", componentValue].join(": "); }).join("; ");
    function rangeText(range) {
      var low = range.low && quantityLabel(range.low), high = range.high && quantityLabel(range.high);
      return range.text || [low && ("low " + low), high && ("high " + high)].filter(Boolean).join("; ");
    }
    var ranges = (resource.referenceRange || []).map(rangeText).filter(Boolean);
    var interpretations = (resource.interpretation || []).map(conceptText).filter(Boolean);
    (resource.component || []).forEach(function (component) {
      var code = conceptText(component.code) || "Component";
      (component.referenceRange || []).map(rangeText).filter(Boolean).forEach(function (range) { ranges.push(code + ": " + range); });
      (component.interpretation || []).map(conceptText).filter(Boolean).forEach(function (interpretation) { interpretations.push(code + ": " + interpretation); });
    });
    return { name: name, value: value || "Result value not recorded", date: resultDate(resource), source: resource.resourceType || "Clinical record", referenceRange: ranges.join("; "), interpretation: interpretations.join("; ") };
  }
  async function collectSearchPages(fetchPage, initialUrl, patientId, serverUrl, expectedType) {
    var records = [];
    var pages = 0;
    var partialReason = "";
    var allowedOrigin = serverUrl ? new URL(serverUrl).origin : (typeof location !== "undefined" ? location.origin : "");
    var url = initialUrl;
    try {
      while (url) {
        var bundle = await fetchPage(url);
        if (!bundle || bundle.resourceType !== "Bundle" || (bundle.type && bundle.type !== "searchset")) throw new Error("Invalid FHIR search response");
        var entries = bundle.entry;
        if (entries === undefined && bundle.type === "searchset" && bundle.total === 0) entries = [];
        if (!Array.isArray(entries)) throw new Error("Invalid FHIR search response");
        var self = (bundle.link || []).find(function (link) { return link.relation === "self" && link.url; });
        if (!serverUrl && pages === 0 && self) allowedOrigin = new URL(self.url, typeof location !== "undefined" ? location.href : "http://localhost").origin;
        pages++;
        entries.forEach(function (entry) {
          var resource = entry && entry.resource;
          if (!resource || !resource.resourceType) { partialReason = partialReason || "Some search entries were invalid."; return; }
          if (expectedType && resource.resourceType !== expectedType) { partialReason = partialReason || "The server returned unexpected resource types."; return; }
          var owner = resourcePatientId(resource);
          if (!owner || owner === String(patientId)) records.push(resource);
          else partialReason = partialReason || "The server returned records outside the authorized patient context; those records were excluded.";
        });
        var next = (bundle.link || []).find(function (link) { return link.relation === "next" && link.url; });
        if (!next) break;
        var nextUrl = new URL(next.url, serverUrl || (typeof location !== "undefined" ? location.href : "http://localhost"));
        if (!allowedOrigin || nextUrl.origin !== allowedOrigin) throw new Error("FHIR pagination link points to another origin or could not be validated");
        url = nextUrl.href;
      }
      return { state: partialReason ? "partial" : "ok", records: records, count: records.length, pages: pages, message: partialReason };
    } catch (error) {
      if (pages > 0) return { state: "partial", records: records, count: records.length, pages: pages, message: "Some FHIR pages could not be retrieved." };
      throw error;
    }
  }
  function observationSearchFailure(error) {
    var status = Number(error && (error.status || error.statusCode || error.response && error.response.status));
    return { state: status === 404 ? "unavailable" : "failed", records: [], count: 0, pages: 0, message: status === 404 ? "Observation information is unavailable from the connected server." : "Observation results could not be retrieved from the connected server." };
  }
  function unsupportedObservationModifier(error) {
    var status = Number(error && (error.status || error.statusCode || error.response && error.response.status));
    var details = [error && error.message, error && error.statusText, error && error.responseText, error && error.response && error.response.statusText, error && error.response && error.response.data].filter(Boolean).join(" ");
    return [400, 422, 501].includes(status) || /(?:category:not|unsupported.{0,30}modifier|unknown.{0,30}modifier)/i.test(details);
  }
  function withoutVitalSigns(result) {
    var records = (result.records || []).filter(function (resource) { return !isVitalSignObservation(resource); });
    return Object.assign({}, result, { records: records, count: records.length });
  }
  async function loadObservationSearch(fetchPage, patientId, serverUrl) {
    try {
      return withoutVitalSigns(await collectSearchPages(fetchPage, observationSearchPath(patientId), patientId, serverUrl, "Observation"));
    } catch (error) {
      if (!unsupportedObservationModifier(error)) return observationSearchFailure(error);
      try {
        return withoutVitalSigns(await collectSearchPages(fetchPage, observationFallbackSearchPath(patientId), patientId, serverUrl, "Observation"));
      } catch (fallbackError) {
        return observationSearchFailure(fallbackError);
      }
    }
  }
  function createDocumentBundle(report, resourcesByKey, additions, includeImmunizations, uuidFactory) {
    var uuid = uuidFactory || function () { return globalThis.crypto.randomUUID(); };
    var keys = ["conditions", "allergies", "prescriptions", "reportedMeds", "encounters", "procedures", "observations", "reports"];
    if (includeImmunizations) keys.push("immunizations");
    var contacts = (resourcesByKey.contacts && resourcesByKey.contacts.records || []).filter(function (resource) {
      var relation = (resource.relationship || []).map(conceptText).join(" ").toLowerCase();
      return /emergency|next of kin|next-of-kin/.test(relation);
    });
    var original = [report.patient];
    keys.forEach(function (key) { original = original.concat((resourcesByKey[key] && resourcesByKey[key].records) || []); });
    original = original.concat(contacts);
    var ids = new Map();
    original.forEach(function (resource) {
      if (resource && resource.resourceType) ids.set(resource.resourceType + "/" + (resource.id || ""), uuid());
    });
    var copied = original.filter(function (resource) { return resource && resource.resourceType; }).map(function (resource) {
      var copy = JSON.parse(JSON.stringify(resource));
      if (resource.resourceType === "Patient") {
        var name = (resource.name || []).find(function (candidate) { return candidate.use === "official"; }) || (resource.name || [])[0];
        copy = { resourceType: "Patient", id: copy.id };
        if (name) copy.name = [{ use: name.use, text: name.text, family: name.family, given: name.given }].map(function (n) { Object.keys(n).forEach(function (key) { if (n[key] === undefined) delete n[key]; }); return n; });
        ["birthDate", "gender"].forEach(function (key) { if (resource[key]) copy[key] = resource[key]; });
        copy.contact = (resource.contact || []).filter(function (contact) { return /emergency|next of kin|next-of-kin/i.test((contact.relationship || []).map(conceptText).join(" ")); }).map(function (contact) {
          return { name: contact.name && { text: contact.name.text, family: contact.name.family, given: contact.name.given }, relationship: contact.relationship, telecom: (contact.telecom || []).filter(function (telecom) { return telecom.system === "phone"; }).map(function (telecom) { var phone = { system: "phone", value: telecom.value }; if (telecom.use) phone.use = telecom.use; return phone; }) };
        });
        if (!copy.contact.length) delete copy.contact;
      } else if (resource.resourceType === "RelatedPerson") {
        copy = { resourceType: "RelatedPerson", id: copy.id, patient: resource.patient, relationship: resource.relationship, name: resource.name && [{ text: typeof resource.name === "string" ? resource.name : resource.name.text || [resource.name.given || [], resource.name.family || ""].flat().join(" ").trim() }], telecom: (resource.telecom || []).filter(function (telecom) { return telecom.system === "phone"; }).map(function (telecom) { var phone = { system: "phone", value: telecom.value }; if (telecom.use) phone.use = telecom.use; return phone; }) };
        Object.keys(copy).forEach(function (key) { if (copy[key] === undefined || (Array.isArray(copy[key]) && !copy[key].length)) delete copy[key]; });
      }
      copy.id = ids.get(resource.resourceType + "/" + (resource.id || ""));
      walkReferences(copy, function (reference) {
        var key = normalizedReference(reference);
        if (key && ids.has(key)) return "urn:uuid:" + ids.get(key);
        return reference;
      });
      return copy;
    });
    var entries = copied.map(function (resource) { return { fullUrl: "urn:uuid:" + resource.id, resource: resource }; });
    function ofTypes(types) { var accepted = Array.isArray(types) ? types : [types]; return entries.filter(function (entry) { return accepted.indexOf(entry.resource.resourceType) >= 0; }); }
    function section(title, code, rows, retrievalState, withheld) {
      var value = { title: title, code: { coding: [{ system: "http://loinc.org", code: code, display: title }] } };
      if (rows.length) value.entry = rows.map(function (entry) { return { reference: entry.fullUrl }; });
      else value.emptyReason = { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: withheld ? "withheld" : "unavailable", display: withheld ? "Excluded by patient choice" : "No information available" }] };
      var message = withheld ? "Excluded by patient choice." : retrievalState === "partial" ? "Partial retrieval. Some available records are shown; the section may be incomplete." : retrievalState === "failed" || retrievalState === "unavailable" ? "This information could not be retrieved from the connected server." : !rows.length ? "No entries were returned. This does not confirm that no relevant information exists." : "";
      if (message) value.text = { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\"><p>" + escapeXhtml(message) + "</p></div>" };
      return value;
    }
    function combinedState(keys) {
      var states = keys.map(function (key) { return (resourcesByKey[key] && resourcesByKey[key].state) || "unavailable"; });
      if (states.indexOf("partial") >= 0 || (states.some(function (state) { return state === "failed" || state === "unavailable"; }) && states.some(function (state) { return state === "ok"; }))) return "partial";
      if (states.some(function (state) { return state === "failed" || state === "unavailable"; })) return "unavailable";
      return states.indexOf("loading") >= 0 ? "partial" : "ok";
    }
    var sections = [
      section("Problems", "11450-4", ofTypes("Condition"), combinedState(["conditions"])),
      section("Allergies and intolerances", "48765-2", ofTypes("AllergyIntolerance"), combinedState(["allergies"])),
      section("Medication summary", "10160-0", ofTypes(["MedicationRequest", "MedicationStatement"]), combinedState(["prescriptions", "reportedMeds"])),
      section("Immunizations", "11369-6", includeImmunizations ? ofTypes("Immunization") : [], includeImmunizations ? combinedState(["immunizations"]) : "ok", !includeImmunizations),
      section("Results", "30954-2", ofTypes(["Observation", "DiagnosticReport"]), combinedState(["observations", "reports"])),
      section("Procedures", "47519-4", ofTypes("Procedure"), combinedState(["procedures"])),
      section("History of past illness", "11348-0", ofTypes("Encounter"), combinedState(["encounters"]))
    ];
    var contactRows = ofTypes("RelatedPerson").concat(entries.filter(function (entry) { return entry.resource.resourceType === "Patient" && entry.resource.contact; }));
    var emergencySection = { title: "Emergency contact", code: { text: "Emergency contact" } };
    if (contactRows.length) emergencySection.entry = contactRows.map(function (entry) { return { reference: entry.fullUrl }; });
    else emergencySection.emptyReason = { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: "unavailable", display: "No information available" }] };
    sections.push(emergencySection);
    var notes = [];
    if (additions && additions.contact) notes.push("Patient-provided emergency contact: " + [additions.contact.name, additions.contact.relationship, additions.contact.telephone].filter(Boolean).join("; "));
    if (additions && additions.note) notes.push("Patient clarification (not clinician-verified): " + additions.note);
    if (notes.length) sections.push({ title: "Patient-provided information", code: { coding: [{ system: "http://loinc.org", code: "81338-6", display: "Patient personal characteristics Narrative" }] }, text: { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\"><p>" + escapeXhtml(notes.join("\n")) + "</p></div>" } });
    var patient = entries.find(function (entry) { return entry.resource.resourceType === "Patient"; });
    if (!patient) throw new Error("A FHIR document requires a patient resource.");
    var composition = { resourceType: "Composition", id: uuid(), status: "final", type: { coding: [{ system: "http://loinc.org", code: "60591-5", display: "Patient summary Document" }] }, subject: { reference: patient.fullUrl }, date: report.generatedAt, author: [{ reference: patient.fullUrl, display: "Patient-approved EmergencyReady summary" }], title: "EmergencyReady patient summary", section: sections };
    var allEntries = [{ fullUrl: "urn:uuid:" + composition.id, resource: composition }].concat(entries);
    return { resourceType: "Bundle", id: uuid(), identifier: { system: "urn:ietf:rfc:3986", value: "urn:uuid:" + uuid() }, type: "document", timestamp: report.generatedAt, entry: allEntries };
  }
  function validateDocumentBundle(bundle) {
    var errors = [];
    var entries = bundle && bundle.entry || [];
    var fullUrls = entries.map(function (entry) { return entry.fullUrl; });
    if (!bundle || bundle.resourceType !== "Bundle" || bundle.type !== "document") errors.push("Bundle must be type document.");
    if (!entries.length || !entries[0].resource || entries[0].resource.resourceType !== "Composition") errors.push("Composition must be the first document entry.");
    if (new Set(fullUrls).size !== fullUrls.length) errors.push("Bundle fullUrl values must be unique.");
    var known = new Set(fullUrls);
    entries.forEach(function (entry) {
      if (!entry.fullUrl || !/^urn:uuid:[0-9a-f-]{36}$/i.test(entry.fullUrl)) errors.push("Document entries must use UUID fullUrls.");
      if (entry.resource && entry.resource.id && entry.fullUrl !== "urn:uuid:" + entry.resource.id) errors.push("Resource id must match its UUID fullUrl.");
      walkReferences(entry.resource, function (reference) {
        if (reference.indexOf("urn:uuid:") === 0 && !known.has(reference)) errors.push("A bundled resource reference is unresolved.");
        return reference;
      });
    });
    var composition = entries[0] && entries[0].resource;
    var patientRef = composition && composition.subject && composition.subject.reference;
    if (!patientRef || !known.has(patientRef)) errors.push("Composition subject must reference an included patient.");
    (composition && composition.section || []).forEach(function (section) { (section.entry || []).forEach(function (ref) { if (!known.has(ref.reference)) errors.push("Composition section contains an unresolved reference."); }); });
    return errors;
  }
  function decodeBase64url(value) {
    var input = String(value).replace(/-/g, "+").replace(/_/g, "/");
    while (input.length % 4) input += "=";
    var binary = globalThis.atob(input);
    return Uint8Array.from(binary, function (character) { return character.charCodeAt(0); });
  }
  function decodeShlink(text) {
    var source = String(text || "");
    var marker = source.lastIndexOf("shlink:/");
    if (marker < 0) throw new Error("This URL does not contain a SMART Health Link.");
    var encoded = source.slice(marker + "shlink:/".length).split(/[?#]/)[0];
    var payload;
    try { payload = JSON.parse(new TextDecoder().decode(decodeBase64url(encoded))); }
    catch (_) { throw new Error("This sharing link is malformed."); }
    if (!payload || typeof payload.url !== "string" || !/^https:\/\//i.test(payload.url) || typeof payload.key !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(payload.key)) throw new Error("The shared link is incomplete.");
    if (payload.v && payload.v > 1) throw new Error("This link uses a SMART Health Link version this viewer does not support.");
    if (payload.exp && Date.now() / 1000 > payload.exp) throw new Error("This share link has expired.");
    return payload;
  }
  function normalizedReference(reference) {
    var match = String(reference).match(/(?:^|\/)([A-Z][A-Za-z]+)\/([^/]+)(?:\/_history\/[^/]+)?$/);
    return match ? match[1] + "/" + match[2] : "";
  }
  function walkReferences(value, replace) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(function (child) { walkReferences(child, replace); }); return; }
    if (typeof value.reference === "string") value.reference = replace(value.reference);
    Object.keys(value).forEach(function (key) { walkReferences(value[key], replace); });
  }
  function escapeXhtml(value) { return String(value).replace(/[&<>\"']/g, function (char) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;" })[char]; }); }
  function createApprovedDocument(report, resourcesByKey, additions, choices, uuidFactory) {
    if (!globalThis.EmergencySharing) throw new Error("The approved sharing policy module is not loaded.");
    return globalThis.EmergencySharing.createDocumentBundle(report, resourcesByKey, additions, choices, uuidFactory);
  }
  function validateApprovedDocumentBundle(bundle) {
    if (!globalThis.EmergencySharing) throw new Error("The approved sharing policy module is not loaded.");
    return globalThis.EmergencySharing.validateDocumentBundle(bundle);
  }
  return { conceptText: conceptText, displayName: displayName, ageFromDate: ageFromDate, resourcePatientId: resourcePatientId, resultDate: resultDate, dateLabel: dateLabel, quantityLabel: quantityLabel, statusState: statusState, allergySummary: allergySummary, allergyEntryLabel: allergyEntryLabel, conditionState: conditionState, encounterIsSignificant: encounterIsSignificant, encounterSignificance: encounterSignificance, encounterClassification: encounterClassification, encounterDetails: encounterDetails, procedureIsSignificant: procedureIsSignificant, procedureDetails: procedureDetails, medicationLabel: medicationLabel, medicationSummary: medicationSummary, medicationCategory: medicationCategory, finding: finding, observationSearchPath: observationSearchPath, observationFallbackSearchPath: observationFallbackSearchPath, isVitalSignObservation: isVitalSignObservation, loadObservationSearch: loadObservationSearch, chronologicalResults: chronologicalResults, investigationGroups: investigationGroups, INVESTIGATION_ASSOCIATIONS: INVESTIGATION_ASSOCIATIONS, collectSearchPages: collectSearchPages, createDocumentBundle: createApprovedDocument, validateDocumentBundle: validateApprovedDocumentBundle, decodeBase64url: decodeBase64url, decodeShlink: decodeShlink };
}));
