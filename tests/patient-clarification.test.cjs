const test = require("node:test");
const assert = require("node:assert/strict");
const clarification = require("../patient-clarification.js");

const prefix = "Patient-provided flag or clarification (not clinician-verified; clinical record unchanged): ";
const contact = "Patient-provided emergency contact: Demo Contact; Friend; 555-0100";

test("only a non-empty approved clarification creates a card", () => {
  assert.equal(clarification.fromParagraphs([]), "");
  assert.equal(clarification.fromParagraphs([contact]), "");
  assert.equal(clarification.fromParagraphs([prefix + "  "]), "");
  assert.equal(clarification.card("", "recipient"), "");
  assert.equal(clarification.card("  ", "patient"), "");
  assert.equal(clarification.fromParagraphs([contact, prefix + "Recent change"]), "Recent change");
});

test("patient text is preserved as text and carries the verification qualification", () => {
  const note = 'New implant <script>alert("demo")</script> & follow-up\nSecond line';
  assert.equal(clarification.fromParagraphs([prefix + note]), note);
  for (const variant of ["patient", "recipient"]) {
    const card = clarification.card(note, variant);
    assert.match(card, /&lt;script&gt;alert\(&quot;demo&quot;\)&lt;\/script&gt; &amp; follow-up/);
    assert.doesNotMatch(card, /<script>/);
    assert.ok(card.includes(clarification.qualification));
    assert.ok(card.includes("Important information from the patient"));
  }
});

test("only the approved patient-information section is read and source content is unchanged", () => {
  const savedParser = global.DOMParser;
  const composition = {
    section: [
      { title: "Allergies", text: { div: "<p>Recorded allergy information</p>" } },
      { title: "Patient-provided information", text: { div: "<p>approved narrative</p>" } }
    ]
  };
  const before = JSON.stringify(composition);
  global.DOMParser = class {
    parseFromString(html) {
      assert.equal(html, "<p>approved narrative</p>");
      return { body: { querySelectorAll: () => [
        { textContent: contact },
        { textContent: prefix + "Patient reports a recent medication change." }
      ] } };
    }
  };
  try {
    assert.equal(clarification.fromComposition(composition), "Patient reports a recent medication change.");
    assert.equal(clarification.fromComposition({ section: [composition.section[0]] }), "");
    assert.equal(JSON.stringify(composition), before);
  } finally {
    if (savedParser === undefined) delete global.DOMParser;
    else global.DOMParser = savedParser;
  }
});
