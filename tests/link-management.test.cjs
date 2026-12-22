const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { createStore, expiryForDays } = require("../link-management.js");

function memoryStorage() {
  const values = new Map();

  return {
    get length() {
      return values.size;
    },
    key(index) {
      return [...values.keys()][index] ?? null;
    },
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    }
  };
}

const passphrase = "synthetic-test-passphrase-123";
const appBase = "http://localhost:8000/";
const server = "https://example.test/fhir";

const record = {
  id: "synthetic-link-one",
  managementToken: "fake-management-token",
  createdAt: 1790000000,
  exp: 1800000000
};

function fixture() {
  const storage = memoryStorage();
  const store = createStore(storage, webcrypto, appBase);

  return { storage, store };
}

test("encrypted records survive store recreation", async () => {
  const { storage, store } = fixture();
  const scope = await store.scopeFor(server, "patient-one");

  const storageKey = await store.save(
    scope, record, passphrase
  );

  const stored = storage.getItem(storageKey);

  assert.ok(!stored.includes(record.managementToken));
  assert.ok(!stored.includes(record.id));
  assert.ok(!stored.includes(passphrase));

  const reopened = createStore(storage, webcrypto, appBase);
  const result = await reopened.list(scope, passphrase);

  assert.equal(result.records.length, 1);
  assert.equal(result.locked, 0);

  assert.deepEqual(result.records[0], {
    ...record,
    storageKey
  });
});

test("incorrect passphrase cannot unlock a record", async () => {
  const { store } = fixture();
  const scope = await store.scopeFor(server, "patient-one");

  await store.save(scope, record, passphrase);

  const result = await store.list(
    scope, "incorrect-test-passphrase"
  );

  assert.equal(result.records.length, 0);
  assert.equal(result.locked, 1);

  const recovered = await store.list(scope, passphrase);
  assert.equal(recovered.records.length, 1);
});

test("patient and source contexts remain separate", async () => {
  const { storage, store } = fixture();

  const first = await store.scopeFor(server, "patient-one");
  const second = await store.scopeFor(server, "patient-two");
  const otherSource = await store.scopeFor(
    "https://other.example.test/fhir",
    "patient-one"
  );

  await store.save(first, record, passphrase);

  assert.notEqual(first, second);
  assert.notEqual(first, otherSource);

  assert.equal(
    (await store.list(second, passphrase)).records.length,
    0
  );

  assert.equal(
    (await store.list(otherSource, passphrase)).records.length,
    0
  );

  const otherApp = createStore(
    storage, webcrypto, "https://other.example.test/"
  );

  const otherAppScope = await otherApp.scopeFor(
    server, "patient-one"
  );

  assert.notEqual(first, otherAppScope);
});

test("multiple cards are preserved independently", async () => {
  const { store } = fixture();
  const scope = await store.scopeFor(server, "patient-one");

  const firstKey = await store.save(
    scope, record, passphrase
  );

  await store.save(
    scope,
    {
      ...record,
      id: "synthetic-link-two",
      managementToken: "another-fake-token"
    },
    passphrase
  );

  assert.equal(
    (await store.list(scope, passphrase)).records.length,
    2
  );

  store.remove(scope, firstKey);

  const remaining = await store.list(scope, passphrase);

  assert.equal(remaining.records.length, 1);
  assert.equal(
    remaining.records[0].id,
    "synthetic-link-two"
  );
});

test("tampered encrypted records remain locked", async () => {
  const { storage, store } = fixture();
  const scope = await store.scopeFor(server, "patient-one");

  const key = await store.save(scope, record, passphrase);
  const envelope = JSON.parse(storage.getItem(key));
  const bytes = Buffer.from(envelope.ciphertext, "base64");

  bytes[0] ^= 1;
  envelope.ciphertext = bytes.toString("base64");

  storage.setItem(key, JSON.stringify(envelope));

  const result = await store.list(scope, passphrase);

  assert.equal(result.records.length, 0);
  assert.equal(result.locked, 1);
});

test("storage failures do not falsely report success", async () => {
  const { storage, store } = fixture();
  const scope = await store.scopeFor(server, "patient-one");

  storage.setItem = function () {
    throw new Error("Simulated storage failure");
  };

  await assert.rejects(
    () => store.save(scope, record, passphrase),
    /Simulated storage failure/
  );

  assert.equal(storage.length, 0);
});

test("short passphrases are rejected", async () => {
  const { store } = fixture();
  const scope = await store.scopeFor(server, "patient-one");

  await assert.rejects(
    () => store.save(scope, record, "short"),
    /at least 12 characters/
  );
});
test("all supported access durations calculate the correct expiry", () => {
    const now = 1790000000;

    for (const days of ["1", "30", "60", "90"]) {
      assert.equal(
        expiryForDays(days, now),
        now + Number(days) * 86400
      );
    }
  });

  test("unsupported access durations and invalid times are rejected", () => {
    for (const days of ["0", "-1", "365", "abc", ""]) {
      assert.throws(
        () => expiryForDays(days, 1790000000),
        /Invalid access duration/
      );
    }

    assert.throws(
      () => expiryForDays("30", 0),
      /Invalid creation time/
    );
  });