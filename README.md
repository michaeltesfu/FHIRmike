# EmergencyReady

**Your health information. Ready when it matters.**

EmergencyReady is a static SMART on FHIR demonstration that prepares a concise emergency report from authorized synthetic FHIR R4 records. Patients review and approve the report before creating an encrypted SMART Health Link and QR code. A separate read-only viewer presents the shared report without the patient's SMART login.

Emergency care may begin when a patient cannot communicate or relevant records are not immediately accessible. EmergencyReady explores how a patient-approved summary could make documented information easier to access in that situation. Clinical outcomes have not been established. It does not diagnose, recommend treatment, or determine emergency risk.

**Academic demonstration only. Use synthetic data.** The application is not a production clinical system.

## Intended users

- **Patients** review the summary, add limited context, approve sharing and present the QR code.
- **Emergency clinicians and first responders** can read the approved report through the recipient viewer when they have a valid link.

## Environments

- [Original FHIRmike site](https://michaeltesfu.github.io/FHIRmike/)
- [Isolated staging site](https://michaeltesfu.github.io/emergencyready-staging/) — manually created from snapshot `db7af39b40ec94554d1a461517f08c8c26f2ffeb` and subsequently updated with the routing correction. The reported staging deployment succeeded at `9165eba`.

The original deployment and staging are separate. Do not record active share links, QR images, tokens or keys in documentation or issue reports.

## Workflow and clinical selection

1. Connect a synthetic patient through the SMART Health IT R4 sandbox. The application reads the authorized patient identity and associated FHIR resources.
2. Review the emergency overview, including allergies and reactions, conditions recorded as active, medications and emergency contact. Expand additional information for significant visits, procedures, investigations, immunizations and source details.
3. Add an emergency contact or short clarification if needed. Patient-provided information is labeled and remains in the page session.
4. Review the policy-filtered report and explicitly approve it. Changes to included information or sharing choices require approval again.
5. Create the share link and QR code. A recipient can open the read-only report without the patient's SMART session. The patient can disable the link while the originating session remains open.
6. The recipient can print or save the rendered, patient-approved report as a PDF.

FHIR searches report loading, empty, failed, unavailable and partial results independently. An empty or unavailable allergy result does not establish that the patient has no allergies. Prescriptions are distinguished from reported use, and stopped orders are identified. Dates and details are shown when documented.

Vital signs are excluded. Significant encounters are selected using documented emergency, inpatient, hospitalization, acute-event or urgent-care indicators. Routine encounters are not highlighted. Procedures are highlighted using recorded surgical categories or links to selected encounters. Investigations use documented name associations, such as diabetes with HbA1c or glucose and kidney disease with creatinine or eGFR, and are ordered newest first within groups. These rules organize records and may miss important events. They do not infer missing findings or recommend care.

## Privacy, approval and sharing

The preview and shared document use the same policy-filtered content. Patient name, date of birth and available gender are retained. Addresses and identifiers are excluded by default. A source medical record number requires explicit opt-in and a clear identifier type and issuing source. Immunizations can be excluded before approval.

Supported fields are selected by resource type. Unreviewed extensions and source narrative are omitted with notice. Restricted or unknown security labels can exclude a resource with notice. Missing required clinical dependencies or patient identity can block sharing. Modifier extensions and unsupported DiagnosticReport attachments without structured results can also block sharing. Attachments with structured information are omitted with notice; optional unresolved references are removed and disclosed. The document uses local identifiers and checks retained references.

Emergency contacts are included when the recorded relationship identifies an emergency contact or next of kin, or after the patient confirms an ambiguous contact. Patient-entered contacts and clarifications are labeled as patient-provided. Clinical notes included in the report remain visible for review. Patient additions are not written back to the FHIR server and are lost when the page session ends.

The approved FHIR document is encrypted in the browser and shared through the demonstration service. Possession of a valid share link may permit access. Keep it private. Disabling the link prevents subsequent access through that link when revocation succeeds. It cannot erase information already downloaded, saved, printed, photographed or otherwise copied by a recipient, including exported PDFs. The disable control is available during the originating session. A 24-hour expiry is configured, and automatic expiration remains unverified.

## Recipient print and PDF options

The recipient can choose **Emergency Summary** for a concise, rapid review or **Detailed Medical Report** for a more comprehensive view of available clinical history. The detailed option includes an optional expanded source appendix.

The exports use the already rendered, patient-approved recipient report. Compact tables and chronological organization make the information easier to review, with source dates, patient-provided labels and missing or unavailable information identified where applicable.

The recipient heading and PDF headers no longer use the “International Patient Summary” label. This presentation change leaves the underlying FHIR IPS implementation in place. Independent IPS validation of the exported PDFs has not been reported.

## Demonstration walkthrough

For a synthetic walkthrough on the [staging site](https://michaeltesfu.github.io/emergencyready-staging/)

1. Select **Connect health record** and use the sandbox's synthetic authorization flow for Adolfo Marquardt when that patient is offered.
2. Review the identity and overview. Expand additional information and inspect any unavailable-resource notices.
3. Add a fictional emergency contact, review the report and approve it. Change the addition to observe that approval is required again, then review and approve.
4. Create the share link. Show the QR code to a phone and open the recipient report. Keep the link and QR private.
5. Disable the link from the original patient session and check that subsequent access is denied. Previously saved information remains outside the application's control.

Patient availability and sandbox responses can vary. The alternative **Browse demo patients** route previously returned HTTP 404 after authorization. The nested launch page resolved the destination to `launch/index.html` instead of the root application entry point. The correction was manually verified on localhost and staging.

## Stage 4 verification

### Reported manual observations

| Environment | Observation |
| --- | --- |
| Local browser and deployed staging | The alternative patient-selection route previously returned HTTP 404 after authorization. After correction, the route loaded the selected patient's report in both environments. The local Connect health record route also returned to the application. |
| Manual review, environment not recorded | An attachment-only DiagnosticReport blocked approval and sharing under the existing safeguard. Some synthetic patients had unavailable AllergyIntolerance or RelatedPerson resources. |
| Deployed staging | Sandbox authorization, synthetic FHIR retrieval, report preparation and review succeeded for the tested route, with some retrieval limitations. |
| Deployed staging | Patient contact additions worked. Modifying an addition invalidated approval and the report could be approved again. |
| Deployed staging | Link creation reported an encrypted upload and generated a QR code. A phone scanned the code and opened the readable report without SMART or GitHub login. |
| Deployed staging | The corrected alternative route also produced a share link and QR code. A physical scan opened the recipient report on mobile. |
| Deployed staging | Revocation succeeded and subsequent mobile access was denied. |
| Deployed staging | Emergency Summary and Detailed Medical Report PDF exports both succeeded. The corrected recipient report and PDF headings were confirmed. |

These are reported observations for the tested sessions. They do not establish universal sandbox compatibility or automatic expiration.

### Automated and historical results

- After the earlier interface refinements, `node --test tests/clinical.test.cjs` passed 15 tests with 0 failures and 0 skipped.
- The final permitted clinical and IPS run, `node --test tests/clinical.test.cjs tests/ips.test.cjs`, passed 23 tests with 0 failures and 0 skipped. This includes the 15 clinical tests and 8 IPS tests.
- On December 19, 2026, the complete local suite was independently run in macOS Terminal with Node.js v26.15.1 on commit `d59d0a015f42bab3a3d4ec817ebf1761bb98f8c6`. The command `node --test tests/*.test.cjs` passed **61 of 61** tests, with 0 failed, 0 skipped, 0 cancelled and 0 todo.
- These results precede the latest PDF changes. No post-PDF full-suite result was supplied. Manual PDF and browser checks are separate from automated testing and the opt-in live sharing integration check.
- Stage 3 synthetic IPS validation is a separate historical result. It does not establish conformance for every live-generated report.

## IPS document validation

Stage 3 implements an International Patient Summary (IPS) 2.0.1 document using a FHIR R4 document Bundle with a Composition first. The historical synthetic fixture passed the HL7 FHIR Validator with **0 fatal errors and 0 errors**. Live-generated documents require separate validation.

Standards references include [FHIR R4 documents](https://hl7.org/fhir/R4/documents.html) and the [HL7 IPS implementation guide](https://hl7.org/fhir/uv/ips/). The IPS 2.0.1 package is `hl7.fhir.uv.ips#2.0.1`.

To validate a synthetic document JSON with the HL7 FHIR Validator CLI, use Java and a local validator JAR. Replace the example file path with the synthetic document Bundle, not the source FHIR collection.

```sh
java -jar validator_cli.jar synthetic-bundle.json -version 4.0.1 \
  -ig 'hl7.fhir.uv.ips#2.0.1' \
  -profile http://hl7.org/fhir/uv/ips/StructureDefinition/Bundle-uv-ips
```

Review the validator's fatal errors, errors and warnings. Terminology checks may require network access. See the [HL7 validator documentation](https://hl7.org/fhir/R4/validation.html) for options.

## Local development and tests

No build step or backend is required. The application uses static HTML, CSS and JavaScript with `fhirclient` 3.0.1, `jose` 4.15.5 and QRCodeJS 1.0.0.

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000/`. Browser authorization requires the sandbox to accept the exact callback URL. A localhost URL is not accessible from another device merely because it works on the computer. Use the staging site for the reported cross-device review.

With Node.js 18 or newer, run the local tests

```sh
node --test tests/*.test.cjs
```

The repository also contains a separate opt-in live sharing integration check using a synthetic fixture and a temporary link.

Local tests do not establish live browser authorization, deployed QR access, time-based expiration or IPS conformance. The live integration check also does not establish 24-hour expiration. Automated rejection of an expired link does not establish time-based expiration of a hosted share link.

## Repository guide

| Path | Purpose |
| --- | --- |
| `index.html`, `app.js`, `patient.css`, `patient-share-ui.js` | Patient dashboard, review and sharing interface |
| `launch.html`, `launch/launch.html` | SMART standalone launch and demo patient selection |
| `core.js` | FHIR formatting, pagination and clinical selection helpers |
| `sharing.js` | Report projection, references and approval snapshots |
| `viewer.html`, `viewer.js`, `viewer.css` | Read-only recipient viewer |
| `viewer-print.js` | Recipient print and PDF export presentation |
| `styles.css` | Shared styling |
| `fixtures/alex-morgan.json` | Synthetic FHIR collection for tests |
| `tests/` | Clinical, core, IPS and sharing regression tests and opt-in integration check |
| `health.html`, `.nojekyll` | Static hosting support |

The app uses SMART on FHIR with the SMART Health IT R4 sandbox and read-only patient-scoped FHIR requests. The standalone launch returns to the application entry point. Relative asset paths support repository subdirectories. A deployed callback must be accepted by the sandbox for that application URL.

## Outstanding verification

- Observe automatic 24-hour expiration over the full period. Manual revocation was verified separately.
- The alternative patient-selection HTTP 404 was resolved and manually rechecked on localhost and staging. Broader sandbox compatibility remains unverified.
- Investigate resource availability for affected synthetic patients without treating unavailable information as absent.
- The complete local regression suite passed as reported above. The separate live integration check was not part of that run.
- Validate additional synthetic live-generated IPS documents and review warnings.
- Run the full local regression suite after the latest PDF changes.
- Extend browser, accessibility and device coverage beyond the reported sessions.

The public demonstration sharing service and static hosting are unsuitable for real patient information. Session-only additions are not backed up.
