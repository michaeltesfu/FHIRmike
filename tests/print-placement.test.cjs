const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Small DOM fixture for exercising the actual print-window construction.
class Element {
  constructor(tag, className = "") {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.className = className;
    this.childNodes = [];
    this.style = {};
    this.events = {};
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: name => {
        if (!this.classList.contains(name)) this.className += " " + name;
      }
    };
  }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get textContent() { return this.childNodes.map(n => n.textContent).join(""); }
  set textContent(value) { this.childNodes = []; if (value) this.appendChild(text(value)); }
  appendChild(node) { node.parentNode = this; this.childNodes.push(node); return node; }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  replaceChildren(...nodes) { this.childNodes = []; this.append(...nodes); }
  insertBefore(node, reference) {
    node.parentNode = this;
    this.childNodes.splice(this.childNodes.indexOf(reference), 0, node);
  }
  remove() {
    if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter(n => n !== this);
  }
  addEventListener(name, fn) { this.events[name] = fn; }
  setAttribute() {}
  matches(selector) {
    const tag = selector.match(/^[a-z]+/i);
    const cls = selector.match(/\.([\w-]+)/);
    const id = selector.match(/#([\w-]+)/);
    return (!tag || this.tagName === tag[0].toUpperCase()) &&
      (!cls || this.classList.contains(cls[1])) && (!id || this.id === id[1]);
  }
  querySelectorAll(selector) {
    if (selector.includes(",")) {
      return this.children.filter(n => selector.split(",").some(part =>
        n.matches(part.trim().replace(/^:scope > /, ""))
      ));
    }
    if (selector.startsWith(":scope > ")) {
      let nodes = [this];
      selector.slice(9).split(" > ").forEach(part => {
        nodes = nodes.flatMap(n => n.children.filter(c => c.matches(part)));
      });
      return nodes;
    }
    return this.children.flatMap(child => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector)
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
function text(value) { return { nodeType: 3, nodeValue: value, textContent: value }; }
function el(tag, cls, ...children) {
  const node = new Element(tag, cls);
  children.forEach(child => node.appendChild(typeof child === "string" ? text(child) : child));
  return node;
}
function documentFixture() {
  return {
    documentElement: {}, head: el("head"), body: el("body"),
    createElement: tag => el(tag, ""), createTextNode: text
  };
}
const prefix = "Patient-provided flag or clarification (not clinician-verified; clinical record unchanged): ";
const qualification = "Patient-reported. Not clinician-verified. The original health record remains unchanged.";

function printFixture(mode, note) {
  const identity = el("header", "recipient-identity", el("h2", "", "Demo Patient"));
  const noteCard = el("section", "recipient-section recipient-patient-note",
    el("h3", "", "Important information from the patient"),
    el("p", "patient-reported-text", note),
    el("p", "fineprint", qualification));
  const overview = el("section", "recipient-overview",
    el("h2", "", "Emergency overview"), identity,
    el("aside", "recipient-warning", "Some information may be incomplete."),
    ...(note ? [noteCard] : []),
    el("div", "recipient-overview-grid",
      el("section", "recipient-section", el("h3", "", "Allergies"), "No entries included."),
      el("section", "recipient-section", el("h3", "", "Emergency contact"), "Demo Contact")));
  function section(name, ...body) {
    const node = el("details", "report-section",
      el("summary", "", name), el("div", "report-content", ...body));
    return node;
  }
  const patientSource = el("article", "clinical-item",
    el("strong", "", "Patient-provided information"),
    el("p", "", "Patient-provided emergency contact: Demo Contact. " + prefix + note));
  const source = section("Source details, omissions and limitations", patientSource,
    el("article", "clinical-item", el("strong", "", "Allergies"),
      el("p", "", "Information is incomplete.")));
  source.id = "recipient-source-details";
  const content = el("div", "", overview,
    section("Significant previous encounters", "Encounter details"),
    section("Significant previous procedures", "Procedure details"), source);
  const title = el("div", "viewer-title", el("h1", "", "Emergency report"),
    el("p", "", "Generated 2026-12-19"));
  const report = el("section", "", title, content, el("p", "disclaimer", "Confirm source information."));
  const printed = documentFixture();
  let ready;
  const document = {
    createElement: tag => el(tag, ""),
    getElementById: id => id === "viewer-report" ? report : content,
    addEventListener: (event, fn) => { if (event === "DOMContentLoaded") ready = fn; }
  };
  const window = { open: () => ({ document: printed, close() {}, print() {} }) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../viewer-print.js"), "utf8"), { document, window });
  ready();
  const controls = report.children[1];
  controls.children[mode === "summary" ? 0 : 1].events.click();
  return printed.body;
}

for (const mode of ["summary", "detailed"]) {
  test(mode + " prints the approved note after identity and before clinical sections", () => {
    const note = 'Recent medication change <not markup> & follow-up';
    const body = printFixture(mode, note);
    const main = body.querySelector("main");
    assert.ok(main, "print document was constructed");
    const printedNote = main.querySelector(".recipient-patient-note");
    assert.ok(printedNote);
    assert.equal(printedNote.querySelector(".patient-reported-text").textContent, note);
    assert.ok(printedNote.textContent.includes(qualification));
    const text = main.textContent;
    assert.ok(text.indexOf("Demo Patient") < text.indexOf(note));
    assert.ok(text.indexOf(note) < text.indexOf("Allergies"));
    assert.ok(text.indexOf("Generated 2026-12-19") < text.indexOf(note));
    assert.equal(text.split(note).length - 1, 1, "clarification is not repeated");
    assert.ok(text.includes("Demo Contact"), "contact remains available");
    assert.ok(text.includes("Information is incomplete."), "source limitation is retained");
    assert.equal(Boolean(main.querySelector(".source-appendix")), mode === "detailed");
  });
  test(mode + " omits the card when no clarification is present", () => {
    const main = printFixture(mode, "").querySelector("main");
    assert.ok(main);
    assert.equal(main.querySelector(".recipient-patient-note"), null);
  });
}
