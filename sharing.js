/* Field-level FHIR projection for the patient-approved document. */
(function (root, factory) {
  var api = factory(root.EmergencyCore);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.EmergencySharing = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function (Core) {
  "use strict";
  var TYPE_KEYS = { AllergyIntolerance: "allergies", Condition: "conditions", MedicationRequest: "prescriptions", MedicationStatement: "reportedMeds", Encounter: "encounters", Procedure: "procedures", Observation: "observations", DiagnosticReport: "reports", Immunization: "immunizations", RelatedPerson: "contacts" };
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  var IPS = "http://hl7.org/fhir/uv/ips";
  var IPS_VERSION = "2.0.1";
  var IPS_SECTION_DISPLAYS = {
    "11450-4": "Problem list - Reported",
    "48765-2": "Allergies and adverse reactions Document",
    "10160-0": "History of Medication use Narrative",
    "11369-6": "History of Immunization note",
    "30954-2": "Relevant diagnostic tests/laboratory data note",
    "47519-4": "History of Procedures Document"
  };
  var VERIFIED_DISPLAY_FIXES = {
    "http://www.nlm.nih.gov/research/umls/rxnorm|7980": "penicillin G",
    "http://hl7.org/fhir/sid/cvx|140": "Influenza, split virus, trivalent, PF"
  };

  function clean(value) { return value !== undefined && value !== null; }
  function pick(source, fields) {
    var result = {};
    fields.forEach(function (field) { if (clean(source && source[field])) { var value = safeValue(source[field], field); if (clean(value)) result[field] = value; } });
    return result;
  }
  function safeValue(value, key) {
    if (Array.isArray(value)) return value.map(function (item) { return safeValue(item, key); }).filter(clean);
    if (!value || typeof value !== "object") return value;
    if (Object.prototype.hasOwnProperty.call(value, "reference")) {
      var ref = {};
      if (value.reference) ref.reference = String(value.reference);
      if (value.display) ref.display = String(value.display);
      return Object.keys(ref).length ? ref : undefined;
    }
    var out = {};
    Object.keys(value).forEach(function (childKey) {
      if (["identifier", "meta", "extension", "modifierExtension", "address", "photo", "id", "text.div"].includes(childKey)) return;
      out[childKey] = safeValue(value[childKey], childKey);
    });
    return out;
  }
  function nameProjection(name) {
    if (!name) return undefined;
    var result = pick(name, ["use", "text", "family", "given", "prefix", "suffix"]);
    return Object.keys(result).length ? result : undefined;
  }
  function normalizeVerifiedCodingDisplays(resource, notices) {
    function visit(node) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (Array.isArray(node.coding)) node.coding.forEach(function (coding) {
        var normalized = VERIFIED_DISPLAY_FIXES[String(coding.system || "") + "|" + String(coding.code || "")];
        if (!normalized || coding.display === normalized) return;
        if (!node.text && coding.display) node.text = coding.display;
        coding.display = normalized;
        notices.push(resource.resourceType + " terminology display was normalized to the verified code display; the original source wording remains in the concept text.");
      });
      Object.keys(node).forEach(function (key) { if (key !== "coding") visit(node[key]); });
    }
    visit(resource);
  }
  function identifierType(identifier) {
    var codings = identifier && identifier.type && identifier.type.coding || [];
    return codings.some(function (coding) { return coding.code === "MR" && /(?:terminology\.hl7\.org\/CodeSystem\/v2-0203|hl7\.org\/fhir\/v2\/0203)/.test(coding.system || ""); });
  }
  function mrnIssuer(identifier) {
    return identifier && identifier.assigner && (identifier.assigner.display || identifier.assigner.reference && identifier.assigner.display) || "";
  }
  function isExplicitContact(concept) {
    var concepts = Array.isArray(concept) ? concept : [concept];
    var codings = concepts.reduce(function (all, item) { return all.concat(item && item.coding || []); }, []);
    var codeMatch = codings.some(function (coding) {
      var system = String(coding.system || "").replace(/\/$/, "");
      return (system === "http://terminology.hl7.org/CodeSystem/v2-0131" && ["C", "N", "EP"].includes(String(coding.code || "").toUpperCase())) ||
        (system === "http://terminology.hl7.org/CodeSystem/v3-RoleCode" && ["ECON", "NOK"].includes(String(coding.code || "").toUpperCase())) ||
        (system === "http://terminology.hl7.org/CodeSystem/v3-RoleClass" && ["ECON", "NOK"].includes(String(coding.code || "").toUpperCase()));
    });
    var display = concepts.map(function (item) { return item && item.text; }).concat(codings.map(function (coding) { return coding.display; })).filter(Boolean).join(" ").toLowerCase();
    return codeMatch || /\bemergency contact(?: person)?\b|\bnext[- ]of[- ]kin\b/.test(display);
  }
  function relationshipText(concept) { return (Array.isArray(concept) ? concept : [concept]).map(Core.conceptText).filter(Boolean).join(", "); }
  function sourceKey(resourceType, id, index) { return resourceType + "/" + (id || "resource") + "#" + index; }
  function securityDisposition(resource) {
    var excluded = false;
    var reasons = [];
    var labels = resource && resource.meta && resource.meta.security || [];
    labels.forEach(function (label) {
      var coding = label.coding || [];
      if (!coding.length) { excluded = true; reasons.push("unknown security label"); return; }
      coding.forEach(function (item) {
        var system = String(item.system || "").replace(/\/$/, "");
        var code = String(item.code || "").toUpperCase();
        if (system === "http://terminology.hl7.org/CodeSystem/v3-Confidentiality" && ["U", "L", "M", "N"].includes(code)) return;
        excluded = true;
        reasons.push(system === "http://terminology.hl7.org/CodeSystem/v3-Confidentiality" && ["R", "V"].includes(code) ? "restricted confidentiality label" : "unknown security label");
      });
    });
    return { excluded: excluded, reason: Array.from(new Set(reasons)).join(" or ") };
  }
  function inspectExtensions(resource, notices, blocked) {
    function visit(node, path) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(function (entry, index) { visit(entry, path + "[" + index + "]"); }); return; }
      if (Array.isArray(node.modifierExtension) && node.modifierExtension.length) blocked.push(resource.resourceType + " has a modifier extension whose meaning is not reviewed.");
      if (Array.isArray(node.extension) && node.extension.length) notices.push(resource.resourceType + " has extension data that is not included in this shared summary.");
      Object.keys(node).forEach(function (key) { if (key !== "extension" && key !== "modifierExtension") visit(node[key], path ? path + "." + key : key); });
    }
    visit(resource, "");
  }
  function resourceProjection(resource, options, notices, blocked, contained, securityExclusions, rootSourceKey) {
    if (!resource || !resource.resourceType) return null;
    var security = securityDisposition(resource);
    if (security.excluded) {
      notices.push(resource.resourceType + " was excluded from the shared report because it carries a " + security.reason + ".");
      if (contained && resource.id) securityExclusions.contained.add(rootSourceKey + "#" + resource.id);
      return null;
    }
    inspectExtensions(resource, notices, blocked);
    var fields = {
      Patient: ["name", "birthDate", "gender", "contact"],
      AllergyIntolerance: ["clinicalStatus", "verificationStatus", "type", "category", "criticality", "code", "patient", "onsetDateTime", "onsetAge", "onsetPeriod", "onsetRange", "onsetString", "recordedDate", "lastOccurrence", "reaction", "note", "encounter"],
      Condition: ["clinicalStatus", "verificationStatus", "category", "severity", "code", "bodySite", "subject", "onsetDateTime", "onsetAge", "onsetPeriod", "onsetRange", "onsetString", "abatementDateTime", "abatementAge", "abatementPeriod", "abatementRange", "abatementString", "recordedDate", "stage", "evidence", "note", "encounter"],
      MedicationRequest: ["status", "statusReason", "intent", "category", "priority", "doNotPerform", "medicationCodeableConcept", "medicationReference", "subject", "encounter", "supportingInformation", "authoredOn", "dosageInstruction", "dispenseRequest", "substitution", "reasonCode", "reasonReference", "note", "priorPrescription", "detectedIssue"],
      MedicationStatement: ["status", "statusReason", "wasNotTaken", "medicationCodeableConcept", "medicationReference", "subject", "context", "effectiveDateTime", "effectivePeriod", "effectiveTiming", "dateAsserted", "informationSource", "derivedFrom", "partOf", "dosage", "reasonCode", "reasonReference", "note"],
      Encounter: ["status", "statusHistory", "class", "classHistory", "type", "serviceType", "priority", "subject", "period", "reasonCode", "reasonReference", "diagnosis", "hospitalization", "partOf"],
      Procedure: ["status", "statusReason", "category", "code", "subject", "encounter", "performedDateTime", "performedPeriod", "performedString", "performedAge", "performedRange", "reasonCode", "reasonReference", "bodySite", "outcome", "report", "complication", "complicationDetail", "followUp", "focalDevice", "usedReference", "usedCode", "note"],
      Observation: ["status", "category", "code", "subject", "encounter", "effectiveDateTime", "effectivePeriod", "effectiveTiming", "effectiveInstant", "issued", "valueQuantity", "valueCodeableConcept", "valueString", "valueBoolean", "valueInteger", "valueRange", "valueRatio", "valueSampledData", "valueTime", "valueDateTime", "valuePeriod", "dataAbsentReason", "interpretation", "note", "bodySite", "method", "specimen", "device", "referenceRange", "hasMember", "derivedFrom", "component"],
      DiagnosticReport: ["status", "category", "code", "subject", "encounter", "effectiveDateTime", "effectivePeriod", "issued", "specimen", "result", "imagingStudy", "conclusion", "conclusionCode"],
      Immunization: ["status", "statusReason", "vaccineCode", "patient", "occurrenceDateTime", "occurrenceString", "recorded", "primarySource", "reportOrigin", "manufacturer", "lotNumber", "expirationDate", "site", "route", "doseQuantity", "note", "reasonCode", "isSubpotent", "subpotentReason", "education", "programEligibility", "fundingSource", "reaction", "protocolApplied"],
      RelatedPerson: ["active", "patient", "relationship", "name", "telecom", "period"]
    };
    var type = resource.resourceType;
    if (!fields[type]) {
      if (contained && ["Medication", "Device", "Specimen", "Organization", "Practitioner", "PractitionerRole"].includes(type)) return projectDependency(resource, notices, blocked, securityExclusions, rootSourceKey);
      return null;
    }
    var projected = { resourceType: type };
    var excludedFields = Object.keys(resource).filter(function (field) {
      return !fields[type].includes(field) && !["resourceType", "id", "meta", "text", "contained", "extension", "modifierExtension"].includes(field) && !(type === "Patient" && field === "identifier");
    });
    if (excludedFields.length) notices.push(type + " contains fields outside the reviewed sharing allowlist; those fields were excluded. Review the source record if the omitted information may matter for emergency care.");
    if (contained && resource.id) projected.id = resource.id;
    fields[type].forEach(function (field) {
      if (!clean(resource[field])) return;
      if (type === "Patient" && field === "contact") return;
      var value = safeValue(resource[field], field);
      if (clean(value)) projected[field] = value;
    });
    var unresolvedIdentityReference = false;
    function checkReferenceShape(node, path) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(function (item, index) { checkReferenceShape(item, path + "[" + index + "]"); }); return; }
      if (node.identifier && !node.reference) {
        notices.push(type + " contains a reference represented only by an identifier; that reference was not copied.");
        if (/(^|\.)(subject|patient)$/.test(path) || ["MedicationRequest", "MedicationStatement"].includes(type) && /medicationReference/.test(path)) unresolvedIdentityReference = true;
      }
      Object.keys(node).forEach(function (key) { checkReferenceShape(node[key], path ? path + "." + key : key); });
    }
    fields[type].forEach(function (field) { if (clean(resource[field])) checkReferenceShape(resource[field], field); });
    if (unresolvedIdentityReference) { notices.push(type + " was excluded because a required patient or medication reference could not be resolved safely."); return null; }
    if (!contained) projected.id = "";
    if (resource.contained && resource.contained.length) {
      projected.contained = resource.contained.map(function (child) { return resourceProjection(child, options, notices, blocked, true, securityExclusions, rootSourceKey); }).filter(Boolean);
      if (!projected.contained.length) delete projected.contained;
    }
    if (type === "Patient") {
      var names = resource.name || [];
      var selected = names.find(function (name) { return name.use === "official"; }) || names[0];
      if (selected) projected.name = [nameProjection(selected)];
      ["birthDate", "gender"].forEach(function (field) { if (clean(resource[field])) projected[field] = resource[field]; });
      var contacts = [];
      (resource.contact || []).forEach(function (contact, index) {
        var key = sourceKey("Patient.contact", resource.id, index);
        var eligible = isExplicitContact(contact.relationship);
        var confirmed = (options.confirmedContacts || []).includes(key);
        if (!eligible && !confirmed) return;
        var value = { name: nameProjection(contact.name), relationship: safeValue(contact.relationship || []), telecom: safeValue((contact.telecom || []).filter(function (point) { return point.system === "phone"; }), "telecom") };
        Object.keys(value).forEach(function (field) { if (!clean(value[field]) || Array.isArray(value[field]) && !value[field].length) delete value[field]; });
        contacts.push(value);
        options.contactLabels.push({ key: key, name: (value.name && (value.name.text || [value.name.given || [], value.name.family || ""].flat().join(" "))) || "Name not recorded", relationship: relationshipText(contact.relationship), source: "Clinical record", confirmation: confirmed ? "Patient-confirmed" : "Relationship coded in source record" });
      });
      if (options.includePatientProvidedContact) {
        var addition = options.additions && options.additions.contact;
        if (addition && (addition.name || addition.relationship || addition.telephone)) {
          contacts.push({ name: { text: addition.name || "Name not recorded" }, relationship: [{ text: addition.relationship || "Emergency contact" }], telecom: addition.telephone ? [{ system: "phone", value: addition.telephone }] : [] });
          options.contactLabels.push({ key: "Patient-provided contact", name: addition.name || "Name not recorded", relationship: addition.relationship || "Emergency contact", source: "Patient-provided", confirmation: "Patient-provided for emergency sharing" });
        }
      }
      if (contacts.length) projected.contact = contacts;
      else delete projected.contact;
      if (options.includeMrn) {
        var candidate = (resource.identifier || []).find(function (identifier) { return identifierType(identifier) && identifier.value && mrnIssuer(identifier); });
        if (candidate) projected.identifier = [{ use: candidate.use, type: safeValue(candidate.type), system: candidate.system, value: candidate.value, assigner: { display: mrnIssuer(candidate) } }];
        else notices.push("Optional MRN was not included because no source-system MRN with a clear issuing source was available.");
      }
    }
    if (type === "RelatedPerson") {
      if (resource.active === false) { notices.push("An inactive RelatedPerson contact was excluded."); return null; }
      projected.name = (resource.name || []).map(nameProjection).filter(Boolean);
      projected.telecom = (resource.telecom || []).filter(function (point) { return point.system === "phone"; }).map(function (point) { return pick(point, ["system", "value", "use", "period"]); });
      var contactKey = sourceKey(type, resource.id, 0);
      var contactName = projected.name[0] && (projected.name[0].text || [projected.name[0].given || [], projected.name[0].family || ""].flat().join(" ")) || "Name not recorded";
      options.contactLabels.push({ key: contactKey, name: contactName, relationship: relationshipText(resource.relationship), source: "Clinical record", confirmation: (options.confirmedContacts || []).includes(contactKey) ? "Patient-confirmed" : "Relationship coded in source record" });
    }
    if (resource.meta && resource.meta.security && resource.meta.security.length) projected.meta = { security: safeValue(resource.meta.security, "security") };
    if (resource.text && resource.text.div) notices.push(resource.resourceType + " source narrative was not copied; only reviewed structured details and notes appear in the shared report.");
    if (containsAttachment(resource)) {
      notices.push(resource.resourceType + " contains an attachment that was not included in this shared report.");
      if (type === "DiagnosticReport" && !resource.conclusion && !(resource.result || []).length) {
        notices.push("A DiagnosticReport without structured conclusion or result references was excluded because its attachment could not be reviewed in this report.");
        blocked.push("A DiagnosticReport has no reviewable structured result outside its attachment; sharing is blocked because omission could make the report misleading.");
        return null;
      }
    }
    if (["MedicationRequest", "MedicationStatement"].includes(type) && !projected.medicationCodeableConcept && !projected.medicationReference) {
      notices.push(type + " was excluded because its medication could not be identified from an authorized, reviewable name or code.");
      return null;
    }
    normalizeVerifiedCodingDisplays(projected, notices);
    return projected;
  }
  function contactCandidates(patient, relatedPeople) {
    var output = [];
    (patient && patient.contact || []).forEach(function (contact, index) {
      var key = sourceKey("Patient.contact", patient.id, index);
      var name = contact.name && (contact.name.text || [contact.name.given || [], contact.name.family || ""].flat().join(" ")) || "Name not recorded";
      var phone = (contact.telecom || []).find(function (point) { return point.system === "phone"; });
      output.push({ key: key, name: name, relationship: relationshipText(contact.relationship), telephone: phone && phone.value || "", source: "Patient.contact", eligible: isExplicitContact(contact.relationship), active: true });
    });
    (relatedPeople || []).forEach(function (person) {
      var key = sourceKey("RelatedPerson", person.id, 0);
      var nameResource = Array.isArray(person.name) ? person.name[0] : person.name;
      var name = nameResource && (nameResource.text || [nameResource.given || [], nameResource.family || ""].flat().join(" ")) || "Name not recorded";
      var phone = (person.telecom || []).find(function (point) { return point.system === "phone"; });
      output.push({ key: key, name: name, relationship: relationshipText(person.relationship), telephone: phone && phone.value || "", source: "RelatedPerson", eligible: isExplicitContact(person.relationship), active: person.active !== false });
    });
    return output.filter(function (contact) { return contact.name !== "Name not recorded" || contact.telephone; });
  }
  function viewModel(bundle, sourceResources) {
    var resources = {};
    Object.keys(TYPE_KEYS).forEach(function (type) { resources[TYPE_KEYS[type]] = { records: [], state: sourceResources[TYPE_KEYS[type]] && sourceResources[TYPE_KEYS[type]].state || "unavailable", count: 0 }; });
    (bundle && bundle.entry || []).forEach(function (entry) {
      var resource = entry.resource;
      if (!resource || !TYPE_KEYS[resource.resourceType]) return;
      var key = TYPE_KEYS[resource.resourceType];
      resources[key].records.push(resource);
      resources[key].count++;
    });
    return { patient: (bundle.entry || []).map(function (entry) { return entry.resource; }).find(function (resource) { return resource && resource.resourceType === "Patient"; }), resources: resources, composition: (bundle.entry || []).map(function (entry) { return entry.resource; }).find(function (resource) { return resource && resource.resourceType === "Composition"; }) };
  }
  function approvalSnapshot(bundle) { return bundle ? JSON.stringify(bundle) : ""; }
  function approvalMatches(approved, bundle) { return !!approved && approved === approvalSnapshot(bundle); }
  function readableDetails(resource) {
    var output = [];
    function add(path, value) { if (clean(value) && String(value).trim()) output.push({ label: path.split(".").map(function (part) { return part.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, function (c) { return c.toUpperCase(); }); }).join(" · "), value: String(value) }); }
    function walk(value, path) {
      if (!clean(value)) return;
      if (Array.isArray(value)) { value.forEach(function (item) { walk(item, path); }); return; }
      if (typeof value !== "object") { add(path, value); return; }
      if (value.reference) { if (value.display) add(path, value.display); return; }
      if (Array.isArray(value.coding)) {
        var terms = value.coding.map(function (coding) { return coding.display || coding.code; }).filter(Boolean);
        if (value.text) terms.unshift(value.text);
        add(path, Array.from(new Set(terms)).join("; "));
        Object.keys(value).filter(function (key) { return !["coding", "text"].includes(key); }).forEach(function (key) { walk(value[key], path ? path + "." + key : key); });
        return;
      }
      if (clean(value.value) && (value.unit || value.code)) {
        add(path, value.value + " " + (value.unit || value.code));
        return;
      }
      Object.keys(value).forEach(function (key) {
        if (["resourceType", "id", "identifier", "reference", "system", "version", "extension", "modifierExtension", "text", "note", "fullUrl"].includes(key)) return;
        if (key === "meta") {
          (value.meta && value.meta.security || []).forEach(function (label) { walk(label, "security classification"); });
          return;
        }
        walk(value[key], path ? path + "." + key : key);
      });
    }
    Object.keys(resource || {}).forEach(function (key) {
      if (["resourceType", "id", "identifier", "text", "note"].includes(key)) return;
      walk(resource[key], key === "meta" ? "security classification" : key);
    });
    return output;
  }
  function containsAttachment(value) {
    if (!value || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.some(containsAttachment);
    if (value.resourceType === "Attachment" || Object.prototype.hasOwnProperty.call(value, "contentType") && (Object.prototype.hasOwnProperty.call(value, "data") || Object.prototype.hasOwnProperty.call(value, "url"))) return true;
    return Object.keys(value).some(function (key) { return key !== "meta" && key !== "text" && containsAttachment(value[key]); });
  }
  function projectDependency(resource, notices, blocked, securityExclusions, rootSourceKey) {
    var security = securityDisposition(resource);
    if (security.excluded) {
      notices.push(resource.resourceType + " was excluded from the shared report because it carries a " + security.reason + ".");
      if (resource.id) securityExclusions.contained.add(rootSourceKey + "#" + resource.id);
      return null;
    }
    inspectExtensions(resource, notices, blocked);
    var fields = { Medication: ["code", "form", "ingredient", "amount", "status"], Device: ["status", "type", "lotNumber", "serialNumber"], Specimen: ["type", "collection", "receivedTime", "condition"], Organization: ["active", "type", "name", "alias"], Practitioner: ["active", "name", "qualification"], PractitionerRole: ["active", "code", "specialty", "period"] }[resource.resourceType] || [];
    var excludedFields = Object.keys(resource).filter(function (field) { return !fields.includes(field) && !["resourceType", "id", "meta", "text", "contained", "extension", "modifierExtension"].includes(field); });
    if (excludedFields.length) notices.push(resource.resourceType + " dependency fields outside the reviewed sharing allowlist were excluded.");
    var out = { resourceType: resource.resourceType, id: resource.id };
    fields.forEach(function (field) { if (clean(resource[field])) out[field] = safeValue(resource[field], field); });
    if (resource.contained && resource.contained.length) out.contained = resource.contained.map(function (item) { return projectDependency(item, notices, blocked, securityExclusions, rootSourceKey); }).filter(Boolean);
    if (resource.meta && resource.meta.security && resource.meta.security.length) out.meta = { security: safeValue(resource.meta.security, "security") };
    return out;
  }
  function sourceIdentity(resource, baseUrl, fullUrl) {
    if (fullUrl) return fullUrl;
    return resource.resourceType + "/" + String(resource.id || "");
  }
  function referenceIdentity(reference, baseUrl) {
    if (reference.charAt(0) === "#") return { contained: true, key: reference.slice(1) };
    var match = reference.match(/(?:^|\/)([A-Z][A-Za-z]+)\/([^/?#]+)(?:\/_history\/[^/?#]+)?(?:[?#].*)?$/);
    if (!match) return null;
    var parsed = { key: decodeURIComponent(match[1] + "/" + match[2]), type: match[1], id: decodeURIComponent(match[2]) };
    if (/^https?:\/\//i.test(reference) && baseUrl) {
      try {
        var target = new URL(reference);
        var base = new URL(baseUrl);
        var prefix = base.pathname.replace(/\/$/, "");
        if (target.origin !== base.origin || prefix && target.pathname.indexOf(prefix + "/") !== 0) parsed.external = true;
      } catch (_) { parsed.external = true; }
    }
    return parsed;
  }
  function withReferenceRewrite(resource, idMap, sourceFullUrls, notices, omittedType, keep, baseUrl, securityExclusions, rootSourceKey) {
    function visit(node, owner, path, parent, parentKey) {
      return rewriteVisit(node, owner, path, parent, parentKey);
    }
    function rewriteVisit(node, owner, path, parent, parentKey) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { for (var i = node.length - 1; i >= 0; i--) rewriteVisit(node[i], owner, path.concat(i), node, i); return; }
      if (typeof node.reference === "string") {
        var original = node.reference;
        if (original.charAt(0) === "#") {
          var containedIds = new Set((owner.contained || []).map(function (item) { return item.id; }));
          if (!containedIds.has(original.slice(1))) {
            var containedPath = path.join(".");
            var restrictedContained = securityExclusions.contained.has(rootSourceKey + "#" + original.slice(1));
            delete node.reference;
            notices.push(omittedType + " had a missing contained reference; the affected information was omitted.");
            if (/medicationReference|(^|\.)(patient|subject)$|(^|\.)(hasMember)$/.test(containedPath) || omittedType === "DiagnosticReport" && /result/.test(containedPath)) {
              keep.drop = "Required contained clinical dependency could not be resolved.";
              if (restrictedContained) keep.safetyBlock = "Excluding a restricted or unknown-security contained resource leaves a required clinical dependency unresolved.";
            }
          }
        } else {
          var mapped = sourceFullUrls.get(original);
          var parsed = referenceIdentity(original, baseUrl);
          if (!mapped && parsed && parsed.key && !parsed.external) mapped = idMap.get(parsed.key);
          if (mapped) { node.reference = "urn:uuid:" + mapped; delete node.display; }
          else {
            var pathText = path.join(".");
            var isMedication = omittedType === "MedicationRequest" && /medicationReference/.test(pathText);
            var essential = isMedication && !keep.medicationCodeableConcept || /(^|\.)(patient|subject)$/.test(pathText) || /(^|\.)(hasMember)$/.test(pathText) || omittedType === "DiagnosticReport" && /result/.test(pathText);
            var restrictedDependency = securityExclusions.resources.has(parsed && parsed.key) || securityExclusions.fullUrls.has(original);
            delete node.reference;
            if (node.display && (!parsed || !["Practitioner", "PractitionerRole", "Organization"].includes(parsed.type))) node.display = String(node.display);
            else delete node.display;
            notices.push(omittedType + " has an unresolved " + (parsed && parsed.type || "source") + " reference; the reference was omitted from the shared document.");
            if (essential) {
              keep.drop = "Required clinical dependency could not be resolved.";
              if (restrictedDependency) keep.safetyBlock = "Excluding a restricted or unknown-security resource leaves a required clinical dependency unresolved.";
            }
          }
        }
        if (!Object.keys(node).length && parent) { if (Array.isArray(parent)) parent.splice(parentKey, 1); else delete parent[parentKey]; return; }
      }
      Object.keys(node).forEach(function (key) { if (key !== "reference") rewriteVisit(node[key], owner, path.concat(key), node, key); });
    }
    visit(resource, resource, []);
  }
  function appendNote(notes, resource, sourceId, date) {
    (resource.note || []).forEach(function (note) {
      if (note && note.text && String(note.text).trim()) notes.push({ sourceType: resource.resourceType, sourceId: sourceId, date: date || "", text: String(note.text).trim() });
    });
  }
  function sectionItemNarrative(resource, conditions) {
    var values = [];
    function add(value) { if (value && String(value).trim()) values.push(String(value).trim()); }
    var type = resource.resourceType;
    if (type === "AllergyIntolerance") {
      add(Core.conceptText(resource.code) || "Substance not recorded");
      add(Core.allergyEntryLabel(resource));
      (resource.reaction || []).forEach(function (reaction) { add((reaction.manifestation || []).map(Core.conceptText).filter(Boolean).join(", ")); });
    } else if (type === "Condition") {
      add(Core.conceptText(resource.code) || "Condition not recorded");
      add("Status: " + (Core.conceptText(resource.clinicalStatus) || "not recorded"));
      if (Core.conditionState(resource) === "unclassified") add("Clinical status classification: uncertain");
      add(resource.onsetDateTime && "Onset: " + Core.dateLabel(resource.onsetDateTime));
    } else if (type === "MedicationRequest" || type === "MedicationStatement") {
      var medication = Core.medicationSummary(resource, "urn:uuid:patient");
      add(medication.name); add(medication.provenance); add("Status: " + medication.status);
      add("Dose: " + (medication.dose || "not recorded")); add("Route: " + (medication.route || "not recorded"));
      add("Frequency: " + (medication.frequency || "not recorded"));
      add(medication.dates.join("; ") || "Medication dates not recorded");
    } else if (type === "Observation") {
      var finding = Core.finding(resource);
      add(finding.name); add(finding.value); add(finding.date && "Date: " + Core.dateLabel(finding.date));
      add(finding.referenceRange && "Reference range: " + finding.referenceRange);
      add(finding.interpretation && "Interpretation: " + finding.interpretation);
    } else if (type === "DiagnosticReport") {
      add(Core.conceptText(resource.code) || "Diagnostic report"); add("Status: " + (resource.status || "not recorded"));
      add(resource.effectiveDateTime || resource.effectivePeriod && resource.effectivePeriod.start ? "Date: " + Core.dateLabel(resource.effectiveDateTime || resource.effectivePeriod.start) : "Date not recorded");
      add(resource.conclusion);
    } else if (type === "Immunization") {
      add(Core.conceptText(resource.vaccineCode) || "Vaccine not recorded");
      add(resource.occurrenceDateTime && "Date: " + Core.dateLabel(resource.occurrenceDateTime));
      add("Status: " + (resource.status || "not recorded"));
    } else if (type === "Procedure") {
      add(Core.conceptText(resource.code) || "Procedure not recorded");
      add(resource.performedDateTime && "Date: " + Core.dateLabel(resource.performedDateTime));
      add("Status: " + (resource.status || "not recorded"));
      add(resource.outcome && "Outcome: " + Core.conceptText(resource.outcome));
      add(resource.complication && "Complication: " + Core.conceptText(resource.complication));
    } else if (type === "Encounter") {
      var detail = Core.encounterDetails(resource, conditions);
      add(detail.date); add(detail.type); add("Reason: " + detail.reason); add("Associated diagnosis: " + detail.diagnosis);
      add("Outcome/disposition: " + detail.outcome); add("Status: " + detail.status);
    } else if (type === "RelatedPerson") {
      var name = resource.name && resource.name[0];
      add(name && (name.text || [name.given || [], name.family || ""].flat().join(" ")));
      add((resource.relationship || []).map(Core.conceptText).filter(Boolean).join(", "));
    }
    return values.filter(Boolean).join(" · ");
  }
  function sectionText(title, rows, state, excluded, conditions) {
    var paragraphs = [];
    if (rows.length) {
      rows.forEach(function (entry) {
        var summary = sectionItemNarrative(entry.resource, conditions);
        if (summary) paragraphs.push("<p>" + escapeXhtml(summary) + "</p>");
      });
      if (state !== "ok") paragraphs.unshift("<p>Information could not be fully retrieved; this section may be incomplete.</p>");
    } else {
      var message = excluded ? "This information was excluded by patient choice." : state !== "ok" ? "Information could not be fully retrieved; this section may be incomplete." : "No entries were returned. This does not confirm that no relevant information exists.";
      paragraphs.push("<p>" + escapeXhtml(message) + "</p>");
    }
    return { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\">" + paragraphs.join("") + "</div>" };
  }
  function pruneDanglingReferences(items, notices) {
    var changed = true;
    while (changed) {
      changed = false;
      var available = new Set(items.map(function (item) { return "urn:uuid:" + item.newId; }));
      var kept = [];
      items.forEach(function (item) {
        var drop = false;
        function visit(node, path, parent, parentKey) {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node)) { for (var i = node.length - 1; i >= 0; i--) visit(node[i], path.concat(i), node, i); return; }
          if (typeof node.reference === "string" && node.reference.indexOf("urn:uuid:") === 0 && !available.has(node.reference)) {
            var pathText = path.join(".");
            var type = item.resource.resourceType;
            var required = type === "MedicationRequest" && /medicationReference/.test(pathText) && !item.resource.medicationCodeableConcept ||
              /(^|\.)(patient|subject)$/.test(pathText) || /(^|\.)(hasMember)$/.test(pathText) || type === "DiagnosticReport" && /result/.test(pathText);
            if (required) drop = true;
            delete node.reference;
            delete node.display;
            if (!Object.keys(node).length && parent) { if (Array.isArray(parent)) parent.splice(parentKey, 1); else delete parent[parentKey]; return; }
            notices.push(type + " had a reference to an excluded resource; that optional reference was removed.");
          }
          Object.keys(node).forEach(function (key) { if (key !== "reference") visit(node[key], path.concat(key), node, key); });
        }
        visit(item.resource, [], null, null);
        if (drop) {
          changed = true;
          notices.push(item.resource.resourceType + " was excluded because a required clinical dependency was not included.");
        } else kept.push(item);
      });
      items.splice(0, items.length, ...kept);
    }
  }
  function createDocumentBundle(report, resourcesByKey, additions, choices, uuidFactory) {
    if (typeof choices === "function") { uuidFactory = choices; choices = {}; }
    choices = choices || {};
    var uuid = uuidFactory || function () { return globalThis.crypto.randomUUID(); };
    var notices = [];
    var blocked = [];
    var contactLabels = [];
    var securityExclusions = { resources: new Set(), fullUrls: new Set(), contained: new Set() };
    var options = { confirmedContacts: choices.confirmedContacts || [], includePatientProvidedContact: true, includeMrn: choices.includeMrn === true, includeImmunizations: choices.includeImmunizations !== false, additions: additions || {}, contactLabels: contactLabels };
    var input = [{ resource: report.patient, fullUrl: "", key: "patient", uuidKey: "Patient/patient" }];
    var routineEncounterCount = 0;
    var routineEncounterNotice = "";
    var excludedVitalCount = 0;
    var sourceConditions = resourcesByKey.conditions && resourcesByKey.conditions.records || [];
    Object.keys(TYPE_KEYS).forEach(function (type) {
      if (type === "Immunization" && !options.includeImmunizations) return;
      var key = TYPE_KEYS[type];
      ((resourcesByKey[key] && resourcesByKey[key].records) || []).forEach(function (resource, index) {
        if (type === "Observation" && Core.isVitalSignObservation(resource)) { excludedVitalCount++; return; }
        if (type === "Encounter") {
          var classification = Core.encounterClassification(resource, sourceConditions);
          if (classification.category === "routine") { routineEncounterCount++; return; }
        }
        if (type === "RelatedPerson" && !isExplicitContact(resource.relationship) && !options.confirmedContacts.includes(sourceKey(type, resource.id, 0))) return;
        input.push({ resource: resource, fullUrl: resource.fullUrl || "", key: key, uuidKey: resource.fullUrl || (resource.id ? type + "/" + resource.id : type + "/" + key + "#" + index) });
      });
    });
    if (routineEncounterCount) {
      routineEncounterNotice = routineEncounterCount + " retrieved routine encounters were not included in the shared emergency report because they had no documented emergency/inpatient indicator, reason, diagnosis, hospitalization details, or link to an active recorded condition. Source FHIR records were not changed.";
      notices.push(routineEncounterNotice);
    }
    if (excludedVitalCount) notices.push(excludedVitalCount + " vital-sign Observation(s) were excluded under EmergencyReady policy.");
    input.forEach(function (item) { inspectExtensions(item.resource, notices, blocked); });
    var projected = [];
    var sourceFullUrls = new Map();
    var idMap = new Map();
    var originals = new Map();
    input.forEach(function (item) {
      var source = item.resource;
      var sourceKeyValue = sourceIdentity(source, "", item.fullUrl);
      var key = source.resourceType + "/" + String(source.id || "");
      if (source.id && originals.has(key)) {
        if (JSON.stringify(originals.get(key)) !== JSON.stringify(source)) blocked.push("Duplicate source identities make reference mapping ambiguous for " + source.resourceType + ".");
        return;
      }
      if (source.id) originals.set(key, source);
      if (securityDisposition(source).excluded) {
        securityExclusions.resources.add(key);
        if (item.fullUrl) securityExclusions.fullUrls.add(item.fullUrl);
      }
      var resource = resourceProjection(source, options, notices, blocked, false, securityExclusions, key);
      if (!resource) { if (!TYPE_KEYS[source.resourceType]) notices.push(source.resourceType + " was not included because its resource type is outside the approved sharing policy."); return; }
      resource.id = uuid("resource:" + item.uuidKey);
      var newId = resource.id;
      if (source.id) idMap.set(key, newId);
      if (item.fullUrl) sourceFullUrls.set(item.fullUrl, newId);
      appendNote(options.notes || (options.notes = []), source, source.id || source.resourceType, Core.resultDate(source));
      projected.push({ resource: resource, original: source, key: key, newId: newId });
    });
    var ready = [];
    projected.forEach(function (item) {
      var localChoices = { medicationCodeableConcept: item.resource.medicationCodeableConcept, drop: "", safetyBlock: "" };
      withReferenceRewrite(item.resource, idMap, sourceFullUrls, notices, item.resource.resourceType, localChoices, report.serverUrl, securityExclusions, item.key);
      if (localChoices.safetyBlock) blocked.push(localChoices.safetyBlock);
      if (localChoices.drop) notices.push(item.resource.resourceType + " was excluded because " + localChoices.drop);
      else ready.push(item);
    });
    pruneDanglingReferences(ready, notices);
    if (!ready.some(function (item) { return item.resource.resourceType === "Patient"; })) throw new Error("The approved report must include patient identity.");
    if (blocked.length) throw new Error("Sharing is blocked by a privacy/security review requirement: " + Array.from(new Set(blocked)).join(" "));
    var entryList = ready.map(function (item) { return { fullUrl: "urn:uuid:" + item.newId, resource: item.resource }; });
    var patientResource = entryList.find(function (entry) { return entry.resource.resourceType === "Patient"; });
    if (!patientResource.resource.name || !patientResource.resource.name.some(function (name) { return !!(name.text || name.family || name.given && name.given.length); })) {
      throw new Error("The IPS Patient profile requires a patient name. No name was available in the reviewed record, so a shareable IPS document cannot be created without inventing identity information.");
    }
    function ofTypes(types) { var accepted = Array.isArray(types) ? types : [types]; return entryList.filter(function (entry) { return accepted.includes(entry.resource.resourceType); }); }
    var originalStates = function (keys) {
      var values = keys.map(function (key) { return (resourcesByKey[key] && resourcesByKey[key].state) || "unavailable"; });
      if (values.includes("partial") || values.some(function (state) { return ["failed", "unavailable"].includes(state); })) return "partial";
      return "ok";
    };
    function section(title, code, rows, state, excluded, narrativeConditions) {
      var value = { title: title, code: code ? { coding: [{ system: "http://loinc.org", code: code, display: IPS_SECTION_DISPLAYS[code] || title }] } : { text: title } };
      if (rows.length) value.entry = rows.map(function (entry) { return { reference: entry.fullUrl }; });
      else value.emptyReason = { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: excluded ? "withheld" : "unavailable", display: excluded ? "Excluded by patient choice" : "No information available" }] };
      value.text = sectionText(title, rows, state, excluded, narrativeConditions || sourceConditions);
      return value;
    }
    var sections = [
      section("Problems", "11450-4", ofTypes("Condition"), originalStates(["conditions"])),
      section("Allergies and intolerances", "48765-2", ofTypes("AllergyIntolerance"), originalStates(["allergies"])),
      section("Medication summary", "10160-0", ofTypes(["MedicationRequest", "MedicationStatement"]), originalStates(["prescriptions", "reportedMeds"])),
      section("Immunizations", "11369-6", options.includeImmunizations ? ofTypes("Immunization") : [], options.includeImmunizations ? originalStates(["immunizations"]) : "ok", !options.includeImmunizations),
      section("Results", "30954-2", ofTypes(["Observation", "DiagnosticReport"]), originalStates(["observations", "reports"])),
      section("Procedures", "47519-4", ofTypes("Procedure"), originalStates(["procedures"]))
    ];
    sections.push(section("Significant and potentially relevant encounters", null, ofTypes("Encounter"), originalStates(["encounters"]), false, sourceConditions));
    var contactRows = ofTypes("RelatedPerson").concat(entryList.filter(function (entry) { return entry.resource.resourceType === "Patient" && entry.resource.contact; }));
    var contactSection = { title: "Emergency contact", code: { text: "Emergency contact" } };
    if (contactRows.length) contactSection.entry = contactRows.map(function (entry) { return { reference: entry.fullUrl }; });
    else contactSection.emptyReason = { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: "unavailable", display: "No eligible or patient-confirmed contact was included" }] };
    if (contactLabels.length) contactSection.text = { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\"><p>" + escapeXhtml(contactLabels.map(function (contact) { return contact.name + " — " + contact.relationship + " · " + contact.source + " · " + contact.confirmation; }).join("; ")) + "</p></div>" };
    sections.push(contactSection);
    if (routineEncounterNotice) sections.push({ title: "Other retrieved encounters not included", code: { text: "Other retrieved encounters not included" }, text: { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\"><p>" + escapeXhtml(routineEncounterNotice) + "</p></div>" } });
    if (options.notes && options.notes.length) sections.push({ title: "Clinical notes included", code: { text: "Reviewed clinical notes" }, text: { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\">" + options.notes.map(function (note) { return "<p><b>" + escapeXhtml(note.sourceType + (note.date ? " · " + note.date : "")) + ":</b> " + escapeXhtml(note.text) + "</p>"; }).join("") + "</div>" } });
    var patientEntry = patientResource;
    var additionsNarrative = [];
    if (additions && additions.contact && (additions.contact.name || additions.contact.relationship || additions.contact.telephone)) additionsNarrative.push("Patient-provided emergency contact: " + [additions.contact.name, additions.contact.relationship, additions.contact.telephone].filter(Boolean).join("; "));
      if (additions && additions.note) additionsNarrative.push("Patient-provided flag or clarification (not clinician-verified; clinical record unchanged): " + additions.note);
    if (additionsNarrative.length) sections.push({ title: "Patient-provided information", code: { coding: [{ system: "http://loinc.org", code: "81338-6", display: "Patient personal characteristics Narrative" }] }, text: { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\">" + additionsNarrative.map(function (note) { return "<p>" + escapeXhtml(note) + "</p>"; }).join("") + "</div>" } });
    if (notices.length) sections.push({ title: "Sharing scope and omissions", code: { text: "Sharing scope and omissions" }, text: { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\">" + Array.from(new Set(notices)).map(function (note) { return "<p>" + escapeXhtml(note) + "</p>"; }).join("") + "</div>" } });
    var composition = { resourceType: "Composition", id: uuid("composition"), meta: { profile: [IPS + "/StructureDefinition/Composition-uv-ips|" + IPS_VERSION] }, status: "final", type: { coding: [{ system: "http://loinc.org", code: "60591-5", display: "Patient summary Document" }] }, subject: { reference: patientEntry.fullUrl }, date: report.generatedAt, author: [{ reference: patientEntry.fullUrl, display: "Patient-approved EmergencyReady summary" }], title: "International Patient Summary", text: { status: "generated", div: "<div xmlns=\"http://www.w3.org/1999/xhtml\"><p>International Patient Summary prepared by EmergencyReady from the patient-approved, policy-filtered report.</p></div>" }, section: sections };
    var bundle = { resourceType: "Bundle", id: uuid("bundle"), meta: { profile: [IPS + "/StructureDefinition/Bundle-uv-ips|" + IPS_VERSION] }, identifier: { system: "urn:ietf:rfc:3986", value: "urn:uuid:" + uuid("bundle-identifier") }, type: "document", timestamp: report.generatedAt, entry: [{ fullUrl: "urn:uuid:" + composition.id, resource: composition }].concat(entryList) };
    var errors = validateDocumentBundle(bundle);
    if (errors.length) throw new Error("The approved report could not be assembled safely: " + errors.join(" "));
    return bundle;
  }
  function validateDocumentBundle(bundle) {
    var errors = [];
    var entries = bundle && bundle.entry || [];
    if (!bundle || bundle.resourceType !== "Bundle" || bundle.type !== "document") errors.push("Bundle must be a document.");
    if (!entries.length || !entries[0].resource || entries[0].resource.resourceType !== "Composition") errors.push("Composition must be first.");
    var byFullUrl = new Map(entries.map(function (entry) { return [entry.fullUrl, entry.resource]; }));
    if (byFullUrl.size !== entries.length) errors.push("Bundle fullUrls must be unique.");
    entries.forEach(function (entry) {
      var resource = entry.resource || {};
      if (!entry.fullUrl || !UUID_RE.test(String(entry.fullUrl).replace(/^urn:uuid:/, ""))) errors.push("Every document entry needs a UUID fullUrl.");
      if (resource.id && entry.fullUrl !== "urn:uuid:" + resource.id) errors.push("Resource id and fullUrl must match.");
      walkAllReferences(resource, function (reference, owner) {
        if (reference.charAt(0) === "#") {
          if (!(owner.contained || []).some(function (item) { return item.id === reference.slice(1); })) errors.push("Contained reference does not resolve: " + reference);
        } else if (reference.indexOf("urn:uuid:") === 0) {
          if (!byFullUrl.has(reference)) errors.push("Internal reference does not resolve: " + reference);
        } else errors.push("A retained reference is not local to this document: " + reference);
      });
    });
    var composition = entries[0] && entries[0].resource;
    if (!composition || !byFullUrl.has(composition.subject && composition.subject.reference)) errors.push("Composition subject must resolve to an included patient.");
    (composition && composition.section || []).forEach(function (section) { (section.entry || []).forEach(function (ref) { if (!byFullUrl.has(ref.reference)) errors.push("Composition section reference does not resolve."); }); });
    return errors;
  }
  function walkAllReferences(value, callback, owner) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(function (item) { walkAllReferences(item, callback, owner); }); return; }
    var currentOwner = owner || value;
    if (value.reference) callback(value.reference, currentOwner);
    Object.keys(value).forEach(function (key) { if (key !== "reference") walkAllReferences(value[key], callback, currentOwner); });
  }
  function escapeXhtml(value) { return String(value).replace(/[&<>"']/g, function (character) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&apos;" })[character]; }); }
  return { createDocumentBundle: createDocumentBundle, validateDocumentBundle: validateDocumentBundle, isExplicitContact: isExplicitContact, identifierType: identifierType, mrnIssuer: mrnIssuer, contactCandidates: contactCandidates, viewModel: viewModel, approvalSnapshot: approvalSnapshot, approvalMatches: approvalMatches, readableDetails: readableDetails, TYPE_KEYS: TYPE_KEYS };
}));
