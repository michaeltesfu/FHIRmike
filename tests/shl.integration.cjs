// Opt-in integration check against the public SMART Health Link demo service.
// It uploads only the fictional Alex Morgan fixture, then deactivates its link.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const Core = require('../core.js');
const Sharing = require('../sharing.js');

const base = 'https://api.vaxx.link/api/shl';
const b64url = value => Buffer.from(value).toString('base64url');

async function run() {
  const fixture = JSON.parse(fs.readFileSync(require.resolve('../fixtures/alex-morgan.json'), 'utf8'));
  const sourceSnapshot = JSON.stringify(fixture);
  const patient = fixture.entry.map(entry => entry.resource).find(resource => resource.resourceType === 'Patient');
  const resources = {};
  Object.keys(Sharing.TYPE_KEYS).forEach(type => {
    const key = Sharing.TYPE_KEYS[type];
    resources[key] = {state: 'ok', records: fixture.entry.map(entry => entry.resource).filter(resource => resource.resourceType === type)};
  });
  const bundle = Sharing.createDocumentBundle({patient, generatedAt: new Date().toISOString()}, resources, {}, {includeImmunizations: true}, () => crypto.randomUUID());
  assert.deepEqual(Sharing.validateDocumentBundle(bundle), []);
  assert.equal(JSON.stringify(fixture), sourceSnapshot, 'the source fixture remains unchanged');
  assert.equal(bundle.entry.find(entry => entry.resource.resourceType === 'Patient').resource.identifier, undefined, 'source identifiers are excluded by default');
  const exp = Math.floor(Date.now() / 1000) + 900;
  const createdResponse = await fetch(base, { method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({exp}) });
  assert.equal(createdResponse.status, 200, 'SHL create API');
  const created = await createdResponse.json();
  assert.ok(created.id && created.managementToken, 'create response includes management credentials');
  let revoked = false;
  try {
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const protectedHeader = b64url(JSON.stringify({alg: 'dir', enc: 'A256GCM', cty: 'application/fhir+json'}));
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(protectedHeader));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(bundle)), cipher.final()]);
    const jwe = [protectedHeader, '', b64url(iv), b64url(ciphertext), b64url(cipher.getAuthTag())].join('.');
    const upload = await fetch(`${base}/${encodeURIComponent(created.id)}/file`, {method: 'POST', headers: {'content-type': 'application/fhir+json', authorization: `Bearer ${created.managementToken}`}, body: jwe});
    assert.equal(upload.status, 200, 'encrypted file upload');

    const manifestResponse = await fetch(`${base}/${encodeURIComponent(created.id)}`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({recipient: 'Emergency department test receiver', embeddedLengthMax: 0})});
    assert.equal(manifestResponse.status, 200, 'manifest request');
    const manifest = await manifestResponse.json();
    assert.ok(Array.isArray(manifest.files) && manifest.files.length, 'manifest contains a file');
    const file = manifest.files.find(item => item.contentType === 'application/fhir+json') || manifest.files[0];
    const returnedJwe = file.embedded || await fetch(file.location).then(async response => { assert.equal(response.status, 200, 'encrypted file retrieval'); return response.text(); });
    const parts = returnedJwe.split('.');
    assert.equal(parts.length, 5, 'SHL file is compact JWE');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[2], 'base64url'));
    decipher.setAAD(Buffer.from(parts[0]));
    decipher.setAuthTag(Buffer.from(parts[4], 'base64url'));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
    assert.deepEqual(JSON.parse(plaintext), bundle, 'decrypted document equals the approved projected Bundle');
    console.log('PASS policy projection, 15-minute expiry configuration, upload, manifest, encrypted retrieval, JWE decryption');
  } finally {
    const deleted = await fetch(`${base}/${encodeURIComponent(created.id)}`, {method: 'DELETE', headers: {authorization: `Bearer ${created.managementToken}`}});
    assert.equal(deleted.status, 200, 'share link revocation');
    revoked = true;
    assert.equal(await deleted.text(), 'true');
  }
  if (!revoked) throw new Error('Temporary integration link cleanup was not confirmed.');
  console.log('PASS link deactivation using the in-memory management token');
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
