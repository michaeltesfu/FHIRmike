(function () {
    "use strict";
  
    // The export uses only the already rendered, patient-approved recipient report.
    const SUMMARY_SECTIONS = [
      "Significant previous encounters",
      "Significant previous procedures"
    ];
    const OMIT_MED_HISTORY = [
      "Discontinued prescriptions",
      "Completed prescriptions"
    ];
    const SOURCE_TECHNICAL = [
      "Sharing scope and omissions",
      "Other retrieved encounters not included"
    ];
  
    document.addEventListener("DOMContentLoaded", function () {
      const report = document.getElementById("viewer-report");
      const content = document.getElementById("viewer-content");
      if (!report || !content) return;
  
      const controls = document.createElement("div");
      controls.style.marginBottom = "16px";
  
      const status = document.createElement("p");
      status.setAttribute("role", "status");
  
      function button(label, mode, primary) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = primary ? "button primary" : "button";
        b.style.margin = "0 10px 8px 0";
        b.textContent = label;
  
        b.addEventListener("click", function () {
          status.textContent = "";
          if (!report.hidden) {
            openPrintReport(report, content, mode, status);
          }
        });
  
        controls.appendChild(b);
      }
  
      button("Print / Save Emergency Summary", "summary", true);
      button("Print / Save Detailed Report", "detailed", false);
  
      const notice = document.createElement("p");
      notice.className = "muted";
      notice.textContent =
        "Printed or saved copies cannot be revoked by disabling the share link.";
  
      controls.append(notice, status);
      report.insertBefore(controls, content);
    });
  
    function openPrintReport(report, content, mode, status) {
      const overview = content.querySelector(".recipient-overview");
      const source = content.querySelector("#recipient-source-details");
      const title = report.querySelector(".viewer-title");
      const disclaimer = report.querySelector(".disclaimer");
  
      const sections = Array.from(
        content.querySelectorAll("details.report-section")
      );
  
      if (
        !overview || !source || !title || !disclaimer ||
        !SUMMARY_SECTIONS.every(name =>
          sections.some(s => heading(s) === name)
        )
      ) {
        status.textContent =
          "The printable report could not be prepared.";
        return;
      }
  
      const win = window.open("about:blank", "_blank");
  
      if (!win) {
        status.textContent =
          "The print window was blocked. Allow pop-ups and try again.";
        return;
      }
  
      try {
        const doc = win.document;
        const summary = mode === "summary";
        const label = summary
          ? "Emergency Summary"
          : "Detailed Medical Report";
  
        doc.title = "EmergencyReady — " + label;
        doc.documentElement.lang = "en";
  
        const style = doc.createElement("style");
        style.textContent = PRINT_CSS;
        doc.head.appendChild(style);
        doc.body.replaceChildren();
  
        const actions = element(doc, "div", "", "print-actions");
        const print = element(doc, "button", "Print / Save as PDF");
  
        print.type = "button";
        actions.appendChild(print);
  
        const tip = element(
          doc,
          "p",
          "For a clean PDF, turn off Headers and footers in your browser's print settings."
        );
  
        actions.appendChild(tip);
        doc.body.appendChild(actions);
  
        const main = doc.createElement("main");
        const titleCopy = copyContent(title, doc);
        const h1 = titleCopy.querySelector("h1");
  
        if (h1) h1.textContent = label;
        main.appendChild(titleCopy);
  
        const note = element(doc, "p", "", "export-note");
  
        const permanent = " Saved copies cannot be revoked.";
  
        const summaryNote =
          "Condensed report: excludes completed and discontinued prescriptions, " +
          "other encounters and procedures, investigations, immunizations, " +
          "resolved or unclassified conditions and expanded source records. " +
          "See the detailed report.";
  
          const detailedNote =
          "Detailed report includes expanded source documentation and exact recorded investigation values when available.";
  
        note.textContent =
          (summary ? summaryNote : detailedNote) + permanent;
  
        // Copy the clinical overview without changing the live viewer.
        const overviewCopy = doc.createElement("section");
        const identity = Array.from(overview.children).find(child =>
          child.matches(".recipient-identity")
        );
        const patientNote = Array.from(overview.children).find(child =>
          child.matches(".recipient-patient-note")
        );
        const patientText = patientNote &&
          patientNote.querySelector(".patient-reported-text")?.textContent;

        if (identity) appendCopy(overviewCopy, identity, doc);
        if (patientText && patientText.trim()) {
          appendCopy(overviewCopy, patientNote, doc);
        }
        overviewCopy.appendChild(note);

        Array.from(overview.children).forEach(child => {
          if (child === identity || child === patientNote) return;
          if (child.matches(".recipient-overview-grid")) {
            Array.from(child.children).forEach(s => {
              if (s.matches(".recipient-section")) {
                overviewCopy.appendChild(formatOverview(s, doc, summary));
              } else {
                appendCopy(overviewCopy, s, doc);
              }
            });
          } else if (child.matches(".recipient-section")) {
            overviewCopy.appendChild(formatOverview(child, doc, summary));
          } else {
            appendCopy(overviewCopy, child, doc);
          }
        });
  
        main.appendChild(overviewCopy);
  
        sections
          .filter(s =>
            s !== source &&
            (!summary || SUMMARY_SECTIONS.includes(heading(s)))
          )
          .forEach(s =>
            main.appendChild(formatSection(s, doc))
          );
  
        const sourceNotesCopy = sourceNotes(source, doc, summary);
        omitRepeatedPatientClarification(sourceNotesCopy, patientText);
        main.appendChild(sourceNotesCopy);
        main.appendChild(copyContent(disclaimer, doc));
        doc.body.appendChild(main);

  // Include expanded source documentation in the detailed report.
if (!summary) {
  const appendix = makeAppendix(source, content, doc);
  omitRepeatedPatientClarification(appendix, patientText);
  main.appendChild(appendix);
}

// Open the print and PDF-saving dialog.
print.addEventListener("click", function () {
  win.print();
});
        win.opener = null;
  
      } catch (_) {
        win.close();
  
        status.textContent =
          "The printable report could not be prepared. Please try again.";
      }
    }
  
    function element(doc, tag, text, className) {
      const node = doc.createElement(tag);
  
      if (text) node.textContent = text;
      if (className) node.className = className;
  
      return node;
    }
  
    function heading(node) {
      const h = node.querySelector(":scope > summary, :scope > h3");
      return h ? h.textContent.trim() : "";
    }
  
    function isRecord(node) {
      return node.matches("article.clinical-item");
    }
  
    function recordTitle(node) {
      const title = node.querySelector(":scope > strong");
      return title ? title.textContent.trim() : "Not recorded";
    }
  
    function recordLines(node) {
      return Array.from(node.querySelectorAll(":scope > p"))
        .map(p => p.textContent.trim())
        .filter(Boolean);
    }
  
    function fields(lines) {
      const rest = lines.slice();
  
      return {
        take(label) {
          const prefix = label.toLowerCase() + ":";
  
          const i = rest.findIndex(s =>
            s.toLowerCase().startsWith(prefix)
          );
  
          if (i < 0) return "Not recorded";
  
          return missing(
            rest.splice(i, 1)[0].slice(prefix.length).trim()
          );
        },
  
        prefixed(prefix) {
          const i = rest.findIndex(s =>
            s.toLowerCase().startsWith(prefix.toLowerCase())
          );
  
          return i < 0
            ? ""
            : rest.splice(i, 1)[0].slice(prefix.length).trim();
        },
  
        first() {
          return rest.shift() || "";
        },
  
        rest
      };
    }
  
    function missing(s) {
      return !s ||
        /^(?:(?:associated diagnosis|reason|outcome\/disposition|outcome|complications|follow-up|status|date|dosage|dose|route|frequency) )?not recorded\.?$/i.test(s)
        ? "Not recorded"
        : s;
    }
  
    // Date formatting and chronological ordering.
  
    const MONTHS = [
      "Jan", "Feb", "Mar", "Apr",
      "May", "Jun", "Jul", "Aug",
      "Sep", "Oct", "Nov", "Dec"
    ];
  
    function dateParts(s) {
      const m = String(s).trim().match(
        /^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})$/
      );
  
      if (!m) return null;
  
      const month = MONTHS.findIndex(x =>
        m[2].toLowerCase().startsWith(x.toLowerCase())
      );
  
      return month < 0
        ? null
        : [Number(m[3]), month + 1, Number(m[1])];
    }
  
    function compactDate(s) {
      const range = String(s || "").split(/\s+[–—]\s+/);
  
      if (range.length !== 2) return missing(s);
  
      if (range[0] === range[1]) return range[0];
  
      const a = dateParts(range[0]);
      const b = dateParts(range[1]);
  
      if (
        a && b &&
        a[0] === b[0] &&
        a[1] === b[1]
      ) {
        return a[2] + "–" + range[1];
      }
  
      return s;
    }
  
    function dateKey(s) {
      const p = dateParts(
        String(s).split(/\s+[–—]\s+/)[0]
      );
  
      return p
        ? p[0] * 10000 + p[1] * 100 + p[2]
        : -1;
    }
  
    function sorted(rows) {
      return rows.slice().sort(
        (a, b) => dateKey(b.date) - dateKey(a.date)
      );
    }
  
    // Generate compact tables.
  
    function makeTable(doc, headers, rows) {
      const table = doc.createElement("table");
      const head = doc.createElement("thead");
      const hr = doc.createElement("tr");
  
      headers.forEach(h => {
        const th = element(doc, "th", h);
        th.scope = "col";
  
        hr.appendChild(th);
      });
  
      head.appendChild(hr);
      table.appendChild(head);
  
      const body = doc.createElement("tbody");
  
      rows.forEach(row => {
        const tr = doc.createElement("tr");
  
        row.cells.forEach(value => {
          tr.appendChild(
            element(doc, "td", value || "Not recorded")
          );
        });
  
        body.appendChild(tr);
      });
  
      table.appendChild(body);
  
      return table;
    }
  
    function row(date, cells) {
      return { date, cells };
    }
  
    function joinLines(lines) {
      return lines.filter(Boolean).join("\n");
    }
  
    function withExtras(value, extra) {
      return joinLines([value, ...extra]);
    }
  
    // Format conditions.
  
    function conditionRow(record) {
      const f = fields(recordLines(record));
  
      const status = f.take("Source record status");
      const since = f.prefixed("Since ");
      const recorded = f.prefixed("Recorded ");
  
      const dates = since && since === recorded
        ? "Since & recorded: " + since
        : joinLines([
            since && "Since: " + since,
            recorded && "Recorded: " + recorded
          ]);
  
      return row(since || recorded, [
        recordTitle(record),
        status,
        withExtras(dates, f.rest)
      ]);
    }
  
    // Format medications while preserving prescription uncertainty.
  
    function medicationRow(record) {
      const f = fields(
        recordLines(record).flatMap(line => line.split(" · "))
      );
  
      const status = f.take("Status");
      const dose = f.take("Dosage");
      const route = f.take("Route");
      const freq = f.take("Frequency");
  
      const dates = f.rest.filter(s =>
        /^(Ordered|Recorded|Reported|Started|Ended|Effective|Authored|Last updated|Date|Stopped)\b/i.test(s)
      );
  
      const other = f.rest
        .filter(s => !dates.includes(s))
        .map(line => {
          if (!line.startsWith("Missing or uncertain: ")) {
            return line;
          }
  
          // Remove repeated missing-field descriptions only.
  
          const remaining = line
            .slice("Missing or uncertain: ".length)
            .split(", ")
            .filter(item => !(
              (dose === "Not recorded" &&
                /^(?:dosage|dose) not recorded$/i.test(item)) ||
  
              (route === "Not recorded" &&
                /^route not recorded$/i.test(item)) ||
  
              (freq === "Not recorded" &&
                /^frequency not recorded$/i.test(item))
            ));
  
          return remaining.length
            ? "Missing or uncertain: " + remaining.join(", ")
            : "";
        })
        .filter(Boolean);
  
      const ordered = dates.find(s => /^Ordered /i.test(s));
  
      return row(ordered ? ordered.slice(8) : "", [
        recordTitle(record),
  
        withExtras(status, other),
  
        [dose, route, freq].every(v => v === "Not recorded")
          ? "Not recorded"
          : joinLines([
              "Dose: " + dose,
              "Route: " + route,
              "Frequency: " + freq
            ]),
  
        joinLines(dates)
      ]);
    }
  
    function takeDate(f) {
      // Do not mistake a reason or another clinical field for a date.
  
      if (
        !f.rest.length ||
        /^(Reason|Associated diagnosis|Outcome(?:\/disposition)?|Status|Complications|Follow-up|Reference range|Interpretation|Documented indicators):/i.test(f.rest[0])
      ) {
        return "";
      }
  
      return f.first();
    }
  
    // Format encounters.
  
    function encounterRow(record) {
      const f = fields(recordLines(record));
  
      const date = takeDate(f);
      const reason = f.take("Reason");
      const diagnosis = f.take("Associated diagnosis");
      const outcome = f.take("Outcome/disposition");
      const status = f.take("Status");
  
      const indicators = f.prefixed("Documented indicators: ");
  
      const type = recordTitle(record);
  
      const display = type
        .replace(
          /^Emergency visit · Emergency Room Admission$/i,
          "ER visit"
        )
        .replace(
          /^Hospitalization · Encounter Inpatient$/i,
          "Inpatient hospitalization"
        )
        .replace(
          /^Emergency visit · Emergency room admission \(procedure\)$/i,
          "ER visit (procedure record)"
        )
        .replace(
          /^Potentially relevant · unclassified · /i,
          ""
        );
  
      return row(date, [
        compactDate(date),
        display,
        reason,
        diagnosis,
  
        outcome ===
          "Discharged to home care or self care (routine discharge)"
          ? "Home/self-care (routine discharge)"
          : outcome,
  
        withExtras(status, [
          indicators && "Indicators: " + indicators,
          ...f.rest
        ])
      ]);
    }
  
    // Format procedures.
  
    function procedureRow(record) {
      const f = fields(recordLines(record));
  
      const date = takeDate(f);
      const status = f.take("Status");
      const reason = f.take("Reason");
      const outcome = f.take("Outcome");
      const complications = f.take("Complications");
      const followup = f.take("Follow-up");
  
      return row(date, [
        compactDate(date),
        recordTitle(record),
        reason,
        status,
  
        withExtras(
          joinLines([
            "Outcome: " + outcome,
            "Complications: " + complications,
            "Follow-up: " + followup
          ]),
          f.rest
        )
      ]);
    }
  
    // Format investigations without inventing new interpretations.
  
    function resultRow(record) {
      const f = fields(recordLines(record));
  
      const value = f.first();
  
      let status = f.prefixed("Status: ");
  
      const unknownStatus = f.rest.findIndex(line =>
        /^Status not recorded\.?$/i.test(line)
      );
  
      if (unknownStatus >= 0) {
        f.rest.splice(unknownStatus, 1);
        status = "Not recorded";
      }
  
      const date = takeDate(f);
  
      const range = f.prefixed("Reference range: ");
      const interpretation = f.prefixed("Interpretation: ");
  
      return row(date, [
        recordTitle(record),
        value,
        compactDate(date),
  
        withExtras(
          joinLines([
            range && "Range: " + range,
            interpretation && "Interpretation: " + interpretation,
            status && "Status: " + status
          ]),
          f.rest
        )
      ]);
    }
  
    // Format immunizations.
  
    function immunizationRow(record) {
      const f = fields(recordLines(record));
  
      const status = f.take("Status");
      const date = f.first();
  
      return row(date, [
        recordTitle(record),
        compactDate(date),
        withExtras(status, f.rest)
      ]);
    }
  
    const TABLES = {
      conditions: [
        ["Condition", "Source status", "Dates / details"],
        conditionRow,
        false
      ],
  
      medication: [
        [
          "Medication",
          "Recorded status / context",
          "Dose / route / frequency",
          "Dates"
        ],
        medicationRow,
        true
      ],
  
      encounters: [
        [
          "Date",
          "Encounter",
          "Reason",
          "Associated diagnosis",
          "Disposition",
          "Status / indicators"
        ],
        encounterRow,
        true
      ],
  
      procedures: [
        [
          "Date",
          "Procedure",
          "Reason",
          "Status",
          "Outcome / follow-up"
        ],
        procedureRow,
        true
      ],
  
      results: [
        [
          "Investigation",
          "Result / conclusion",
          "Date",
          "Reference / interpretation / status"
        ],
        resultRow,
        false
      ],
  
      immunizations: [
        ["Vaccine", "Recorded date", "Status"],
        immunizationRow,
        true
      ]
    };
  
    // Preserve existing clinical groupings and notices.
  
    function formatGroup(parent, output, doc, kind, summary) {
      let pending = [];
  
      function flush() {
        if (!pending.length) return;
  
        const [columns, formatter, sort] = TABLES[kind];
        const rows = pending.map(formatter);
  
        output.appendChild(
          makeTable(doc, columns, sort ? sorted(rows) : rows)
        );
  
        pending = [];
      }
  
      Array.from(parent.children).forEach(child => {
        if (child.hidden) return;
  
        if (isRecord(child)) {
          pending.push(child);
          return;
        }
  
        if (
          kind === "results" &&
          child.matches("details.recipient-original")
        ) {
          return;
        }
  
        flush();
  
        if (child.matches("details.other-history")) {
          const name = heading(child);
  
          if (
            summary &&
            kind === "medication" &&
            OMIT_MED_HISTORY.includes(name)
          ) {
            return;
          }
  
          output.appendChild(element(doc, "h3", name));
  
          formatGroup(child, output, doc, kind, summary);
  
        } else if (child.matches(".report-content")) {
  
          formatGroup(child, output, doc, kind, summary);
  
        } else if (!child.matches("summary")) {
  
          appendCopy(output, child, doc);
        }
      });
  
      flush();
    }
  
    function formatOverview(node, doc, summary) {
      const name = heading(node);
  
      const kind =
        name === "Conditions recorded as active"
          ? "conditions"
          : name === "Medication information"
            ? "medication"
            : null;
  
      if (!kind) return copyContent(node, doc);
  
      const out = element(doc, "section", "", "recipient-section");
  
      formatGroup(node, out, doc, kind, summary);
  
      if (
        kind === "medication" &&
        summary &&
        !out.querySelector("table")
      ) {
        const omitted = Array.from(
          node.querySelectorAll("details.other-history")
        ).some(s =>
          OMIT_MED_HISTORY.includes(heading(s))
        );
  
        if (omitted) {
          out.appendChild(
            element(
              doc,
              "p",
              "No active prescriptions or patient-reported medication records " +
              "were included in this summary. Completed or discontinued " +
              "prescriptions are available in the detailed report. " +
              "Current medication use is not confirmed."
            )
          );
        }
      }
  
      return out;
    }
  
    function formatSection(node, doc) {
      const name = heading(node);
  
      const kind =
        /encounters$/i.test(name)
          ? "encounters"
          : /procedures(?: in the report)?$/i.test(name)
            ? "procedures"
            : name === "Clinical Investigations and Results"
              ? "results"
              : name === "Immunizations"
                ? "immunizations"
                : name === "Resolved or unclassified conditions"
                  ? "conditions"
                  : null;
  
      if (!kind) return copyContent(node, doc);
  
      const out = doc.createElement("section");
  
      out.appendChild(element(doc, "h2", name));
  
      formatGroup(node, out, doc, kind, false);
  
      return out;
    }
  
    // Replace lengthy technical duplication with concise notices.
    // Full source documentation is included in the detailed report appendix.
  
    function sourceNotes(source, doc, summary) {
      const out = doc.createElement("section");
  
      out.appendChild(
        element(doc, "h2", "Report limitations and additional notes")
      );
  
      const records = Array.from(
        source.querySelectorAll(
          ":scope > .report-content > article.clinical-item"
        )
      );
  
      const technical = records.filter(r =>
        SOURCE_TECHNICAL.includes(recordTitle(r))
      );
  
      const scope = technical
        .map(r => recordLines(r).join(" "))
        .join(" ");
  
      const general = [];
  
      if (
        technical.some(r =>
          recordTitle(r) === "Other retrieved encounters not included"
        )
      ) {
        general.push(
          "Routine encounters were omitted from the shared report."
        );
      }
  
      if (
        technical.some(r =>
          recordTitle(r) === "Sharing scope and omissions"
        )
      ) {
        general.push(
          "Selected source fields may have been excluded by the sharing policy."
        );
      }
  
      if (/unresolved Encounter reference/i.test(scope)) {
        general.push(
          "Some records could not be linked to their original encounters."
        );
      }
  
      if (/security|restricted|withheld/i.test(scope)) {
        general.push(
          "Some information may have been excluded because of source access or sharing restrictions."
        );
      }
  
      if (/vital.sign/i.test(scope)) {
        general.push("Vital signs are not included.");
      }
  
      records.forEach(r => {
        const name = recordTitle(r);
  
        if (SOURCE_TECHNICAL.includes(name)) return;
  
        if (
          /^(Patient-provided information|Clinical notes included|Source identifier)$/i.test(name)
        ) {
          appendCopy(out, r, doc);
          return;
        }
  
        const lines = recordLines(r);
  
        const notice = lines.filter(line =>
          line.length <= 250 &&
          /^(?:No (?:information|data|results|history|eligible or patient-confirmed contact)|Information (?:could not|was|is)|Some (?:source )?(?:information|data|records|results)|Source information|Retrieval |Partial |Unavailable\b)/i.test(line)
        );
  
        if (notice.length) {
          out.appendChild(
            element(doc, "p", name + ": " + notice.join(" · "))
          );
  
        } else if (
          lines.some(line =>
            /could not be (?:fully )?retriev|retrieval (?:failure|failed|unavailable)|information (?:is|was) (?:unavailable|incomplete)|partial retrieval/i.test(line)
          )
        ) {
          out.appendChild(
            element(
              doc,
              "p",
              name + ": Source information may be incomplete or unavailable; see source details."
            )
          );
  
        } else if (
          !/allerg|medication|condition|problem|encounter|procedure|immunization|investigation|diagnostic|result|emergency contact/i.test(name)
        ) {
          // Preserve unfamiliar source sections.
  
          appendCopy(out, r, doc);
        }
      });
  
      general.forEach(line =>
        out.appendChild(element(doc, "p", line))
      );
  
      out.appendChild(
        element(
          doc,
          "p",
          summary
            ? "Confirm information with the patient or source records. " +
              "Additional source details are available in the detailed report and original viewer."
            : "Confirm information with the patient or source records. " +
                "Additional source documentation and exact recorded investigation values, where available, are included in the appendix."
        )
      );
  
      return out;
    }
  
   // Construct the optional expanded appendix.
  
    function makeAppendix(source, content, doc) {
      const appendix = element(
        doc,
        "section",
        "",
        "source-appendix"
      );
  
      appendix.appendChild(
        element(doc, "h2", "Expanded source appendix")
      );
  
      appendix.appendChild(
        element(
          doc,
          "p",
          "Source documentation may repeat information in the clinical report."
        )
      );
  
      appendCopy(appendix, source, doc);
  
      const records = Array.from(
        content.querySelectorAll("details.recipient-original")
      );
  
      if (records.length) {
        appendix.appendChild(
          element(doc, "h3", "Exact recorded investigation values")
        );
  
        const rows = records.map(node => {
          const previous = node.previousElementSibling;
  
          const lines = previous && isRecord(previous)
            ? recordLines(previous)
            : [];
  
          return row("", [
            previous && isRecord(previous)
              ? recordTitle(previous)
              : "Recorded value",
  
            lines[1] || "Not recorded",
  
            node.querySelector("p")?.textContent.trim() ||
              "Not recorded"
          ]);
        });
  
        appendix.appendChild(
          makeTable(
            doc,
            ["Investigation", "Date", "Exact recorded value"],
            rows
          )
        );
      }
  
      return appendix;
    }
  
    // The approved clarification is already printed in the overview. Keep
    // other text in the source narrative, including any contact information.
    function omitRepeatedPatientClarification(root, patientText) {
      if (!patientText || !patientText.trim()) return;
      const repeated =
        "Patient-provided flag or clarification (not clinician-verified; clinical record unchanged): " +
        patientText;

      Array.from(root.querySelectorAll("article.clinical-item")).forEach(record => {
        if (recordTitle(record) !== "Patient-provided information") return;
        Array.from(record.querySelectorAll(":scope > p")).forEach(paragraph => {
          const text = paragraph.textContent;
          if (!text.includes(repeated)) return;
          const remaining = text.replace(repeated, "").trim();
          if (remaining) paragraph.textContent = remaining;
          else paragraph.remove();
        });
        if (!record.querySelector(":scope > p")) record.remove();
      });
    }

    // Copy permitted report elements without copying link targets,
    // arbitrary HTML attributes, scripts or interactive controls.
  
    const EXCLUDED = new Set([
      "button", "input", "script", "style", "link",
      "img", "svg", "iframe", "form", "canvas",
      "video", "audio", "object", "embed"
    ]);
  
    const ALLOWED = new Set([
      "div", "section", "article", "header", "aside",
      "h1", "h2", "h3", "h4", "h5", "h6",
      "p", "span", "strong", "b", "em", "i",
      "ul", "ol", "li", "table", "thead", "tbody",
      "tr", "th", "td", "dl", "dt", "dd", "br", "hr"
    ]);
  
    const CLASSES = [
      "clinical-item",
      "recipient-identity",
      "recipient-section",
      "recipient-patient-note",
      "patient-reported-text",
      "recipient-warning",
      "recipient-section-notice",
      "disclaimer",
      "fineprint",
      "empty",
      "eyebrow"
    ];
  
    function copyContent(node, doc) {
      if (node.nodeType === 3) {
        return doc.createTextNode(node.nodeValue);
      }
  
      if (node.nodeType !== 1 || node.hidden) {
        return null;
      }
  
      const tag = node.tagName.toLowerCase();
  
      if (EXCLUDED.has(tag)) return null;
  
      const output = doc.createElement(
        tag === "details"
          ? "section"
          : tag === "summary"
            ? "h3"
            : tag === "a"
              ? "span"
              : ALLOWED.has(tag)
                ? tag
                : "div"
      );
  
      CLASSES.forEach(name => {
        if (node.classList.contains(name)) {
          output.classList.add(name);
        }
      });
  
      Array.from(node.childNodes).forEach(child =>
        appendCopy(output, child, doc)
      );
  
      return output;
    }
  
    function appendCopy(parent, node, doc) {
      const copy = copyContent(node, doc);
  
      if (copy) parent.appendChild(copy);
    }
  
    // Print layout and visual formatting.
  
    const PRINT_CSS = `
      @page {
        size: auto;
        margin: 12mm;
      }
  
      body {
        color: #17332e;
        background: white;
        font: 10pt/1.28 Arial, sans-serif;
      }
  
      h1 {
        font-size: 21pt;
        margin: 3pt 0;
      }
  
      h2 {
        font-size: 13pt;
        margin: 9pt 0 4pt;
      }
  
      h3 {
        font-size: 11pt;
        margin: 6pt 0 3pt;
      }
  
      h1, h2, h3 {
        break-after: avoid;
      }
  
      p {
        margin: 3pt 0;
        overflow-wrap: anywhere;
        orphans: 2;
        widows: 2;
      }
  
      .recipient-identity {
        border: 1px solid #adc9c2;
        padding: 6pt;
        margin: 4pt 0;
        break-inside: avoid;
      }
  
      .recipient-identity h2 {
        margin: 1pt 0;
        font-size: 16pt;
      }
  
      .eyebrow {
        font-size: 8pt;
        text-transform: uppercase;
        letter-spacing: .06em;
      }
  
      .clinical-item {
        border-bottom: 1px solid #dce6e2;
        padding: 3pt 0;
        margin: 2pt 0;
      }
  
      .clinical-item strong {
        display: block;
        break-after: avoid;
      }
  
      .clinical-item p {
        margin: 2pt 0;
      }
  
      .recipient-patient-note {
        border: 1px solid #adc9c2;
        padding: 6pt;
        margin: 4pt 0;
        break-inside: avoid;
        page-break-inside: avoid;
      }

      .patient-reported-text {
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      .recipient-warning,
      .recipient-section-notice {
        color: #684b1e;
      }
  
      .fineprint,
      .disclaimer,
      .export-note {
        color: #444;
        font-size: 9pt;
      }
  
      .export-note {
        border-left: 2px solid #adc9c2;
        padding: 3pt 6pt;
      }
  
      .disclaimer {
        border-top: 1px solid #ddd;
        margin-top: 6pt;
        padding-top: 3pt;
      }
  
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 9.5pt;
        margin: 3pt 0 5pt;
      }
  
      thead {
        display: table-header-group;
      }
  
      th, td {
        text-align: left;
        vertical-align: top;
        padding: 4pt;
        border-bottom: 1px solid #d4e1dd;
        overflow-wrap: anywhere;
        white-space: pre-line;
      }
  
      th {
        color: #174f45;
        background: #edf4f1;
        border-bottom: 1px solid #8aada4;
      }
  
      tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }
  
      .source-appendix {
        break-before: page;
      }
  
      .print-actions {
        padding: 10px 0;
        margin-bottom: 12px;
        border-bottom: 1px solid #ddd;
      }
  
      .print-actions button {
        color: white;
        background: #17685c;
        border: 0;
        border-radius: 6px;
        padding: 9px 14px;
        cursor: pointer;
      }
  
      .print-actions label {
        display: block;
        margin: 10px 0;
      }
  
      [hidden] {
        display: none !important;
      }
  
      @media screen {
        body {
          max-width: 900px;
          margin: 20px auto;
          padding: 0 20px;
        }
      }
  
      @media print {
        .print-actions {
          display: none !important;
        }
      }
    `;
  }());
