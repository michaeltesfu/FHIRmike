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
    document.getElementById("viewer-generated").textContent = composition.date ? "Generated " + EmergencyCore.dateLabel(composition.date) : "Generation date not recorded";
    var identity = '<header class="recipient-identity"><div class="eyebrow">Patient</div><h2>' + escapeHtml(name) + '</h2><p>' +
      escapeHtml([patient.birthDate && "Date of birth: " + EmergencyCore.dateLabel(patient.birthDate), patient.gender && "Gender: " + patient.gender].filter(Boolean).join(" · ")) + '</p></header>';
    var overview = [
      overviewSection("Allergies & adverse reactions", fromResources(resources, "AllergyIntolerance", allergy) || '<p class="empty">No allergy entries were included. Confirm allergy status with the patient or source record.</p>', composition, /allerg|adverse reaction|intolerance/i),
      overviewSection("Conditions recorded as active", conditionList(resources, "active"), composition, /condition|problem list/i),
      overviewSection("Medication information", medicationContent(resources, patient), composition, /medication|prescription/i),
      overviewSection("Emergency contact", contactContent(patient, resources, composition), composition, /emergency contact/i)
    ].join("");
    var additional = [
      card("Significant previous encounters", encounterList(resources, true), false),
      card("Potentially relevant, unclassified encounters", encounterList(resources, "potential"), false),
      card("Significant previous procedures", procedureList(resources, true), false),
      card("Other procedures in the report", procedureList(resources, false), false),
      card("Clinical Investigations and Results", investigationContent(resources, composition), false),
      card("Immunizations", fromResources(resources, "Immunization", immunization), false),
      card("Resolved or unclassified conditions", conditionList(resources, "history"), false),
      card("Source details, omissions and limitations", sourceContent(resources, composition), false, "recipient-source-details")
    ].join("");
    var note = PatientClarification.fromComposition(composition);
    var noteCard = PatientClarification.card(note, "recipient");
    var host = document.getElementById("viewer-content");
    host.innerHTML = '<section class="recipient-overview"><h2>Emergency overview</h2>' +
      identity + overviewWarnings(composition) + noteCard +
      '<div class="recipient-overview-grid">' + overview + '</div></section>' +
      '<details class="recipient-additional"><summary>Additional medical information</summary><div>' + additional + '</div></details>';
    var detailsButton = host.querySelector(".recipient-warning-details");
    if (detailsButton) detailsButton.addEventListener("click", function () {
      var additional = host.querySelector(".recipient-additional");
      var source = host.querySelector("#recipient-source-details");
      additional.open = true;
      source.open = true;
      source.querySelector("summary").focus();
      source.scrollIntoView({block: "nearest"});
    });
    document.getElementById("viewer-loading").hidden = true;
    document.getElementById("viewer-report").hidden = false;
  }
  function overviewSection(title, content, composition, match) {
    var kinds = new Set((composition.section || []).filter(function (section) {
      return match.test(section.title || "");
    }).map(limitationKind).filter(Boolean));
    var notices = [];
    if (kinds.has("retrieval")) notices.push("Some source information could not be retrieved.");
    if (kinds.has("missing")) notices.push("Some information in this section is missing or incomplete.");
    return '<section class="recipient-section"><h3>' + escapeHtml(title) + '</h3>' +
      notices.map(function (notice) { return '<p class="recipient-section-notice">' + escapeHtml(notice) + '</p>'; }).join("") +
      (content || '<p class="empty">No information included.</p>') + '</section>';
  }
  function limitationKind(section) {
    var title = section.title || "";
    var clinical = /allerg|adverse reaction|intolerance|condition|problem list|medication|prescription|emergency contact|immunization|investigation|diagnostic|result|procedure|encounter|patient identity/i;
    var generalSource = /sharing scope|omissions|source limitations/i.test(title);
    if ((!clinical.test(title) && !generalSource) || /routine|not included/i.test(title)) return "";
    var codes = section.emptyReason && section.emptyReason.coding || [];
    var reason = codes.map(function (coding) { return String(coding.code || "").toLowerCase(); });
    var doc = section.text && section.text.div && new DOMParser().parseFromString(section.text.div, "text/html");
    var text = [section.emptyReason && section.emptyReason.text].concat(codes.map(function (coding) { return coding.display; }), doc && doc.body.textContent).filter(Boolean).join(" ");
    var statements = text.split(/[.!?;\n]+/).filter(function (line) {
      return !/intentionall|routine|excluded|exclusion|sharing (?:policy|scope)|not included/i.test(line);
    });
    if (statements.some(function (line) {
      return (!generalSource || clinical.test(line)) && /(?:could not|couldn't|failed to|unable to) (?:be )?retriev|\bno .{0,60} could be retrieved|retriev(?:al|e|ing) (?:failed|failure|error)|retrieval (?:was |is )?unavailable/i.test(line);
    })) return "retrieval";
    if (generalSource) return "";
    if (reason.some(function (code) { return ["unavailable", "notasked", "not-asked", "unknown", "asked-unknown", "error"].includes(code); })) return "missing";
    return statements.some(function (line) {
      return /\b(?:information|data|results?|history|details?|records?|status) (?:is |are |was |were )?(?:missing|incomplete|unavailable|not recorded|not available|not retrieved)|\bpartial (?:information|data|results?|history|retrieval)\b|\bno (?:[\w-]+ ){0,3}(?:information|data|results?|history) (?:is |are |was |were )?(?:available|recorded|documented|retrieved)\b/i.test(line);
    }) ? "missing" : "";
  }
  function overviewWarnings(composition) {
    if (!(composition.section || []).some(limitationKind)) return "";
    return '<aside class="recipient-warning"><span>Some information may be incomplete.</span>' +
      '<button type="button" class="recipient-warning-details" aria-controls="recipient-source-details">View details</button></aside>';
  }
  function field(label, value) {
    var text = String(value == null ? "" : value).trim();
    if (!text || /^(?:(?:reason|diagnosis|associated diagnosis|outcome|disposition|outcome\/disposition|complications|follow-up|status) )?not recorded\.?$/i.test(text)) text = "Not recorded";
    return label + ": " + text;
  }
  function card(title, content, open, id) { return '<details class="report-section" ' + (id ? 'id="' + escapeHtml(id) + '" ' : "") + (open ? "open" : "") + '><summary><span>' + escapeHtml(title) + '</span></summary><div class="report-content">' + (content || '<p class="empty">No information included.</p>') + '</div></details>'; }
  function fromResources(resources, types, formatter) {
    var accepted = Array.isArray(types) ? types : [types];
    var list = resources.filter(function (r) { return accepted.indexOf(r.resourceType) >= 0; });
    return list.map(formatter).join("");
  }
  function record(title, details) { return '<article class="clinical-item"><strong>' + escapeHtml(title) + '</strong>' + (details || []).map(function (text) { return '<p>' + escapeHtml(text) + '</p>'; }).join("") + '</article>'; }
  function source(resource) {
    var date = EmergencyCore.resultDate(resource);
    return date ? "Recorded " + EmergencyCore.dateLabel(date) : "";
  }
  function allergy(r) { var reactions = (r.reaction || []).map(function (x) { return [(x.manifestation || []).map(EmergencyCore.conceptText).filter(Boolean).join(", "), x.severity && "Severity: " + x.severity].filter(Boolean).join(" · "); }).filter(Boolean).join("; "); return record(EmergencyCore.conceptText(r.code) || "Substance not recorded", [EmergencyCore.allergyEntryLabel(r), reactions && "Reaction: " + reactions, r.clinicalStatus && "Status: " + EmergencyCore.conceptText(r.clinicalStatus), source(r)].filter(Boolean)); }
  function condition(r) { return record(EmergencyCore.conceptText(r.code) || "Condition not recorded", [field("Source record status", r.clinicalStatus && EmergencyCore.conceptText(r.clinicalStatus)), EmergencyCore.conditionState(r) === "unclassified" && "Clinical status classification: uncertain", r.onsetDateTime && "Since " + EmergencyCore.dateLabel(r.onsetDateTime), source(r)].filter(Boolean)); }
  function conditionList(resources, category) { var list = resources.filter(function (r) { return r.resourceType === "Condition" && (category === "active" ? EmergencyCore.conditionState(r) === "active" : EmergencyCore.conditionState(r) !== "active"); }); return list.map(condition).join("") || '<p class="empty">No conditions in this category were included.</p>'; }
  function medicationContent(resources, patient) {
    var patientReference = "urn:uuid:" + patient.id;
    var meds = resources.filter(function (r) { return ["MedicationRequest", "MedicationStatement"].includes(r.resourceType); }).map(function (r) { return {resource: r, info: EmergencyCore.medicationSummary(r, patientReference)}; });
    if (!meds.length) return '<p class="empty">No medication entries were included.</p>';
    function rows(category) {
      return meds.filter(function (m) { return m.info.category === category; }).map(function (m) {
        var x = m.info;
        var dosing = [x.dose && "Dosage: " + x.dose, x.route && "Route: " + x.route, x.frequency && "Frequency: " + x.frequency].filter(Boolean);
        return record(x.name, [x.provenance, "Status: " + x.status, dosing.join(" · "), x.dates.join(" · "),
          x.missing.length ? "Missing or uncertain: " + x.missing.join(", ") : ""].filter(Boolean));
      }).join("");
    }
    var primary = ["Active prescriptions", "Patient-reported medications"].map(function (category) { var content = rows(category); return content ? '<h3 class="result-group-title">' + escapeHtml(category) + '</h3>' + content : ""; }).join("");
    var secondary = ["Discontinued prescriptions", "Completed prescriptions", "Prescriptions · status uncertain", "Medication statements · reporter uncertain"].map(function (category) { var content = rows(category); return content ? '<details class="other-history"><summary>' + escapeHtml(category) + '</summary>' + content + '</details>' : ""; }).join("");
    return primary + secondary;
  }
  function encounter(r, conditions) { var d = EmergencyCore.encounterDetails(r, conditions), classification = EmergencyCore.encounterClassification(r, conditions); return record(d.significance + " · " + d.type, [d.date, field("Reason", d.reason), field("Associated diagnosis", d.diagnosis), field("Outcome/disposition", d.outcome), field("Status", d.status), classification.indicators.length ? "Documented indicators: " + classification.indicators.join(", ") : ""].filter(Boolean)); }
  function encounterList(resources, category) { var conditions = resources.filter(function (r) { return r.resourceType === "Condition"; }); var list = resources.filter(function (r) { return r.resourceType === "Encounter" && EmergencyCore.encounterClassification(r, conditions).category === (category === true ? "significant" : category); }); var items = list.map(function (r) { return encounter(r, conditions); }).join(""); return (items || '<p class="empty">No encounters in this category were included.</p>') + (category === "potential" && list.length ? '<p class="fineprint">Included because the source records a reason, diagnosis, hospitalization details, or association with an active recorded condition. This rule may miss clinically important events.</p>' : ''); }
  function procedure(r, encounters, conditions) { var d = EmergencyCore.procedureDetails(r, encounters, conditions); return record(d.name, [d.date, field("Status", r.status), field("Reason", d.reason), field("Outcome", d.outcome), field("Complications", d.complications), field("Follow-up", d.followUp)].filter(Boolean)); }
  function procedureList(resources, significant) { var encounters = resources.filter(function (r) { return r.resourceType === "Encounter"; }); var conditions = resources.filter(function (r) { return r.resourceType === "Condition"; }); return resources.filter(function (r) { return r.resourceType === "Procedure" && EmergencyCore.procedureIsSignificant(r, encounters) === significant; }).map(function (r) { return procedure(r, encounters, conditions); }).join("") || '<p class="empty">No procedures in this category were included.</p>'; }
  function investigationContent(resources, composition) {
    var observations = resources.filter(function (r) { return r.resourceType === "Observation"; });
    var reports = resources.filter(function (r) { return r.resourceType === "DiagnosticReport"; });
    var conditions = resources.filter(function (r) { return r.resourceType === "Condition"; });
    var groups = EmergencyCore.investigationGroups(observations, reports, conditions, composition.date);
    function render(r) {
      if (r.resourceType === "DiagnosticReport") return record(EmergencyCore.conceptText(r.code) || "Diagnostic report", [r.conclusion || "Report conclusion not recorded", r.status ? "Status: " + r.status : "Status not recorded", EmergencyCore.resultDate(r) ? EmergencyCore.dateLabel(EmergencyCore.resultDate(r)) : "Date not recorded"]);
      var f = EmergencyCore.finding(r);
      var original = String(f.value == null ? "" : f.value);
      var rounded = original.replace(/(-?\d+\.\d{5,})(?![\d.eE])/g, function (match) {
        var number = Number(match);
        if (!Number.isFinite(number)) return match;
        var compact = String(Number(number.toPrecision(6)));
        return Number(compact) === number ? compact : "≈" + compact;
      });
      var details = [f.date ? EmergencyCore.dateLabel(f.date) : "Date not recorded", f.referenceRange && "Reference range: " + f.referenceRange, f.interpretation && "Interpretation: " + f.interpretation].filter(Boolean);
      return record(f.name, [rounded].concat(details)) + (rounded !== original ? '<details class="recipient-original"><summary>Recorded value</summary><p>' + escapeHtml(original) + '</p></details>' : "");
    }
    var associated = groups.associations.map(function (group) { return '<h3 class="result-group-title">' + escapeHtml(group.association + " results associated with documented " + group.condition) + '</h3>' + group.results.map(render).join(""); }).join("");
    var other = groups.other.length ? '<details class="other-history"><summary>Other results (' + groups.other.length + ')</summary>' + groups.other.map(render).join("") + '</details>' : "";
    return associated + other + '<p class="fineprint">Results are shown with their recorded dates when available and ordered newest first within each group. Associations use documented condition and result names only; they are organizational and not recommendations.</p>';
  }
  function immunization(r) { return record(EmergencyCore.conceptText(r.vaccineCode) || "Vaccine not recorded", [r.occurrenceDateTime ? EmergencyCore.dateLabel(r.occurrenceDateTime) : source(r), r.status && "Status: " + r.status].filter(Boolean)); }
  function fromNarrative(composition, title) { var section = (composition.section || []).find(function (s) { return s.title === title && s.text && s.text.div; }); if (!section) return ""; var parser = new DOMParser(); var doc = parser.parseFromString(section.text.div, "text/html"); return Array.from(doc.body.querySelectorAll("p")).map(function (p) { return record(title, [p.textContent]); }).join(""); }
  function sourceContent(resources, composition) {
    var narrativeTitles = ["Sharing scope and omissions", "Other retrieved encounters not included", "Clinical notes included", "Patient-provided information", "Emergency contact"];
    var seen = new Set();
    var groups = [];
    (composition.section || []).forEach(function (section) {
      if (section.title === "Patient-provided information") return;
      var lines = [];
      if (section.emptyReason && section.emptyReason.coding && section.emptyReason.coding[0]) {
        lines.push(section.emptyReason.coding[0].display || "No information available");
      }
      if (section.text && section.text.div) {
        var patient = resources.find(function (r) { return r.resourceType === "Patient"; });
        var hasContact = (patient && (patient.contact || []).length) || resources.some(function (r) { return r.resourceType === "RelatedPerson"; });
        if (section.title === "Emergency contact" && !hasContact) return;
        var doc = new DOMParser().parseFromString(section.text.div, "text/html");
        var paragraphs = Array.from(doc.body.querySelectorAll("p"));
        var text = paragraphs.length ? paragraphs.map(function (p) { return p.textContent; }) : [doc.body.textContent];
        if (!narrativeTitles.includes(section.title)) {
          text = text.filter(function (line) {
            return /omit|limit|unavailable|uncertain|partial|failed|incomplete|could not be retriev|unable to retriev|not (included|recorded|available|retrieved|provided|known)|no ([\w-]+ ){0,3}(information|data|results|history)/i.test(line);
          });
        }
        lines = lines.concat(text);
      }
      lines = lines.map(function (line) { return line.replace(/\s+/g, " ").trim(); }).filter(function (line) {
        if (!line || seen.has(line)) return false;
        seen.add(line);
        return true;
      });
      if (lines.length) groups.push(record(section.title || "Source information", lines));
    });
    var patient = resources.find(function (r) { return r.resourceType === "Patient"; });
    var identifier = patient && patient.identifier && patient.identifier[0];
    if (identifier && identifier.value) {
      groups.push(record("Source identifier", [identifier.value, "Issued by: " + (identifier.assigner && identifier.assigner.display || "Source not recorded")]));
    }
    var narratives = (composition.section || []).filter(function (section) { return section.text && section.text.div; }).map(function (section) {
      var doc = new DOMParser().parseFromString(section.text.div, "text/html");
      var text = doc.body.textContent.trim();
      return text ? record(section.title || "Source section", [text]) : "";
    }).join("");
    var structured = resources.filter(function (resource) {
      return resource.resourceType !== "Patient" && resource.resourceType !== "Composition";
    }).map(function (resource) {
      var details = EmergencySharing.readableDetails(resource);
      return details.length ? record(resource.resourceType, details.map(function (detail) { return detail.label + ": " + detail.value; })) : "";
    }).join("");
    if (narratives) groups.push('<details class="other-history"><summary>Original section narratives</summary>' + narratives + '</details>');
    if (structured) groups.push('<details class="other-history"><summary>Structured source record details</summary>' + structured + '</details>');
    return groups.join("") || '<p class="empty">No source limitations were recorded. The report may still be incomplete or out of date.</p>';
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
    if (!parts.length) parts.push(fromNarrative(composition, "Emergency contact"));
    return parts.join("") || '<p class="empty">Emergency contact information was not included in this report.</p>';
  }
  function showFailure(error) { document.getElementById("viewer-loading").hidden = true; document.getElementById("viewer-error").hidden = false; var message = error && error.message; document.getElementById("viewer-error-message").textContent = message || "The report could not be opened. Check the link and try again."; }
  function escapeHtml(value) { return String(value == null ? "" : value).replace(/[&<>\"']/g, function (char) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]; }); }
}());
