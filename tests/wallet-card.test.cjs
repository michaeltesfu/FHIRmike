const test = require("node:test");
const assert = require("node:assert/strict");
const wallet = require("../wallet-card.js");

function context() {
  return {
    rectangles: [], text: [], positions: [], font: "30px sans-serif",
    fillRect(x, y, w, h) { this.rectangles.push({ color: this.fillStyle, x, y, w, h }); },
    fillText(value, x, y, maxWidth) {
      this.text.push(value);
      this.positions.push({ value, x, y, maxWidth });
    },
    measureText(value) {
      const size = Number((this.font.match(/(\d+)px/) || [0, 30])[1]);
      return { width: Array.from(value).length * size * 0.55 };
    }
  };
}
function matrix(count = 21) {
  return { getModuleCount: () => count, isDark: (r, c) => r === c || (r === 2 && c === 5) };
}

test("QR drawing has a white four-module quiet zone and square integer modules", () => {
  const ctx = context();
  const width = wallet.drawMatrix(ctx, matrix(), 0, 0, 290);
  assert.equal(width, 290);
  assert.deepEqual(ctx.rectangles[0], { color: "#ffffff", x: 0, y: 0, w: 290, h: 290 });
  assert.deepEqual(ctx.rectangles[1], { color: "#000000", x: 40, y: 40, w: 10, h: 10 });
  for (const r of ctx.rectangles.slice(1)) {
    assert.equal(r.w, r.h);
    assert.ok(r.x >= 40 && r.y >= 40 && r.x + r.w <= 250 && r.y + r.h <= 250);
  }
});

test("wallet image uses the same matrix and configured date at card dimensions", () => {
  const qr = matrix(177);
  const screen = context();
  wallet.drawMatrix(screen, qr, 0, 0, 1850);
  const cardContext = context();
  const canvas = { getContext: () => cardContext };
  const expires = new Date("2027-03-19T12:30:00Z");
  assert.equal(wallet.drawCard(canvas, qr, expires), canvas);
  assert.equal(canvas.width, 1712);
  assert.equal(canvas.height, 1080);
  assert.equal(canvas.width * 54, canvas.height * 85.6);
  assert.ok(cardContext.text.includes(wallet.expiryLabel(expires)));
  assert.ok(cardContext.text.includes("Emergency health card"));
  assert.ok(cardContext.text.includes("Demonstration only"));
  const screenModules = screen.rectangles.slice(1);
  const cardModules = cardContext.rectangles.filter(r => r.color === "#000000");
  assert.equal(cardModules.length, screenModules.length);
  const firstScreen = screenModules[0], firstCard = cardModules[0];
  for (let i = 0; i < screenModules.length; i++) {
    const a = screenModules[i], b = cardModules[i];
    assert.equal((a.x - firstScreen.x) / a.w, (b.x - firstCard.x) / b.w);
    assert.equal((a.y - firstScreen.y) / a.h, (b.y - firstCard.y) / b.h);
  }
});

test("undersized QR drawing areas are rejected", () => {
  assert.throws(() => wallet.drawMatrix(context(), matrix(177), 0, 0, 100));
});

test("wallet controls clear when the displayed QR is removed or already expired", () => {
  const savedDocument = global.document;
  const savedObserver = global.MutationObserver;
  const controls = { hidden: true };
  const qr = {
    children: [],
    replaceChildren(...nodes) { this.children = nodes; },
    contains(node) { return this.children.includes(node); }
  };
  let mutation;
  global.MutationObserver = class {
    constructor(callback) { mutation = callback; }
    observe() {}
  };
  global.document = {
    getElementById: id => id === "wallet-controls" ? controls : null,
    createElement: () => ({
      setAttribute() {}, getContext: () => context()
    })
  };
  try {
    wallet.show(qr, matrix(), new Date(Date.now() + 60000));
    assert.equal(controls.hidden, false);
    assert.equal(qr.children.length, 1);
    qr.replaceChildren();
    mutation();
    assert.equal(controls.hidden, true);
    wallet.show(qr, matrix(), new Date(Date.now() - 1000));
    assert.equal(controls.hidden, true);
  } finally {
    wallet.clear();
    if (savedDocument === undefined) delete global.document;
    else global.document = savedDocument;
    if (savedObserver === undefined) delete global.MutationObserver;
    else global.MutationObserver = savedObserver;
  }
});

test("wallet identifiers come from the supplied patient and use an unambiguous date", () => {
  const patient = {
    name: [{ use: "old", text: "Old Name" }, { use: "official", given: ["Alex", "Riley"], family: "Morgan" }],
    birthDate: "1985-03-15"
  };
  const identity = wallet.patientIdentity(patient);
  assert.deepEqual(identity, { fullName: "Alex Riley Morgan", birthDate: "15 March 1985" });
  const ctx = context();
  wallet.drawCard({ getContext: () => ctx }, matrix(), new Date("2027-03-19T12:30:00Z"), identity);
  assert.ok(ctx.text.includes(identity.fullName));
  assert.ok(ctx.text.includes(identity.birthDate));
});

test("missing, partial and invalid identifiers are not invented", () => {
  assert.deepEqual(wallet.patientIdentity(null), { fullName: "Not available", birthDate: "Not available" });
  assert.deepEqual(wallet.patientIdentity({ name: [{}], birthDate: "1985" }), {
    fullName: "Not available", birthDate: "Not available"
  });
  assert.equal(wallet.patientIdentity({ birthDate: "1985-02-29" }).birthDate, "Not available");
  assert.equal(wallet.patientIdentity({ birthDate: "1984-02-29" }).birthDate, "29 February 1984");
});

test("long names stay within the left column above the date of birth", () => {
  const fullName = "Alexandria Morgan " + "Longfamilyname ".repeat(15).trim();
  const identity = wallet.patientIdentity({ name: [{ text: fullName }], birthDate: "1985-03-15" });
  const ctx = context();
  wallet.drawCard({ getContext: () => ctx }, matrix(177), new Date("2027-03-19T12:30:00Z"), identity);
  const nameLines = ctx.positions.filter(p => p.y >= 548 && p.y < 670);
  assert.ok(nameLines.length > 1 && nameLines.length <= 3);
  assert.ok(nameLines.every(p => p.x === 56 && p.maxWidth === 780 && p.x + p.maxWidth < 872));
  assert.ok(nameLines.every(p => p.y < ctx.positions.find(p => p.value === "Date of birth").y));
  assert.equal(nameLines.map(p => p.value).join("").replace(/\s/g, ""), fullName.replace(/\s/g, ""));
});
