# EmergencyReady

**Your health information. Ready when it matters.**

EmergencyReady is a static, patient-facing SMART on FHIR demonstration. It reads a patient's authorized FHIR R4 information, assembles a concise emergency report, lets the patient review and approve it, and can share an encrypted FHIR document through a SMART Health Link and QR code. A separate read-only page opens the report for a recipient without the patient's SMART session.

This project is an information-sharing aid. It does not diagnose, recommend treatment, or determine emergency risk. Use only synthetic sandbox data.

## Intended users

- **Patient:** connects to a SMART sandbox, reviews a prepared emergency report, adds minimal patient-provided context, approves it, and creates a share link.
- **Healthcare professional:** opens the patient's QR link and reads the intentionally shared document without signing into the patient's SMART session.

## Features

- SMART standalone patient launch and optional sandbox patient picker.
- Patient-scoped FHIR R4 reads, with independent loading, empty, unavailable, failed, and partial states.
- Pagination through same-server FHIR `next` links; records whose explicit patient reference identifies another patient are discarded.
- Emergency overview for identity, allergies, conditions, medication records, and an available contact.
- Expandable history, procedures, investigations, immunizations, and patient-provided notes.
- Prescriptions are labeled as prescribed, not proof of current use; stopped orders are called out.
- Patient review and explicit approval before encryption and link creation.
- Browser-side JWE encryption, 24-hour SMART Health Link, QR code, a session-only disable control, and a separate read-only viewer.
- Synthetic Alex Morgan fixture and dependency-free Node tests.

## Technology and files

No build step, application framework, or backend is used. The Pages site uses vanilla JavaScript and CSS, `fhirclient` 3.0.1, `jose` 4.15.5 (loaded on demand), and QRCodeJS 1.0.0.

| Path | Purpose |
| --- | --- |
| `index.html` | Patient dashboard, report preview, approval, and link creation |
| `launch.html` | SMART standalone launch |
| `launch/launch.html` | Optional SMART sandbox patient selector |
| `core.js` | Defensive FHIR formatting and pagination helpers; public document calls route through the approved sharing module |
| `sharing.js` | Field-level FHIR projections, security and attachment checks, ID/reference mapping, preview data, and approval snapshots |
| `app.js` | Patient FHIR reads, exact policy-projected preview, approval, encryption, and QR generation |
| `viewer.html`, `viewer.js` | Independent read-only SMART Health Link recipient experience |
| `styles.css` | Responsive interface styles |
| `fixtures/alex-morgan.json` | Fictional FHIR R4 collection for local review and tests; never loaded as live data |
| `tests/core.test.cjs`, `tests/sharing.test.cjs` | Built-in Node tests for existing behavior and the Stage 1 sharing policy |
| `tests/shl.integration.cjs` | Opt-in integration check against the public SHL demo API; uploads only the synthetic fixture and removes the test link |
| `prompts/observations-and-ui.md` | Archived prior assignment prompt; it describes an earlier narrower app |
| `health.html` | Static hosting smoke check |
| `.nojekyll` | Serves repository files without Jekyll processing |

## Run locally

Serve the repository over HTTP(S); browser OAuth and `crypto.subtle` do not work from `file://` URLs. For example, with Python installed:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000/`. A local SMART authorization callback will only work if the sandbox accepts that exact redirect URI. For a reproducible sandbox demonstration, deploy to GitHub Pages and register the Pages URL.

Run the local tests with Node.js 18 or newer:

```sh
node --test tests/*.test.cjs
```

The live sharing API integration test uses only synthetic data and creates/deletes a temporary link:

```sh
node tests/shl.integration.cjs
```

## GitHub Pages deployment

1. In **Settings → Pages**, choose **Deploy from a branch**, select `main`, and choose `/(root)`.
2. Wait for the Pages deployment to finish. Check `https://michaeltesfu.github.io/FHIRmike/health.html` and then the app at `https://michaeltesfu.github.io/FHIRmike/`.
3. Register the deployed `launch.html` / `index.html` redirect target with the SMART server or sandbox registration used for the demonstration. The callback URI is the full deployed URL ending in `/FHIRmike/index.html` for this project site.
4. Start sign-in from the deployed `/FHIRmike/launch.html` page. For choosing one of the broader synthetic patient set, use `/FHIRmike/launch/launch.html` and allow the patient-browser popup.

All application assets use relative paths so the site can live below `/FHIRmike/` rather than the domain root.

## SMART launch and authorization

The configured default issuer is the SMART Health IT R4 sandbox. `launch.html` constructs a sandbox simulation issuer using launch type `3` (patient standalone) and the sandbox's simulation configuration. The patient-picker page can set a selected patient in that simulation. A SMART Launcher-provided `iss` query parameter can override the default issuer.

| Setting | Current value |
| --- | --- |
| Issuer (`iss`) | `https://launch.smarthealthit.org/v/r4/sim/<encoded-simulation>/fhir` |
| Client ID | `my_web_app` (public sandbox demonstration client) |
| Client secret | None; no client secret is embedded in this browser app |
| Redirect URI | Relative `index.html`, resolved by `fhirclient` to the deployed full callback URL |
| Launch scopes | `launch/patient openid fhirUser` plus patient read scopes listed below |
| Launch initiation | `FHIR.oauth2.authorize()` in `launch.html` or the patient picker |
| Callback completion | `FHIR.oauth2.ready()` in `app.js` |
| Token flow | Authorization code grant. `fhirclient` reads SMART server metadata and adds an S256 PKCE challenge when the server advertises support; actual sandbox negotiation has not been verified in this environment. |

The requested resource scopes are:

```text
patient/Patient.read
patient/AllergyIntolerance.read
patient/Condition.read
patient/MedicationRequest.read
patient/MedicationStatement.read
patient/Encounter.read
patient/Procedure.read
patient/Observation.read
patient/DiagnosticReport.read
patient/Immunization.read
patient/RelatedPerson.read
```

The FHIR client persists OAuth state and its token response in browser `sessionStorage` for the authorization session. The application does not copy tokens into the report, query parameters, app-created storage, console output, or the SMART Health Link. The app signs out by clearing the current tab's session storage. This is a teaching sandbox client ID, not a production registration.

## FHIR requests and report rules

The app reads `client.patient.id` from authenticated SMART context and calls `client.patient.read()` for identity. It searches the following R4 resources with `patient=<authorized-id>&_count=100`, following server-provided `next` links:

`AllergyIntolerance`, `Condition`, `MedicationRequest`, `MedicationStatement`, `Encounter`, `Procedure`, `Observation`, `DiagnosticReport`, `Immunization`, and `RelatedPerson`.

These are read-only requests; the app never creates or updates resources on the FHIR server. Each category reports its own outcome. An empty search is not treated as a negative clinical finding. A failed or partial allergy read is clearly described as unavailable or incomplete, never “no known allergies.”

Encounter selection is deliberately transparent: only explicit encounter type or class text/codes matching emergency, inpatient/hospitalization, acute event, or urgent care are highlighted. Routine consultations remain out of the main report. Other retrieved encounters stay accessible in an expandable section; this rule can miss clinically meaningful events and does not assert a complete clinical history.

Medication requests and statements are separated into active, discontinued/completed, uncertain-status prescriptions, and patient-reported records. A prescription is never represented as confirmation of use. Dose directions, route, frequency, and documented dates are shown when present; missing details and uncertain reporting are identified.

Observations are requested with the FHIR `category:not` filter for vital signs and are also checked client-side; no vital-sign section is generated. Observation and DiagnosticReport results are grouped using a small transparent, configurable name-matching list (diabetes with HbA1c/glucose; kidney disease with creatinine/eGFR). These are organizational associations only, not clinical recommendations. Other results remain in an expandable section. Available dates, values, units, reference ranges, and interpretations are shown. A 90-day display window distinguishes “recent” from “historical”; the app never labels a result current. Procedures are highlighted when categorized as surgical/operative or linked to a highlighted emergency/inpatient encounter; other procedures remain expandable. Date, reason, outcome, complications, and follow-up are shown only when documented. The report does not invent missing clinical details.

Patient additions (emergency contact or a short clarification) are session-only, visibly marked patient-provided, and never written to a FHIR resource. They are lost when the page session ends. No clinical content is persisted by EmergencyReady.

## Document and SMART Health Link workflow

After explicit patient approval, the app clones the included FHIR resources, assigns document-local UUIDs, rewrites references that point to bundled resources, and creates a FHIR R4 `Bundle` of type `document` with a `Composition` first. It includes patient identity, problems, allergies, medication records, results, procedures, encounters, and immunizations when selected. Patient-provided additions are identified in a separate narrative section. The patient can exclude immunizations before approving.

The current document is **not claimed to be IPS profile-conformant**. It has not been run through the HL7 IPS validator; terminology/profile constraints and an external validator remain to be checked. It is a document Bundle using IPS-related LOINC section codes, and the report UI explicitly retains its source limitations.

### Stage 1 sharing policy

The shareable Bundle is built from separate resource projections; source FHIR objects are not modified. The same Bundle supplies the patient's readable preview and is serialized for encryption. Patient name and date of birth are retained, with gender when available. Identifiers and addresses are excluded by default. A source MRN can be added only through the patient's explicit opt-in, and only when its type and issuing source are clear.

Each supported resource type has an allowlist in `sharing.js`. Unreviewed extensions and source narrative are excluded with a visible notice. A restricted or unknown security label excludes that resource with a visible omission notice; sharing is blocked if its removal leaves a required clinical dependency unresolved or patient identity unavailable. Modifier extensions and unsupported DiagnosticReport attachments without a structured result also block sharing. Unsupported attachments with structured information are omitted with a notice. Optional unresolved references are removed and disclosed. Every retained internal reference and Composition section reference is validated before sharing. IDs are replaced with document-local UUIDs; contained IDs and local `#` references remain paired.

Emergency contacts are included only when a recognized relationship code/display identifies emergency contact or next of kin, or after the patient confirms an ambiguous source-record contact. Patient-entered contacts and clarification text are labeled patient-provided. Clinical notes are included in full only in a visible preview section. Changes to any included information or sharing choice change the approval snapshot, requiring approval again.

The app creates a random 256-bit AES key, encrypts the FHIR document using JOSE compact JWE with `alg=dir` and `enc=A256GCM`, and uploads it to the existing public `https://api.vaxx.link` demonstration service. The share is configured to expire in 24 hours. The service's management token is held in JavaScript memory only and used by the **Disable this share link** action; it is never persisted or included in the QR link. The custom read-only viewer reads the key from the URL fragment and sends a SMART Health Link manifest request. The full create → upload → manifest → file retrieval → JWE decryption → revoke sequence was tested against the live service using only the Alex Morgan synthetic fixture. The complete QR link is sensitive to anyone who possesses it.

This public demo service is not a production hosting recommendation. The integration test confirmed immediate deactivation and accepted an expiration setting; it did not wait 24 hours to observe expiry. Retention, access logging, size limits, service availability, and the browser's CORS behavior from the deployed Pages origin remain unverified. If the patient closes or reloads the page, the management token is lost, so the link then relies on the configured expiry. Do not use real patient information.

## Synthetic fixture and testing

`fixtures/alex-morgan.json` is a fictional FHIR collection containing example identity, allergy, conditions, medication records, encounter history, a procedure, observations, a diagnostic report, and an immunization. Its example values are illustrative and must not be treated as health guidance. It is intentionally not imported by the live SMART app.

The automated tests cover fixture structure, defensive patient-name handling, date/quantity display, patient-reference parsing, pagination, patient filtering, partial failure, cross-origin pagination rejection, encounter and procedure selection, medication provenance and detail handling, investigation associations and result presentation, vital-sign exclusion, missing/empty data, document Bundle references and excluded content, and invalid/expired SMART Health Links. The opt-in `node tests/shl.integration.cjs` test creates a temporary link, uploads the synthetic fixture, fetches and decrypts it, then disables it. These tests do not exercise the UI in a browser, the live sandbox OAuth flow, IPS conformance, real QR scanning, or deployed Pages hosting.

### Manual demonstration sequence

1. Open the GitHub Pages site and start the SMART sandbox launch.
2. Authenticate using the sandbox's synthetic patient. If using the picker, select a patient and submit in its popup.
3. Show the authorized patient context and per-resource retrieval states. Explain that an unavailable request is not shown as an empty or negative finding.
4. Review allergy status, medication provenance, important conditions, encounters, procedures, and dated investigations.
5. Add an optional emergency contact or short patient clarification and point out its patient-provided label.
6. Read through the exact report and approve it.
7. Create the encrypted link and show the QR. Explain that full link possession grants access, it is configured to expire in 24 hours, and the disable action is available while the patient page session remains open.
8. Scan the code on a second device or open the link in a private browser window to check the read-only recipient experience. This step requires the live hosting API to return the expected SMART Health Link manifest and encrypted file.

## Troubleshooting

- **SMART sign-in returns an error:** verify the deployed callback URL registered with the SMART sandbox, the issuer, and the requested resource scopes. Reconnect after scope changes so the authorization grant includes them.
- **A section says unavailable or could not be retrieved:** the sandbox may not support the resource or the grant may not include its read scope. Other categories remain available; do not interpret this state as no history.
- **Patient picker popup does not open:** allow popups for the site. Its messages are accepted only from the configured patient-browser origin and the window opened by this page.
- **Share link or viewer fails:** check browser connectivity and the demo server's current availability and CORS behavior from the deployed site. The API routes and JWE exchange were tested from Node; browser CORS and the visual QR flow still need a deployed browser test.
- **QR does not appear:** copy the generated share URL if one is present; QRCodeJS must be reachable from its CDN.

## Known limitations and remaining validation

- Live SMART authorization, sandbox FHIR responses/pagination, and GitHub Pages deployment require a browser and have not been completed in this local implementation pass.
- IPS conformance validation has not been run.
- The vaxx.link create/upload/manifest/file/revoke routes and compact-JWE compatibility passed a synthetic integration test. Browser CORS from GitHub Pages, real QR scanning, and 24-hour time-based expiry remain unverified.
- Browser UI/accessibility review, mobile viewport checks, and real QR scan are outstanding.
- Static Pages has no secure database, synchronized profile, or link management. Session-only patient additions are not backed up. SMART client state is held by the FHIR client in session storage.
- Use synthetic information only. A deployed public hosting service is not a production clinical sharing environment.
