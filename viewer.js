(function () {
  "use strict";
  document.addEventListener("DOMContentLoaded", function () { openSharedReport().catch(showFailure); });

  async function openSharedReport() {
    var payload = EmergencyCore.decodeShlink(location.hash);
    var jose = await import("https://cdn.jsdelivr.net/npm/jose@4.15.5/+esm");
    var manifest = await requestManifest(payload.url);
    var encrypted = await encryptedFile(manifest);
    var decrypted = await jose.compactDecrypt(encrypted, EmergencyCore.decodeBase64url(payload.key));
    var bundle;
    try { bundle = JSON.parse(new TextDecoder().decode(decrypted.plaintext)); }
    catch (_) { throw new Error("The shared document could not be read. Ask the patient to create a new link."); }
    if (!bundle || bundle.resourceType !== "Bundle" || !Array.isArray(bundle.entry)) throw new Error("The shared document is not a FHIR document Bundle.");
    render(bundle);
  }

  async function requestManifest(url) {
    var response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ recipient: "Emergency department healthcare professional", embeddedLengthMax: 0 }), referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error(response.status === 404 ? "This share link is no longer available." : "The hosting service could not retrieve this report. Try again later.");
    return response.json();
  }
  async function encryptedFile(manifest) {
    var file = manifest && manifest.files && manifest.files[0];
    if (!file) throw new Error("The hosting service did not return a shared document.");
    if (file.embedded) return typeof file.embedded === "string" ? file.embedded : JSON.stringify(file.embedded);
    var locationUrl = file.location || file.url;
    if (!locationUrl) throw new Error("The hosting service returned an unsupported file reference.");
    var response = await fetch(locationUrl, { method: "GET", referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error("The encrypted report could not be downloaded.");
    return response.text();
  }
  function render(bundle) {
    var entries = bundle.entry || [];
    var composition = entries.length && entries[0].resource && entries[0].resource.resourceType === "Composition" ? entries[0].resource : entries.map(function (e) { return e.resource; }).find(function (r) { return r && r.resourceType === "Composition"; });
    if (!composition) throw new Error("This document does not contain a summary composition.");
    var patientRef = composition.subject && composition.subject.reference;
    var patient = entries.map(function (e) { return e.resource; }).find(function (r) { return r && r.resourceType === "Patient" && ("urn:uuid:" + r.id === patientRef || "Patient/" + r.id === patientRef); });
    if (!patient) throw new Error("The shared summary does not include patient identity information.");
    var resources = entries.map(function (e) { return e.resource; }).filter(Boolean);
    var name = EmergencyCore.displayName(patient);
    document.getElementById("viewer-generated").textContent = composition.date ? "Generated " + EmergencyCore.dateLabel(composition.date) + " · " + composition.title : composition.title || "Generation date not recorded";
    var groups = [
      card("Patient", [record(name, [patient.birthDate ? "Date of birth: " + EmergencyCore.dateLabel(patient.birthDate) : "Date of birth not recorded", patient.gender && "Gender: " + patient.gender, patient.identifier && patient.identifier[0] && "Source-system MRN: " + patient.identifier[0].value + " · Issued by " + (patient.identifier[0].assigner && patient.identifier[0].assigner.display || "source not recorded")].filter(Boolean))], true),
      card("Information availability", availabilityContent(composition), true),
      card("Allergies & reactions", fromResources(resources, "AllergyIntolerance", allergy), true),
      card("Medical conditions", conditionList(resources, "active"), true),
      card("Resolved or unclassified conditions", conditionList(resources, "history"), false),
      card("Medication information", medicationContent(resources, patient), true),
      card("Emergency contact", contactContent(patient, resources, composition), true),
      card("Emergency contact confirmation", fromNarrative(composition, "Emergency contact"), false),
      card("Significant previous encounters", encounterList(resources, true), false),
      card("Potentially relevant, unclassified encounters", encounterList(resources, "potential"), false),
      card("Other retrieved encounters not included", fromNarrative(composition, "Other retrieved encounters not included"), false),
      card("Previous procedures", procedureList(resources, true), false),
      card("Other procedures in shared document", procedureList(resources, false), false),
      card("Investigations & results", investigationContent(resources, composition), false),
      card("Clinical notes included", fromNarrative(composition, "Clinical notes included"), false),
      card("Sharing scope and omissions", fromNarrative(composition, "Sharing scope and omissions"), true),
      card("Immunizations", fromResources(resources, "Immunization", immunization), false),
      card("Patient-provided information", fromNarrative(composition, "Patient-provided information"), false),
      card("Included clinical record details", includedDetails(resources), true)
    ];
    var host = document.getElementById("viewer-content");
    host.innerHTML = groups.join("");
    document.getElementById("viewer-loading").hidden = true;
    document.getElementById("viewer-report").hidden = false;
  }
  function card(title, content, open) { return '<details class="report-section" ' + (open ? "open" : "") + '><summary><span>' + escapeHtml(title) + '</span></summary><div class="report-content">' + (content || '<p class="empty">No information included.</p>') + '</div></details>'; }
  function fromResources(resources, types, formatter) {
    var accepted = Array.isArray(types) ? types : [types];
    var list = resources.filter(function (r) { return accepted.indexOf(r.resourceType) >= 0; });
    return list.map(formatter).join("");
  }
  function record(title, details) { return '<article class="clinical-item"><strong>' + escapeHtml(title) + '</strong>' + (details || []).map(function (text) { return '<p>' + escapeHtml(text) + '</p>'; }).join("") + '</article>'; }
  function source(resource) { return [resource.resourceType, EmergencyCore.resultDate(resource) && EmergencyCore.dateLabel(EmergencyCore.resultDate(resource))].filter(Boolean).join(" · "); }
  function allergy(r) { var reactions = (r.reaction || []).map(function (x) { return [(x.manifestation || []).map(EmergencyCore.conceptText).filter(Boolean).join(", "), x.severity && "Severity: " + x.severity].filter(Boolean).join(" · "); }).filter(Boolean).join("; "); return record(EmergencyCore.conceptText(r.code) || "Substance not recorded", [EmergencyCore.allergyEntryLabel(r), reactions && "Reaction: " + reactions, r.clinicalStatus && "Status: " + EmergencyCore.conceptText(r.clinicalStatus), source(r)].filter(Boolean)); }
  function condition(r) { return record(EmergencyCore.conceptText(r.code) || "Condition not recorded", ["Status: " + (r.clinicalStatus ? EmergencyCore.conceptText(r.clinicalStatus) : "not recorded"), r.onsetDateTime && "Since " + EmergencyCore.dateLabel(r.onsetDateTime), source(r)].filter(Boolean)); }
  function conditionList(resources, category) { var list = resources.filter(function (r) { return r.resourceType === "Condition" && (category === "active" ? EmergencyCore.conditionState(r) === "active" : EmergencyCore.conditionState(r) !== "active"); }); return list.map(condition).join("") || '<p class="empty">No conditions in this category were included.</p>'; }
  function medicationContent(resources, patient) {
    var patientReference = "urn:uuid:" + patient.id;
    var meds = resources.filter(function (r) { return ["MedicationRequest", "MedicationStatement"].includes(r.resourceType); }).map(function (r) { return {resource: r, info: EmergencyCore.medicationSummary(r, patientReference)}; });
    if (!meds.length) return '<p class="empty">No medication entries were included.</p>';
    function rows(category) { return meds.filter(function (m) { return m.info.category === category; }).map(function (m) { var x = m.info; return record(x.name, [x.provenance, "Status: " + x.status, "Dosage: " + (x.dose || "Not recorded"), "Route: " + (x.route || "Not recorded"), "Frequency: " + (x.frequency || "Not recorded"), x.dates.length ? x.dates.join(" · ") : "Medication dates not recorded", x.missing.length ? "Missing or uncertain: " + x.missing.join(", ") : "", source(m.resource)].filter(Boolean)); }).join(""); }
    var primary = ["Active prescriptions", "Patient-reported medications"].map(function (category) { var content = rows(category); return content ? '<h3 class="result-group-title">' + escapeHtml(category) + '</h3>' + content : ""; }).join("");
    var secondary = ["Discontinued prescriptions", "Completed prescriptions", "Prescriptions · status uncertain", "Medication statements · reporter uncertain"].map(function (category) { var content = rows(category); return content ? '<details class="other-history"><summary>' + escapeHtml(category) + '</summary>' + content + '</details>' : ""; }).join("");
    return primary + secondary;
  }
  function encounter(r, conditions) { var d = EmergencyCore.encounterDetails(r, conditions), classification = EmergencyCore.encounterClassification(r, conditions); return record(d.significance + " · " + d.type, [d.date, "Reason: " + d.reason, "Associated diagnosis: " + d.diagnosis, "Outcome/disposition: " + d.outcome, "Status: " + d.status, classification.indicators.length ? "Documented indicators: " + classification.indicators.join(", ") : ""]); }
  function encounterList(resources, category) { var conditions = resources.filter(function (r) { return r.resourceType === "Condition"; }); var list = resources.filter(function (r) { return r.resourceType === "Encounter" && EmergencyCore.encounterClassification(r, conditions).category === (category === true ? "significant" : category); }); var items = list.map(function (r) { return encounter(r, conditions); }).join(""); return (items || '<p class="empty">No encounters in this category were included.</p>') + (category === "potential" && list.length ? '<p class="fineprint">Included because the source records a reason, diagnosis, hospitalization details, or association with an active recorded condition. This rule may miss clinically important events.</p>' : ''); }
  function procedure(r, encounters, conditions) { var d = EmergencyCore.procedureDetails(r, encounters, conditions); return record(d.name, [d.date, r.status ? "Status: " + r.status : "Status not recorded", "Reason: " + d.reason, "Outcome: " + d.outcome, "Complications: " + d.complications, "Follow-up: " + d.followUp]); }
  function procedureList(resources, significant) { var encounters = resources.filter(function (r) { return r.resourceType === "Encounter"; }); var conditions = resources.filter(function (r) { return r.resourceType === "Condition"; }); return resources.filter(function (r) { return r.resourceType === "Procedure" && EmergencyCore.procedureIsSignificant(r, encounters) === significant; }).map(function (r) { return procedure(r, encounters, conditions); }).join("") || '<p class="empty">No procedures in this category were included.</p>'; }
  function investigationContent(resources, composition) {
    var observations = resources.filter(function (r) { return r.resourceType === "Observation"; });
    var reports = resources.filter(function (r) { return r.resourceType === "DiagnosticReport"; });
    var conditions = resources.filter(function (r) { return r.resourceType === "Condition"; });
    var groups = EmergencyCore.investigationGroups(observations, reports, conditions, composition.date);
    function render(r) { if (r.resourceType === "DiagnosticReport") return record(EmergencyCore.conceptText(r.code) || "Diagnostic report", [r.conclusion || "Report conclusion not recorded", r.status ? "Status: " + r.status : "Status not recorded", EmergencyCore.resultDate(r) ? EmergencyCore.dateLabel(EmergencyCore.resultDate(r)) : "Date not recorded"]); var f = EmergencyCore.finding(r); return record(f.name, [f.value, f.date ? EmergencyCore.dateLabel(f.date) : "Date not recorded", f.referenceRange ? "Reference range: " + f.referenceRange : "Reference range not recorded", f.interpretation ? "Interpretation: " + f.interpretation : "Interpretation not recorded"]); }
    var associated = groups.associations.map(function (group) { return '<h3 class="result-group-title">' + escapeHtml(group.association + " results associated with documented " + group.condition) + '</h3><p class="fineprint">Organizational association only; not a recommendation.</p>' + group.results.map(render).join(""); }).join("");
    var other = groups.other.length ? '<details class="other-history"><summary>Other results (' + groups.other.length + ')</summary>' + groups.other.map(render).join("") + '</details>' : "";
    return associated + other + '<p class="fineprint">Results are shown with their recorded dates when available and ordered newest first within each group. Associations use documented condition and result names only; they are organizational and not recommendations.</p>';
  }
  function immunization(r) { return record(EmergencyCore.conceptText(r.vaccineCode) || "Vaccine not recorded", [r.occurrenceDateTime && EmergencyCore.dateLabel(r.occurrenceDateTime), r.status && "Status: " + r.status, source(r)].filter(Boolean)); }
  function fromNarrative(composition, title) { var section = (composition.section || []).find(function (s) { return s.title === title && s.text && s.text.div; }); if (!section) return ""; var parser = new DOMParser(); var doc = parser.parseFromString(section.text.div, "text/html"); return Array.from(doc.body.querySelectorAll("p")).map(function (p) { return record(title, [p.textContent]); }).join(""); }
  function includedDetails(resources) { return resources.filter(function (r) { return r.resourceType !== "Patient" && r.resourceType !== "Composition"; }).map(function (resource) { var details = EmergencySharing.readableDetails(resource); return details.length ? record(resource.resourceType + (EmergencyCore.resultDate(resource) ? " · " + EmergencyCore.dateLabel(EmergencyCore.resultDate(resource)) : ""), details.map(function (detail) { return detail.label + ": " + detail.value; })) : ""; }).join("") || '<p class="empty">No additional structured clinical details were included.</p>'; }
  function availabilityContent(composition) {
    var special = ["Patient-provided information", "Clinical notes included", "Emergency contact", "Sharing scope and omissions"];
    var notes = (composition.section || []).filter(function (section) { return special.indexOf(section.title) < 0 && (section.emptyReason || section.text); }).map(function (section) {
      var detail = [];
      if (section.emptyReason && section.emptyReason.coding && section.emptyReason.coding[0]) detail.push(section.emptyReason.coding[0].display || "No information available");
      if (section.text && section.text.div) { var doc = new DOMParser().parseFromString(section.text.div, "text/html"); detail.push(doc.body.textContent.trim()); }
      return record(section.title || "Section", detail);
    });
    return notes.join("") || '<p class="empty">No retrieval exceptions were recorded in this document. The report may still be incomplete or out of date.</p>';
  }
  function contactContent(patient, resources, composition) {
    var parts = [];
    (patient.contact || []).forEach(function (contact) {
      var name = contact.name && (contact.name.text || [Array.isArray(contact.name.given) ? contact.name.given.join(" ") : "", contact.name.family || ""].filter(Boolean).join(" "));
      var phone = (contact.telecom || []).find(function (item) { return item.system === "phone"; });
      if (name || phone) parts.push(record(name || "Name not recorded", [(contact.relationship || []).map(EmergencyCore.conceptText).filter(Boolean).join(", "), phone && phone.value, "Included in the patient-approved report"].filter(Boolean)));
    });
    resources.filter(function (resource) { return resource.resourceType === "RelatedPerson"; }).forEach(function (related) {
      var relation = (related.relationship || []).map(EmergencyCore.conceptText).filter(Boolean).join(", ");
      var phone = (related.telecom || []).find(function (item) { return item.system === "phone"; });
      var relatedName = Array.isArray(related.name) ? related.name[0] : related.name;
      parts.push(record(relatedName && (relatedName.text || [relatedName.given || [], relatedName.family || ""].flat().join(" ")) || "Name not recorded", [relation, phone && phone.value, "Included in the patient-approved report"].filter(Boolean)));
    });
    var patientProvided = fromNarrative(composition, "Patient-provided information");
    if (patientProvided.includes("emergency contact")) parts.push(patientProvided);
    return parts.join("") || '<p class="empty">Emergency contact information was not included in this report.</p>';
  }
  function showFailure(error) { document.getElementById("viewer-loading").hidden = true; document.getElementById("viewer-error").hidden = false; var message = error && error.message; document.getElementById("viewer-error-message").textContent = message || "The report could not be opened. Check the link and try again."; }
  function escapeHtml(value) { return String(value == null ? "" : value).replace(/[&<>\"']/g, function (char) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]; }); }
}());
