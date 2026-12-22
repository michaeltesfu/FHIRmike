(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PatientClarification = factory();
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var prefix = "Patient-provided flag or clarification (not clinician-verified; clinical record unchanged): ";
  var qualification = "Patient-reported. Not clinician-verified. The original health record remains unchanged.";

  function fromParagraphs(paragraphs) {
    for (var i = 0; i < paragraphs.length; i++) {
      var text = paragraphs[i];
      if (typeof text !== "string" || !text.startsWith(prefix)) continue;
      var note = text.slice(prefix.length);
      if (note.trim()) return note;
    }
    return "";
  }

  function fromComposition(composition) {
    var section = (composition && composition.section || []).find(function (item) {
      return item.title === "Patient-provided information" && item.text && item.text.div;
    });
    if (!section) return "";
    var doc = new DOMParser().parseFromString(section.text.div, "text/html");
    return fromParagraphs(Array.from(doc.body.querySelectorAll("p")).map(function (p) {
      return p.textContent;
    }));
  }

  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    });
  }

  function card(note, variant) {
    if (!note || !note.trim()) return "";
    var recipient = variant === "recipient";
    var tag = recipient ? "h3" : "h4";
    var classes = recipient ? "recipient-section recipient-patient-note" : "patient-reported-card";
    var qualifierClass = recipient ? "fineprint" : "muted small";
    return '<section class="' + classes + '"><' + tag + '>Important information from the patient</' + tag + '>' +
      '<p class="patient-reported-text">' + escapeText(note) + '</p><p class="' + qualifierClass + '">' +
      escapeText(qualification) + '</p></section>';
  }

  return { fromParagraphs: fromParagraphs, fromComposition: fromComposition, qualification: qualification, card: card };
}));
