(function () {
  "use strict";
  var C = window.EmergencyCore;
  var S = window.EmergencySharing;
  var stableShareIds = new Map();
  var data = null;
  var additions = { contact: null, note: "" };
  var approved = false;
  var approvedSnapshot = "";
  var previewBundle = null;
  var previewData = null;
  var previewError = "";
  var sharingBusy = false;
  var shareSession = null;
  var managingLinks = false;
var managementGeneration = 0;
  var authReturn = new URLSearchParams(location.search).has("code") || new URLSearchParams(location.search).has("error") || new URLSearchParams(location.search).has("state");
  var categories = [
    ["allergies", "AllergyIntolerance"], ["conditions", "Condition"], ["prescriptions", "MedicationRequest"],
    ["reportedMeds", "MedicationStatement"], ["encounters", "Encounter"], ["procedures", "Procedure"],
    ["observations", "Observation"], ["reports", "DiagnosticReport"], ["immunizations", "Immunization"], ["contacts", "RelatedPerson"]
  ];

  document.addEventListener("DOMContentLoaded", start);
  function start() {
    if (new URLSearchParams(location.search).has("error")) return showAuthError("The SMART sign-in did not complete. Please try connecting again.");
    if (!window.FHIR || !FHIR.oauth2) return;
    FHIR.oauth2.ready().then(function (client) {
      if (!client.patient || !client.patient.id) throw new Error("No patient context was provided by the SMART launch.");
      return loadReport(client);
    }).catch(function (error) {
      if (authReturn) showAuthError(safeMessage(error));
    });
  }
  function loadReport(client) {
    document.getElementById("welcome").hidden = true;
    document.getElementById("loading").hidden = false;
    var patientId = String(client.patient.id);
    return client.patient.read().then(function (patient) {
      var resources = {};
      categories.forEach(function (pair) { resources[pair[0]] = { state: "loading", records: [], count: 0 }; });
      data = { patient: patient, patientId: patientId, serverUrl: client.serverUrl || (client.state && client.state.serverUrl) || "", resources: resources, generatedAt: new Date().toISOString() };
      document.getElementById("loading").hidden = true;
      document.getElementById("workspace").hidden = false;
      document.getElementById("approve-check").disabled = true;
      renderPatient();
      return Promise.all(categories.map(function (pair) {
        return loadCategory(client, pair[1], patientId).then(function (state) {
          data.resources[pair[0]] = state;
          renderPatient();
        });
      })).then(function () {
        document.getElementById("approve-check").disabled = false;
        renderPatient();
      });
    }).catch(function () {
        document.getElementById("loading").hidden = true;
        showAuthError("We could not read the patient record. Check the SMART connection and try again.");
        document.getElementById("welcome").hidden = false;
      });
  }
  function failed(error) {
    var status = Number(error && (error.status || error.statusCode));
    return { state: status === 404 ? "unavailable" : "failed", records: [], count: 0, message: status === 404 ? "This resource is not available from the connected server." : "This section could not be retrieved." };
  }
  function loadCategory(client, type, patientId) {
    var serverUrl = client.serverUrl || (client.state && client.state.serverUrl);
    if (type === "Observation") return C.loadObservationSearch(function (url) { return client.request(url); }, patientId, serverUrl);
    var path = type + "?patient=" + encodeURIComponent(patientId) + "&_count=100";
    return C.collectSearchPages(function (url) { return client.request(url); }, path, patientId, serverUrl, type).catch(failed);
  }
  function renderPatient() {
    refreshPreview();
    var patient = data.patient;
    var name = C.displayName(patient);
    document.getElementById("patient-name").textContent = name;
    var age = C.ageFromDate(patient.birthDate);
    document.getElementById("patient-meta").textContent = [patient.birthDate ? "Born " + C.dateLabel(patient.birthDate) : "Birth date not recorded", patient.gender || "Gender not recorded", age !== "" ? age + " years old" : ""].filter(Boolean).join(" · ");
    document.getElementById("generated-at").textContent = "Prepared " + C.dateLabel(data.generatedAt);
    renderReport("patient-report", false);
    renderReadiness();
    renderStates();
  }
  function records(key) { return previewData && previewData.resources[key] ? previewData.resources[key].records : []; }
  function status(key) { return data.resources[key] || { state: "failed", count: 0, message: "Section could not be retrieved." }; }
  function sharingChoices() {
    return {
      includeImmunizations: document.getElementById("include-immunizations").checked,
      includeMrn: document.getElementById("include-mrn").checked,
      confirmedContacts: Array.from(document.querySelectorAll("[data-confirm-contact]:checked")).map(function (node) { return node.value; })
    };
  }
  function refreshPreview() {
    if (!data || !S) return;
    try {
      previewBundle = S.createDocumentBundle(data, data.resources, additions, sharingChoices(), function (key) {
        if (!stableShareIds.has(key)) stableShareIds.set(key, crypto.randomUUID());
        return stableShareIds.get(key);
      });
      previewData = S.viewModel(previewBundle, data.resources);
      previewError = "";
    } catch (error) {
      previewBundle = null;
      previewData = null;
      previewError = error && error.message || "The sharing report needs review before it can be created.";
    }
    if (approved && !S.approvalMatches(approvedSnapshot, previewBundle)) resetApproval("The approved report changed. Review and approve the updated report again.");
    renderContactConfirmations();
    var policy = document.getElementById("sharing-policy-error");
    if (policy) { policy.hidden = !previewError; policy.textContent = previewError; }
    var check = document.getElementById("approve-check");
    if (check) check.disabled = !!previewError || categories.some(function (pair) { return status(pair[0]).state === "loading"; });
  }
  function snapshot() { return S.approvalSnapshot(previewBundle); }
  function renderContactConfirmations() {
    var host = document.getElementById("contact-confirmations");
    if (!host || !data) return;
    var candidates = S.contactCandidates(data.patient, (data.resources.contacts && data.resources.contacts.records) || []);
    host.innerHTML = candidates.map(function (contact) {
      var summary = '<strong>' + escapeHtml(contact.name) + '</strong><span class="muted small">' + escapeHtml([contact.relationship || "Relationship not recorded", contact.telephone, contact.source].filter(Boolean).join(" · ")) + '</span>';
      if (!contact.active) return '<div class="contact-choice">' + summary + '<span class="source-label">Inactive in source record · excluded</span></div>';
      if (contact.eligible) return '<div class="contact-choice">' + summary + '<span class="source-label">Eligible from source relationship</span></div>';
      var checked = sharingChoices().confirmedContacts.includes(contact.key) ? " checked" : "";
      return '<label class="contact-choice">' + summary + '<span class="check-row"><input type="checkbox" data-confirm-contact value="' + escapeHtml(contact.key) + '"' + checked + '> Confirm this person as an emergency contact</span></label>';
    }).join("") || '<p class="empty">No source-record contacts are available. You can add one below.</p>';
    var identifier = (data.patient.identifier || []).find(function (value) { return S.identifierType(value) && value.value && S.mrnIssuer(value); });
    var row = document.getElementById("mrn-choice-row");
    var checkbox = document.getElementById("include-mrn");
    row.hidden = !identifier;
    checkbox.disabled = !identifier;
    document.getElementById("mrn-choice-source").textContent = identifier ? "Issuing source: " + S.mrnIssuer(identifier) + ". The value is excluded unless you select the option above." : "No source-system MRN with a clear issuing source is available to approve.";
  }
  function renderReadiness() {
    var host = document.getElementById("readiness");
    if (!host) return;
    var contact = contactFromRecord();
    var loading = categories.some(function (pair) { return status(pair[0]).state === "loading"; });
    var issues = categories.map(function (pair) { return statusExplanation(pair[0]); }).filter(Boolean);
    if (!records("allergies").length && status("allergies").state === "ok") {
      issues.push("No allergy entries were returned. Please confirm your allergy status.");
    }
    if (!contact && !additions.contact && !loading) issues.push("No emergency contact is shown. You can add one below.");
    host.hidden = !loading && !issues.length;
    host.innerHTML = loading ? '<p class="patient-loading-note">Preparing your emergency report…</p>' : issues.length ?
      '<div class="patient-completeness"><strong>Some information may be incomplete.</strong><ul>' +
        issues.map(function (issue) { return '<li>' + escapeHtml(issue) + '</li>'; }).join("") + '</ul></div>' : "";
  }
  function patientCategory(key) {
    return {
      allergies: "Allergies", conditions: "Conditions", prescriptions: "Prescriptions", reportedMeds: "Reported medications",
      encounters: "Previous visits", procedures: "Procedures", observations: "Test results",
      reports: "Diagnostic reports", immunizations: "Immunizations", contacts: "Contacts"
    }[key] || "Record information";
  }
  function statusExplanation(key) {
    var s = status(key);
    var name = patientCategory(key);
    if (s.state === "failed") return name + " could not be loaded. They may still be in your record.";
    if (s.state === "unavailable") return name + " were not available from the connected record.";
    if (s.state === "partial") return "Only some " + name.toLowerCase() + " could be loaded.";
    return "";
  }
  function sectionNotices(keys) {
    return keys.map(statusExplanation).filter(Boolean).map(function (message) {
      return '<p class="notice">' + escapeHtml(message) + '</p>';
    }).join("");
  }
  function renderReport(hostId, recipient) {
    var patient = previewData && previewData.patient;
    if (!patient) {
      document.getElementById(hostId).innerHTML = '<p class="notice">The approved sharing-policy projection is unavailable, so no patient information can be previewed or shared. Resolve the review issue and prepare the report again.</p>';
      return;
    }
    var contact = contactFromRecord();
    var overview = [
      overviewCard("Allergies and reactions", allergyBody()),
      overviewCard("Conditions recorded as active", conditionBody()),
      overviewCard("Medication information", medicationBody()),
      overviewCard("Emergency contact", contact ? item(contact.name || "Name not recorded", [contact.relationship, contact.telephone, contact.source].filter(Boolean)) : '<p class="empty">Emergency contact information is not shown in this report.</p>')
    ].join("");
    var mrn = patient.identifier && patient.identifier[0];
    var sourceDetails = [
      mrn ? item("Source record identifier", [mrn.value, "Issued by: " + (mrn.assigner && mrn.assigner.display || "Source not recorded")]) : "",
      plainSection("Emergency contact confirmation", compositionNarrative("Emergency contact"), false),
      plainSection("Clinical notes included", compositionNarrative("Clinical notes included"), false),
      plainSection("Sharing scope and omissions", compositionNarrative("Sharing scope and omissions"), false),
      plainSection("Structured source record details", includedDetailsBody(), false)
    ].join("");
    var additional = [
      plainSection("Resolved or unclassified conditions", conditionBody(true), false),
      plainSection("Other medication records", medicationBody(true), false),
      sectionCard("Significant previous visits", encounterBody(), "encounters", false),
      plainSection("Other retrieved encounters not included", compositionNarrative("Other retrieved encounters not included"), false),
      sectionCard("Previous procedures", procedureBody(), "procedures", false),
      sectionCard("Tests and results", investigationsBody(), "investigations", false),
      sectionCard("Immunizations", listBody(records("immunizations"), function (r) { return item(C.conceptText(r.vaccineCode) || "Vaccine not recorded", [r.occurrenceDateTime && C.dateLabel(r.occurrenceDateTime), "Clinical record"].filter(Boolean)); }, "immunizations"), "immunizations", false)
    ].join("");
    var sourceHost = document.getElementById("summary-source-details");
    if (sourceHost) sourceHost.innerHTML = sourceDetails;
    var target = document.getElementById(hostId);
    var identity = '<header class="patient-identity"><div class="eyebrow">Patient</div><h3>' + escapeHtml(C.displayName(patient)) + '</h3><p>' + escapeHtml(patient.birthDate ? "Date of birth: " + C.dateLabel(patient.birthDate) : "Date of birth not recorded") + (patient.gender ? ' · Gender: ' + escapeHtml(patient.gender) : '') + '</p></header>';
    var note = PatientClarification.fromComposition(previewData.composition);
    var noteCard = PatientClarification.card(note, "patient");
    target.innerHTML = identity + '<div id="readiness" aria-live="polite" hidden></div>' +
      '<section class="patient-overview"><h3 class="patient-subheading">Emergency overview</h3>' + noteCard + '<div class="patient-overview-grid">' + overview + '</div></section>' +
      '<details class="patient-additional"><summary>Additional medical information</summary><div>' + additional + '</div></details>';
    if (recipient) target.querySelectorAll("input,textarea,button").forEach(function (node) { node.disabled = true; });
  }
  function overviewCard(title, body) {
    return '<section class="patient-overview-card"><h4>' + escapeHtml(title) + '</h4>' + body + '</section>';
  }
  function plainSection(title, body, open) {
    if (!body) return "";
    return '<details class="report-section" ' + (open ? "open" : "") + '><summary><span>' + escapeHtml(title) + '</span></summary><div class="report-content">' + body + '</div></details>';
  }
  function compositionNarrative(title) {
    var section = previewData && previewData.composition && (previewData.composition.section || []).find(function (item) { return item.title === title && item.text && item.text.div; });
    if (!section) return "";
    var parsed = new DOMParser().parseFromString(section.text.div, "text/html");
    return Array.from(parsed.body.querySelectorAll("p")).map(function (p) { return '<p class="patient-narrative">' + escapeHtml(p.textContent) + '</p>'; }).join("");
  }
  function includedDetailsBody() {
    var entries = [];
    Object.keys(S.TYPE_KEYS).forEach(function (type) {
      records(S.TYPE_KEYS[type]).forEach(function (resource) {
        var details = S.readableDetails(resource);
        if (!details.length) return;
        entries.push('<article class="clinical-item"><strong>' + escapeHtml(type + (C.resultDate(resource) ? " · " + C.dateLabel(C.resultDate(resource)) : "")) + '</strong>' + details.map(function (detail) { return '<p><strong>' + escapeHtml(detail.label) + ':</strong> ' + escapeHtml(detail.value) + '</p>'; }).join("") + '</article>');
      });
    });
    return entries.join("") || '<p class="empty">No additional structured clinical details were included.</p>';
  }
  function sectionCard(title, body, key, open) {
    return '<details class="report-section" ' + (open ? "open" : "") + '><summary><span>' + escapeHtml(title) + '</span><span class="section-meta">' + escapeHtml(sectionStatus(key)) + '</span></summary><div class="report-content">' + body + '</div></details>';
  }
  function sectionStatus(key) {
    var map = { allergies: "allergies", conditions: "conditions", medications: "prescriptions", contact: "contacts", encounters: "encounters", procedures: "procedures", investigations: "observations", immunizations: "immunizations" };
    if (key === "patient-info") return "patient-provided";
    if (key === "contact" && contactFromRecord()) return "Contact shown";
    var s = status(map[key] || key);
    if (s.state === "loading") return "Loading";
    if (s.state === "failed" || s.state === "unavailable") return "Unavailable";
    if (s.state === "partial") return "Partial";
    if (s.count === 0) return "No entries returned";
    return s.count + (s.count === 1 ? " entry" : " entries");
  }
  function sourceLine(resource) {
    var date = C.resultDate(resource);
    return date ? "Recorded " + C.dateLabel(date) : "";
  }
  function item(title, details) {
    return '<article class="clinical-item"><strong>' + escapeHtml(title) + '</strong>' + (details || []).map(function (text) { return '<p>' + escapeHtml(text) + '</p>'; }).join("") + '</article>';
  }
  function listBody(list, formatter, key) {
    if (!list.length && key && status(key).state === "loading") return '<p class="empty">Loading entries…</p>';
    if (!list.length && key && status(key).state === "partial") return '<p class="notice">The server returned a partial result. Some records may be missing.</p>';
    if (!list.length && key && (status(key).state === "failed" || status(key).state === "unavailable")) return '<p class="notice">This section could not be retrieved.</p>';
    if (!list.length) return '<p class="empty">No entries returned from the clinical record.</p>';
    return list.map(formatter).join("");
  }
  function allergyBody() {
    var s = status("allergies");
    if (s.state === "loading") return '<p class="empty">Loading allergy information…</p>';
    if (s.state === "failed" || s.state === "unavailable") return sectionNotices(["allergies"]) + '<p class="empty">Confirm allergy status with your care team.</p>';
    if (!records("allergies").length) return sectionNotices(["allergies"]) + '<p class="empty">No allergy entries were returned. This does not confirm no known allergies.</p>';
    return sectionNotices(["allergies"]) + records("allergies").map(function (r) {
      var reaction = (r.reaction || []).map(function (x) { return [(x.manifestation || []).map(C.conceptText).filter(Boolean).join(", "), x.severity && "Severity: " + x.severity].filter(Boolean).join(" · "); }).filter(Boolean).join("; ");
      return item(C.conceptText(r.code) || "Substance not recorded", [C.allergyEntryLabel(r), reaction && "Reaction: " + reaction, r.clinicalStatus && "Clinical status: " + C.conceptText(r.clinicalStatus), r.criticality && "Criticality recorded: " + r.criticality, sourceLine(r)].filter(Boolean));
    }).join("");
  }
  function conditionBody(historyOnly) {
    var s = status("conditions");
    if (s.state === "loading") return historyOnly ? "" : '<p class="empty">Loading conditions…</p>';
    if (!records("conditions").length && (s.state === "failed" || s.state === "unavailable")) return historyOnly ? "" : sectionNotices(["conditions"]);
    var active = records("conditions").filter(function (r) { return C.conditionState(r) === "active"; });
    var historical = records("conditions").filter(function (r) { return C.conditionState(r) === "historical"; });
    var unknown = records("conditions").filter(function (r) { return C.conditionState(r) === "unclassified"; });
    function format(r) { return item(C.conceptText(r.code) || "Condition name not recorded", ["Status: " + (C.conceptText(r.clinicalStatus) || "not recorded"), C.conditionState(r) === "unclassified" && "Clinical status classification: uncertain", r.onsetDateTime && "Since " + C.dateLabel(r.onsetDateTime), sourceLine(r)].filter(Boolean)); }
    var main = active.length ? active.map(format).join("") : '<p class="empty">No conditions with an active status were returned.</p>';
    var past = historical.concat(unknown);
    if (historyOnly) return past.map(format).join("");
    return sectionNotices(["conditions"]) + main;
  }
  function medicationBody(historyOnly) {
    var patientReference = previewData && previewData.patient ? "urn:uuid:" + previewData.patient.id : "";
    var meds = records("prescriptions").concat(records("reportedMeds")).map(function (resource) { return { resource: resource, info: C.medicationSummary(resource, patientReference) }; });
    if (!meds.length && historyOnly) return "";
    if (!meds.length && status("prescriptions").state === "loading" && status("reportedMeds").state === "loading") return '<p class="empty">Loading medication information…</p>';
    if (!meds.length) {
      var a = status("prescriptions"), b = status("reportedMeds");
      return sectionNotices(["prescriptions", "reportedMeds"]) || (a.state === "loading" || b.state === "loading" ?
        '<p class="empty">Loading medication information…</p>' : '<p class="empty">No medication entries were returned.</p>');
    }
    function rows(category) {
      return meds.filter(function (m) { return m.info.category === category; }).map(function (m) {
        var info = m.info;
        return item(info.name, [info.provenance, "Status: " + info.status, "Dosage: " + (info.dose || "Not recorded"), "Route: " + (info.route || "Not recorded"), "Frequency: " + (info.frequency || "Not recorded"), info.dates.length ? info.dates.join(" · ") : "Medication dates not recorded", info.missing.length ? "Missing or uncertain: " + info.missing.join(", ") : "", sourceLine(m.resource)].filter(Boolean));
      }).join("");
    }
    var primary = ["Active prescriptions", "Patient-reported medications"].map(function (category) {
      var content = rows(category);
      return content ? '<h3 class="result-group-title">' + escapeHtml(category) + '</h3>' + content : "";
    }).join("");
    var otherCategories = ["Discontinued prescriptions", "Completed prescriptions", "Prescriptions · status uncertain", "Medication statements · reporter uncertain"];
    var additional = otherCategories.map(function (category) {
      var content = rows(category);
      return content ? '<details class="other-history"><summary>' + escapeHtml(category) + ' (' + meds.filter(function (m) { return m.info.category === category; }).length + ')</summary>' + content + '</details>' : "";
    }).join("");
    if (historyOnly) return additional;
    return sectionNotices(["prescriptions", "reportedMeds"]) + (primary || "") + (!primary ? '<p class="empty">No active prescriptions or reported use shown.</p>' : "");
  }
  function contactFromRecord() {
    var patientContact = previewData && previewData.patient && (previewData.patient.contact || []).find(function (c) { return c.name || c.telecom; });
    if (patientContact) {
      var patientContactName = patientContact.name && (patientContact.name.text || [patientContact.name.given || [], patientContact.name.family || ""].flat().join(" ").trim());
      var patientContactPhone = ((patientContact.telecom || []).find(function (x) { return x.system === "phone"; }) || {}).value;
      var isAddition = additions.contact && additions.contact.name === patientContactName && additions.contact.telephone === patientContactPhone;
      return { name: patientContactName, relationship: (patientContact.relationship || []).map(C.conceptText).filter(Boolean).join(", "), telephone: patientContactPhone, source: isAddition ? "Patient-provided" : "Included from the clinical record" };
    }
    var related = records("contacts").find(function (c) {
      return c.name || c.telecom;
    });
    if (!related) return null;
    var relatedName = Array.isArray(related.name) ? related.name[0] : related.name;
    return { name: relatedName && (relatedName.text || [relatedName.given || [], relatedName.family || ""].flat().join(" ")) || "Name not recorded", relationship: (related.relationship || []).map(C.conceptText).filter(Boolean).join(", "), telephone: ((related.telecom || []).find(function (x) { return x.system === "phone"; }) || {}).value, source: "Included from the clinical record" };
  }
  function encounterBody() {
    if (status("encounters").state === "loading") return '<p class="empty">Loading encounter history…</p>';
    if (!records("encounters").length && sectionNotices(["encounters"])) return sectionNotices(["encounters"]);
    var encounters = records("encounters"), conditions = records("conditions");
    function rows(category) { return encounters.filter(function (r) { return C.encounterClassification(r, conditions).category === category; }).map(function (r) { var classification = C.encounterClassification(r, conditions), detail = C.encounterDetails(r, conditions); return item(detail.significance + " · " + detail.type, [detail.date, "Reason: " + detail.reason, "Associated diagnosis: " + detail.diagnosis, "Outcome/disposition: " + detail.outcome, "Status: " + detail.status, classification.indicators.length ? "Documented indicators: " + classification.indicators.join(", ") : ""].filter(Boolean)); }).join(""); }
    var significant = rows("significant") || '<p class="empty">No encounters with the documented emergency, inpatient, hospitalization, acute-event, or urgent-care indicators were included.</p>';
    var potential = rows("potential");
    var additional = potential ? '<details class="other-history"><summary>Potentially relevant, unclassified encounters (' + encounters.filter(function (r) { return C.encounterClassification(r, conditions).category === "potential"; }).length + ')</summary><p class="fineprint">Included because the source records a reason, diagnosis, hospitalization details, or association with an active recorded condition. This rule may miss clinically important events.</p>' + potential + '</details>' : '';
    return sectionNotices(["encounters"]) + significant + additional + '<p class="fineprint">Selection uses documented record indicators only. It is not a clinical inference and does not identify every potentially important encounter. Routine encounters are not included in the shared report by default.</p>';
  }
  function procedureItem(r) { var detail = C.procedureDetails(r, records("encounters"), records("conditions")); return item(detail.name, [detail.date, r.status ? "Status: " + r.status : "Status not recorded", "Reason: " + detail.reason, "Outcome: " + detail.outcome, "Complications: " + detail.complications, "Follow-up: " + detail.followUp].filter(Boolean)); }
  function procedureBody() {
    if (status("procedures").state === "loading") return '<p class="empty">Loading procedure history…</p>';
    if (!records("procedures").length && sectionNotices(["procedures"])) return sectionNotices(["procedures"]);
    var procedures = records("procedures");
    var significant = procedures.filter(function (procedure) { return C.procedureIsSignificant(procedure, records("encounters")); });
    var other = procedures.filter(function (procedure) { return !C.procedureIsSignificant(procedure, records("encounters")); });
    var primary = significant.length ? significant.map(procedureItem).join("") : '<p class="empty">No procedure explicitly categorized as surgical or linked to a selected emergency or inpatient encounter was returned.</p>';
    return sectionNotices(["procedures"]) + primary + (other.length ? '<details class="other-history"><summary>Other procedures not classified by the available source context (' + other.length + ')</summary>' + other.map(procedureItem).join("") + '</details>' : '') + '<p class="fineprint">Classification uses the source category or encounter link when available; it may miss important procedures.</p>';
  }
  function investigationsBody() {
    var observations = records("observations");
    var reports = records("reports");
    var groups = C.investigationGroups(observations, reports, records("conditions"), data.generatedAt);
    var resources = groups.all;
    if (!resources.length && status("observations").state === "loading" && status("reports").state === "loading") return '<p class="empty">Loading investigation results…</p>';
    if (!resources.length) {
      if (sectionNotices(["observations", "reports"])) return sectionNotices(["observations", "reports"]);
      return '<p class="empty">No investigation results were returned.</p>';
    }
    function renderItem(r) {
      if (r.resourceType === "DiagnosticReport") return item(C.conceptText(r.code) || "Diagnostic report", [r.conclusion || "Report conclusion not recorded", r.status ? "Status: " + r.status : "Status not recorded", C.resultDate(r) ? C.dateLabel(C.resultDate(r)) : "Date not recorded"].filter(Boolean));
      var f = C.finding(r);
      return item(f.name, [f.value, f.date ? C.dateLabel(f.date) : "Date not recorded", f.referenceRange ? "Reference range: " + f.referenceRange : "Reference range not recorded", f.interpretation ? "Interpretation: " + f.interpretation : "Interpretation not recorded"].filter(Boolean));
    }
    var associated = groups.associations.map(function (group) { return '<h3 class="result-group-title">' + escapeHtml(group.association + " results associated with documented " + group.condition) + '</h3><p class="fineprint">Organizational association only; not a recommendation.</p>' + group.results.map(renderItem).join(""); }).join("");
    var other = groups.other.length ? '<details class="other-history"><summary>Other results (' + groups.other.length + ')</summary>' + groups.other.map(renderItem).join("") + '</details>' : "";
    return sectionNotices(["observations", "reports"]) + associated + other + '<p class="fineprint">Results are shown with their recorded dates when available and ordered newest first within each group. Associations use documented condition and result names only; they are organizational and not recommendations.</p>';
  }
  function additionsBody() {
    var parts = [];
    if (additions.contact) parts.push(item(additions.contact.name || "Emergency contact", [additions.contact.relationship, additions.contact.telephone, "Patient-provided"].filter(Boolean)));
    if (additions.note) parts.push(item("Patient clarification", [additions.note, "Patient-provided · Not clinician-verified"]));
    return parts.join("") || '<p class="empty">No patient-provided additions.</p>';
  }
  function renderStates() {
    var host = document.getElementById("resource-status");
    host.innerHTML = '<summary>Technical record details</summary><div class="record-status-list">' + categories.map(function (pair) {
      var s = status(pair[0]);
      var label = s.state === "ok" ? (s.count ? s.count + (s.count === 1 ? " entry returned" : " entries returned") : "No entries returned") :
        s.state === "loading" ? "Loading" : s.state === "partial" ? "Partially loaded" : s.state === "unavailable" ? "Unavailable" : "Could not load";
      var explanation = statusExplanation(pair[0]) || (s.state === "ok" && !s.count ? "No entries were returned from the connected record. This does not confirm that no history exists." : "");
      return '<div class="record-status-item"><strong>' + escapeHtml(patientCategory(pair[0])) + '</strong><p>' +
        escapeHtml(label) + '</p>' + (explanation ? '<p>' + escapeHtml(explanation) + '</p>' : '') +
        '<p class="small">Record type: ' + escapeHtml(pair[1]) + '</p></div>';
    }).join("") + '</div>';
  }
  function setupActions() {
    document.getElementById("sign-out").addEventListener("click", function (event) {
      event.preventDefault();

      if (sharingBusy || managingLinks) {
        document.getElementById("share-status").textContent =
          "Please wait for the current operation to finish.";
        return;
      }

      lockSavedLinks();
      clearCreationPassphrases();
      shareSession = null;
      clearCurrentShareDisplay();

      sessionStorage.clear();
      location.href = "./";
    });
    document.getElementById("patient-additions").addEventListener("submit", function (event) {
      event.preventDefault();
      resetApproval("Your additions changed. Review the updated report and approve it again.");
      var name = document.getElementById("contact-name").value.trim();
      var relationship = document.getElementById("contact-relationship").value.trim();
      var telephone = document.getElementById("contact-telephone").value.trim();
      additions.contact = (name || relationship || telephone) ? { name: name, relationship: relationship, telephone: telephone, source: "Patient-provided" } : null;
      additions.note = document.getElementById("patient-note").value.trim();
      document.getElementById("addition-status").textContent = "Saved in this page session. These additions are not written to the clinical record or browser storage.";
      renderPatient();
    });
    document.getElementById("patient-additions").addEventListener("input", function () { resetApproval("Your additions changed. Save them, review the updated report, and approve it again."); });
    ["include-immunizations", "include-mrn"].forEach(function (id) { document.getElementById(id).addEventListener("change", function () { resetApproval("Your sharing choices changed. Review the updated report and approve it again."); renderPatient(); }); });
    document.getElementById("contact-confirmations").addEventListener("change", function () { resetApproval("Your contact choice changed. Review the updated report and approve it again."); renderPatient(); });
    document.getElementById("approve-check").addEventListener("change", function (event) { document.getElementById("approve").disabled = !event.target.checked || !!previewError; });
    document.getElementById("approve").addEventListener("click", function () {
      if (!document.getElementById("approve-check").checked || !previewBundle || previewError) return;
      approved = true;
      approvedSnapshot = snapshot();
      document.getElementById("share").disabled = false;
      document.getElementById("approval-status").textContent = "Approved in this session. A new report requires a new approval.";
      document.getElementById("share-status").textContent = "Report approved. Create a link when you are ready.";
    });
    document.getElementById("share").addEventListener("click", function () {
      if (sharingBusy || managingLinks) return;

      var statusNode = document.getElementById("share-status");

      if (!approved || !S.approvalMatches(approvedSnapshot, previewBundle)) {
        resetApproval("The report changed after approval. Review and approve it again.");
        return;
      }

      if (shareSession && !shareSession.storageKey) {
        statusNode.textContent =
          "Disable the current unmanaged link before creating another.";
        return;
      }

      var passphrase =
        document.getElementById("new-management-passphrase").value;

      var confirmation =
        document.getElementById("confirm-management-passphrase").value;

      if (passphrase.length < 12) {
        statusNode.textContent =
          "Use a management passphrase of at least 12 characters.";
        return;
      }

      if (passphrase !== confirmation) {
        statusNode.textContent =
          "The management passphrases do not match.";
        return;
      }
      var selectedDays = document.getElementById("share-validity").value;

      if (!["1", "30", "60", "90"].includes(selectedDays)) {
        statusNode.textContent = "Select a valid access duration.";
        return;
      }
      confirmation = "";
      clearCreationPassphrases();
      lockSavedLinks();

      setSharingBusy(true);
      document.getElementById("share").disabled = true;

      Promise.resolve()
        .then(function () {
          return createShare(passphrase, selectedDays);
        })
        .catch(function (error) {
          statusNode.textContent = safeMessage(error);
        })
        .finally(function () {
          passphrase = "";
          setSharingBusy(false);

          if (
            !document.getElementById("share-link").value &&
            approved &&
            S.approvalMatches(approvedSnapshot, previewBundle) &&
            (!shareSession || shareSession.storageKey)
          ) {
            document.getElementById("share").disabled = false;
          }
        });
    });
    document.getElementById("revoke-share").addEventListener("click", revokeShare);
    document.getElementById("unlock-management")
  .addEventListener("click", unlockSavedLinks);

document.getElementById("lock-management")
  .addEventListener("click", function () {
    if (!managingLinks && !sharingBusy) {
      lockSavedLinks();
    }
  });

window.addEventListener("pagehide", function () {
  lockSavedLinks();
  clearCreationPassphrases();
});
  }
  function resetApproval(message) {
    var approvalCheck = document.getElementById("approve-check");
    if (!approved && !approvedSnapshot && !(approvalCheck && approvalCheck.checked)) return;
    approved = false;
    approvedSnapshot = "";
    approvalCheck.checked = false;
    document.getElementById("approve").disabled = true;
    document.getElementById("share").disabled = true;
    document.getElementById("approval-status").textContent = message;
    document.getElementById("share-status").textContent = shareSession ? "Your current link remains active until it expires or you disable it below." : "No share link is currently active in this page session.";
  }
  function setSharingBusy(busy) {
    sharingBusy = busy;
    document.querySelectorAll("#review input, #review textarea, #review button").forEach(function (node) { node.disabled = busy; });
    if (!busy) {
      document.getElementById("include-mrn").disabled = !Array.from(data.patient.identifier || []).some(function (identifier) { return S.identifierType(identifier) && identifier.value && S.mrnIssuer(identifier); });
      document.getElementById("approve-check").disabled = !!previewError || categories.some(function (pair) { return status(pair[0]).state === "loading"; });
      document.getElementById("approve").disabled = !document.getElementById("approve-check").checked || !!previewError;
    }
  }
  document.addEventListener("DOMContentLoaded", setupActions);

  async function managementContext() {
    if (!data || !data.patientId || !data.serverUrl) {
      throw new Error("Patient context is unavailable.");
    }

    try {
      var store = EmergencyLinkManagement.createStore(
        window.localStorage,
        window.crypto,
        new URL("./", location.href).href
      );

      var scope = await store.scopeFor(
        data.serverUrl,
        data.patientId
      );

      return { store: store, scope: scope };
    } catch (_) {
      throw new Error(
        "Saved-link management is unavailable in this browser."
      );
    }
  }

  function clearCreationPassphrases() {
    document.getElementById("new-management-passphrase").value = "";
    document.getElementById("confirm-management-passphrase").value = "";
  }

  function lockSavedLinks(message) {
    managementGeneration++;

    document.getElementById("management-passphrase").value = "";
    document.getElementById("managed-links").replaceChildren();

    document.getElementById("management-status").textContent =
      message || "Enter your passphrase to view saved emergency cards.";
  }

  function clearCurrentShareDisplay() {
    document.getElementById("share-link-label").hidden = true;
    document.getElementById("share-link").value = "";
    document.getElementById("share-help").hidden = true;
    document.getElementById("share-link-actions").hidden = true;
    document.getElementById("open-shared-report").removeAttribute("href");
    document.getElementById("revoke-share").hidden = true;
    document.getElementById("qr").textContent = "";

    EmergencyWalletCard.clear();
  }

  async function createShare(passphrase, selectedDays) {
    var statusNode = document.getElementById("share-status");
    statusNode.textContent = "Building the approved FHIR document…";

    if (!approved || !S.approvalMatches(approvedSnapshot, previewBundle)) {
      throw new Error("Review and approve the current report before sharing.");
    }

    var bundle = JSON.parse(approvedSnapshot);
    var errors = S.validateDocumentBundle(bundle);

    if (errors.length) {
      throw new Error(
        "The approved document failed its reference check and cannot be shared."
      );
    }

    var management = await managementContext();

    var jose = await import(
      "https://cdn.jsdelivr.net/npm/jose@4.15.5/+esm"
    );

    var keyBytes = crypto.getRandomValues(new Uint8Array(32));
    var key = base64url(keyBytes);

    var jwe = await new jose.CompactEncrypt(
      new TextEncoder().encode(JSON.stringify(bundle))
    )
      .setProtectedHeader({
        alg: "dir",
        enc: "A256GCM",
        cty: "application/fhir+json"
      })
      .encrypt(keyBytes);

    if (!approved || !S.approvalMatches(approvedSnapshot, previewBundle)) {
      throw new Error(
        "The approved report changed before sharing completed."
      );
    }

    statusNode.textContent =
      "Creating the encrypted link on the demonstration hosting service…";

      var exp = EmergencyLinkManagement.expiryForDays(
        selectedDays,
        Math.floor(Date.now() / 1000)
      );

    var response = await fetch(
      "https://api.vaxx.link/api/shl",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ exp: exp })
      }
    );

    if (!response.ok) {
      throw new Error("The hosting service could not create a link.");
    }

    var shl = await response.json();

    if (
      typeof shl.id !== "string" ||
      !shl.id ||
      typeof shl.managementToken !== "string" ||
      !shl.managementToken
    ) {
      throw new Error("The hosting service returned an incomplete response.");
    }

    clearCurrentShareDisplay();

    shareSession = {
      id: shl.id,
      managementToken: shl.managementToken,
      exp: exp,
      createdAt: Math.floor(Date.now() / 1000)
    };

    document.getElementById("revoke-share").hidden = false;

    // Save the encrypted revocation record before uploading the report.
    try {
      shareSession.storageKey = await management.store.save(
        management.scope,
        shareSession,
        passphrase
      );
    } catch (_) {
      try {
        await deleteShareSession();
        clearCurrentShareDisplay();
      } catch (_) {
        throw new Error(
          "Management storage failed. No clinical report was uploaded. " +
          "Use Disable this share link to retry server cleanup."
        );
      }

      throw new Error(
        "The management record could not be saved. No report was uploaded."
      );
    } finally {
      passphrase = "";
    }

    try {
      var upload = await fetch(
        "https://api.vaxx.link/api/shl/" +
          encodeURIComponent(shl.id) + "/file",
        {
          method: "POST",
          headers: {
            "content-type": "application/fhir+json",
            authorization: "Bearer " + shl.managementToken
          },
          body: jwe
        }
      );

      if (!upload.ok) {
        throw new Error("Upload failed.");
      }
    } catch (_) {
      var removed;

      try {
        removed = await deleteShareSession();
        clearCurrentShareDisplay();
      } catch (_) {
        throw new Error(
          "Report upload was not confirmed. The link may still exist. " +
          "Disable it using the current or saved link-management controls."
        );
      }

      throw new Error(
        removed
          ? "The report upload failed and the link was disabled."
          : "The report upload failed and the link was disabled, " +
            "but its saved management record could not be removed."
      );
    }

    var payload = {
      url: "https://api.vaxx.link/api/shl/" + shl.id,
      key: key,
      exp: exp,
      label: "EmergencyReady medical summary",
      v: 1
    };

    var shlink = "shlink:/" + base64url(JSON.stringify(payload));
    var viewer = new URL("./viewer.html", location.href).href + "#" + shlink;

    document.getElementById("share-link-label").hidden = false;
    document.getElementById("share-link").value = viewer;
    document.getElementById("share-help").hidden = false;
    document.getElementById("share").disabled = true;
    document.getElementById("revoke-share").hidden = false;

    await drawQr(viewer, exp);

    statusNode.textContent =
      "Encrypted report uploaded. This link expires " +
      new Date(exp * 1000).toLocaleString() +
      ". You can disable it sooner below.";
  }

  async function unlockSavedLinks() {
    if (sharingBusy || managingLinks) return;

    var passphrase =
      document.getElementById("management-passphrase").value;

    var statusNode = document.getElementById("management-status");

    if (passphrase.length < 12) {
      statusNode.textContent = "Enter your management passphrase.";
      return;
    }

    lockSavedLinks("Loading saved emergency cards…");

    var generation = managementGeneration;
    managingLinks = true;

    try {
      var management = await managementContext();

      var result = await management.store.list(
        management.scope,
        passphrase
      );

      if (generation !== managementGeneration) return;

      var container = document.getElementById("managed-links");

      result.records.forEach(function (record) {
        var card = document.createElement("div");
        card.className = "record-status-item";

        var title = document.createElement("strong");
        title.textContent = "Emergency health card";

        var created = document.createElement("p");
        created.textContent =
          "Created: " +
          new Date(record.createdAt * 1000).toLocaleString();

        var expiry = document.createElement("p");
        expiry.textContent =
          "Configured expiry: " +
          new Date(record.exp * 1000).toLocaleString();

        var status = document.createElement("p");
        status.className = "muted small";
        status.textContent =
          "Saved for management. Current server availability not verified.";

        var button = document.createElement("button");
        button.type = "button";
        button.className = "button secondary";
        button.textContent = "Disable this share link";

        button.addEventListener("click", function () {
          revokeSavedLink(record);
        });

        card.append(title, created, expiry, status, button);
        container.appendChild(card);
      });

      if (!result.records.length && !result.locked) {
        statusNode.textContent =
          "No saved emergency cards were found for this patient in this browser.";
      } else {
        statusNode.textContent =
          result.records.length + " saved card(s) unlocked." +
          (result.locked
            ? " " + result.locked +
              " record(s) could not be unlocked. Check your passphrase."
            : "");
      }
    } catch (_) {
      if (generation === managementGeneration) {
        statusNode.textContent =
          "Saved emergency cards could not be retrieved.";
      }
    } finally {
      passphrase = "";
      managingLinks = false;
    }
  }

  async function deleteHostedLink(record) {
    var response = await fetch(
      "https://api.vaxx.link/api/shl/" +
        encodeURIComponent(record.id),
      {
        method: "DELETE",
        headers: {
          authorization: "Bearer " + record.managementToken
        }
      }
    );

    if (!response.ok) {
      throw new Error(
        "The hosting service did not confirm link revocation."
      );
    }

    if (shareSession && shareSession.id === record.id) {
      shareSession = null;
    }

    if (record.storageKey) {
      try {
        var management = await managementContext();

        management.store.remove(
          management.scope,
          record.storageKey
        );
      } catch (_) {
        return false;
      }
    }

    return true;
  }

  function deleteShareSession() {
    if (!shareSession) return Promise.resolve(true);

    return deleteHostedLink(shareSession);
  }

  function finishCurrentRevocation(removed) {
    clearCurrentShareDisplay();

    document.getElementById("approve-check").checked = false;
    document.getElementById("approve").disabled = true;
    document.getElementById("share").disabled = true;

    approved = false;
    approvedSnapshot = "";

    document.getElementById("share-status").textContent =
      removed
        ? "The share link has been disabled."
        : "The share link has been disabled, but its saved management record could not be removed.";

    document.getElementById("approval-status").textContent =
      "Approve the report again before creating another link.";
  }

  async function revokeShare() {
    if (!shareSession || sharingBusy || managingLinks) return;

    if (!window.confirm(
      "Disable this emergency QR code? Previously downloaded reports cannot be erased."
    )) return;

    managingLinks = true;

    var statusNode = document.getElementById("share-status");
    statusNode.textContent = "Disabling the share link…";

    try {
      var removed = await deleteShareSession();

      finishCurrentRevocation(removed);

      lockSavedLinks(
        "Link disabled. Unlock again to view remaining saved cards."
      );
    } catch (_) {
      statusNode.textContent =
        "The hosting service could not confirm revocation. " +
        "Treat this link as potentially active and retry.";
    } finally {
      managingLinks = false;
    }
  }

  async function revokeSavedLink(record) {
    if (sharingBusy || managingLinks) return;

    if (!window.confirm(
      "Disable this previously generated QR code? This cannot erase downloaded reports."
    )) return;

    managingLinks = true;

    var statusNode = document.getElementById("management-status");
    statusNode.textContent = "Disabling the saved share link…";

    var isCurrent =
      shareSession && shareSession.id === record.id;

    try {
      var removed = await deleteHostedLink(record);

      if (isCurrent) {
        finishCurrentRevocation(removed);
      }


      lockSavedLinks(
        removed
          ? "Emergency QR code disabled. Unlock again to view remaining cards."
          : "The link was disabled, but its saved management record could not be removed."
      );
    } catch (_) {
      statusNode.textContent =
        "Revocation could not be confirmed. The management record " +
        "has been retained so you can retry.";
    } finally {
      managingLinks = false;
    }
  }
  function drawQr(text, expires) {
    var qr = document.getElementById("qr");
    qr.textContent = "";
    EmergencyWalletCard.clear();
    if (!window.QRCode) return Promise.reject(new Error("The QR code library did not load. Your report link is available to copy."));
    try {
      var scratch = document.createElement("div");
      var code = new QRCode(scratch, { text: text, width: 250, height: 250, correctLevel: QRCode.CorrectLevel.M });
      EmergencyWalletCard.show(qr, code._oQRCode, new Date(expires * 1000), previewData && previewData.patient);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(new Error("The QR code could not be created. You can copy the link instead."));
    }
  }
  function base64url(value) { var bytes = typeof value === "string" ? new TextEncoder().encode(value) : value; var binary = ""; bytes.forEach(function (byte) { binary += String.fromCharCode(byte); }); return btoa(binary).replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_"); }
  function escapeHtml(value) { return String(value == null ? "" : value).replace(/[&<>\"']/g, function (char) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]; }); }
  function safeMessage(error) { return (error && error.message && !/token|authorization code|secret/i.test(error.message) && error.message.length < 200) ? error.message : "Something went wrong. Check your connection and try again."; }
  function showAuthError(message) { var node = document.getElementById("auth-error"); if (node) { node.textContent = message; node.hidden = false; } }
}());
