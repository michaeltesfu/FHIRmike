const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../core.js");

function checkResponse(bundle) {
    return core.collectSearchPages(
        async () => bundle,
        "AllergyIntolerance?patient=demo",
        "demo",
        "https://example.test/fhir",
        "AllergyIntolerance"
    );
}

test("Empty FHIR search without entry array succeeds", async () => {
    const result = await checkResponse({
        resourceType: "Bundle",
        type: "searchset",
        total: 0
    });

    assert.equal(result.state, "ok");
    assert.equal(result.count, 0);
    assert.deepEqual(result.records, []);
});

test("Missing entries with positive total are rejected", async () => {
    await assert.rejects(checkResponse({
        resourceType: "Bundle",
        type: "searchset",
        total: 5
    }));
});

test("Malformed entry arrays remain rejected", async () => {
    await assert.rejects(checkResponse({
        resourceType: "Bundle",
        type: "searchset",
        total: 0,
        entry: null
    }));
});