# EmergencyReady

**Be ready, even when you cannot speak for yourself.**

[Open EmergencyReady](https://michaeltesfu.github.io/emergencyready-staging/) · [Source code (implementation branch)](https://github.com/michaeltesfu/FHIRmike/tree/codex/emergencyready-implementation) · [Deployed site repository](https://github.com/michaeltesfu/emergencyready-staging)

EmergencyReady is a patient-facing SMART on FHIR application that helps people prepare essential health information for an emergency, in advance. Patients connect to a health record, review an emergency summary and approve its contents. They can then create an encrypted SMART Health Link, carry it on a printable QR wallet card, and allow a healthcare professional to read the approved information without needing the patient's SMART login.

> **Academic demonstration only.** Built for HL7 Break the Code, Fall 2026. Use synthetic patient data only. Do not use real clinical information, real passwords or real patient identifiers. This prototype is not a clinical decision-support system, a production emergency service or a substitute for direct clinical assessment.

## Quick start — reviewer walkthrough

No installation or separate launcher configuration is required for the hosted demonstration.

1. Open [EmergencyReady](https://michaeltesfu.github.io/emergencyready-staging/) in a modern browser. Use a normal browser window if you intend to test saved link management.
2. Click **Connect your health record**. Select a synthetic patient, for example **Alberto Atencio**, in the SMART Health IT sandbox. Use only the sandbox's demonstration login information, then approve the requested access.
3. On returning to EmergencyReady, confirm that the correct patient's emergency report loads. Review the emergency overview and the expanded clinical sections. An empty or unavailable section is not proof that the patient has no relevant history.
4. Optionally add a fictional emergency contact or a brief patient-provided clarification. Review sharing choices (immunizations and an eligible medical record number), then explicitly approve the report.
5. Create and confirm a separate management passphrase of at least 12 characters. Keep it private and retain it if you wish to manage this card later. Select an access duration, initially **24 hours**, and click **Create share link**.
6. Open the recipient link in a separate browser or scan the QR code with a phone. Confirm that the read-only report opens without the patient's SMART login. Explore **Emergency Summary** and **Detailed Report** PDF options.
7. Use the wallet-card controls to print a card or download its image. The card contains the patient's name, date of birth, QR code and configured expiry. Keep it private.
8. To test management, sign out and reconnect as the same synthetic patient in the same normal browser. Expand **Manage previous emergency cards**, enter the original management passphrase and select **View saved cards**. Choose **Disable this share link** and confirm. Reopen the original link in a fresh recipient browser window to verify that it is no longer accessible.

The expected outcome is a patient-approved emergency report that remains accessible independently of the patient's current browser session until the link becomes unavailable or is successfully revoked. The configured expiration time does not guarantee continuous hosting availability.

---

## Requirement 1 — Working app and clear purpose

EmergencyReady addresses a practical gap in emergency care: patients may be unconscious, frightened, critically unwell, unable to recall their medical history, or receiving care away from their usual providers. Essential information may also be distributed across health systems. The application explores how patients can prepare and carry a concise, approved clinical summary before an emergency occurs.

**Intended users**

- Patients who want to prepare portable information for an unexpected emergency.
- Emergency clinicians and first responders who receive a valid patient-approved link.
- In a secondary use case, patients and healthcare professionals sharing relevant information during routine visits.

**Meaningful additions beyond the starter SMART application**

| Feature | Purpose |
| --- | --- |
| Streamlined patient selection | One connection button and ten screened synthetic patient records |
| Emergency-oriented clinical overview | Highlights allergies, recorded active conditions, medication information and emergency contacts; expands additional clinical history and investigations |
| Patient review and approval | Patients review the exact policy-filtered content before sharing and can make limited additions or sharing choices |
| Prominent patient-reported information | Important patient clarifications are visible near the top of both the approved report and its PDF presentations, with attribution |
| Portable emergency access | An encrypted SMART Health Link, QR code, printable wallet card and downloadable wallet image |
| Two recipient PDF formats | A concise Emergency Summary and a more detailed report |
| Configurable access duration | Requests a configured expiry of 24 hours, 30 days, 60 days or 90 days |
| Persistent link management | Allows new saved cards to be revoked after ordinary sign-out and later sign-in, using a management passphrase in the same browser/context |

The application is hosted as static HTML, CSS and JavaScript. It prepares a patient-approved snapshot; it does not continuously synchronize an issued card with the source record.

## Requirement 2 — FHIR data retrieval and use

EmergencyReady retrieves data from the **SMART Health IT FHIR R4 sandbox**. Following authorization, the SMART JavaScript SDK supplies the selected patient context. The application reads the Patient resource and uses patient-scoped, read-only searches for associated resources.

| FHIR resource | Role in EmergencyReady |
| --- | --- |
| `Patient` | Name, DOB and available gender; eligible source MRN only with explicit opt-in |
| `AllergyIntolerance` | Documented allergies, intolerances and reported reactions |
| `Condition` | Recorded diagnoses, clinical status and relevant historical conditions |
| `MedicationRequest` | Prescribed medications and documented prescription status |
| `MedicationStatement` | Separately attributed reported medication use |
| `Encounter` | Significant visits, emergency/inpatient care and hospitalization history |
| `Procedure` | Documented procedures and interventions that meet the selection rules |
| `Observation` | Selected investigations and clinical results; vital-sign observations excluded |
| `DiagnosticReport` | Related diagnostic findings and results; unsupported information is disclosed or blocks sharing when necessary |
| `Immunization` | Documented immunizations, which the patient can exclude before approval |
| `RelatedPerson` | Eligible emergency contacts or patient-confirmed ambiguous relationships |

The patient identity is obtained with `client.patient.read()`. For most associated resources the application constructs a patient-specific search:

```javascript
var path = type + "?patient=" + encodeURIComponent(patientId) + "&_count=100";
return C.collectSearchPages(
  function (url) { return client.request(url); },
  path, patientId, serverUrl, type
).catch(failed);
```

Representative FHIR requests (the patient ID below is a placeholder):

```text
GET {FHIR base}/Patient/{patient-id}
GET {FHIR base}/AllergyIntolerance?patient={patient-id}&_count=100
GET {FHIR base}/Condition?patient={patient-id}&_count=100
GET {FHIR base}/MedicationRequest?patient={patient-id}&_count=100
GET {FHIR base}/Encounter?patient={patient-id}&_count=100
```

Observations use a dedicated retrieval function that attempts to exclude vital signs at the server when supported, with a fallback and client-side exclusion. Search handling follows pagination, rejects resources associated with a different patient and distinguishes partial results from complete retrieval failures. Cross-origin pagination requests are rejected before authorized retrieval.

The resources are transformed into an emergency-oriented report. The source FHIR records are not changed. The application does not write patient additions back to the source system.

## Requirement 3 — SMART workflow and settings

**Launch mode:** Standalone patient launch. The patient initiates access from the EmergencyReady homepage, rather than launching from a clinician's EHR. The sandbox configuration uses its patient-standalone launch option (`3`) and a list of ten synthetic patient IDs.

| Setting | Implementation |
| --- | --- |
| SMART client library | `fhirclient` 3.0.1, loaded from a versioned CDN URL |
| Launch page | `launch.html` |
| FHIR version | R4 |
| FHIR issuer (`iss`) | SMART Health IT launcher simulation URL: `https://launch.smarthealthit.org/v/r4/sim/{encoded-options}/fhir` |
| Client ID | `my_web_app`, public demonstration client identifier, not an access token or client secret |
| Redirect URI in code | `index.html`, resolved relative to the launch page |
| Hosted callback | `https://michaeltesfu.github.io/emergencyready-staging/index.html` |
| Authorization initiation | `FHIR.oauth2.authorize()` |
| Authorization completion | `FHIR.oauth2.ready()` |
| Patient context | `client.patient.id`, supplied by the authorized SMART session |

### Requested scopes

The actual requested scopes in `launch.html` are:

```text
launch/patient openid fhirUser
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

- `launch/patient` requests a patient selection/context during standalone launch.
- `openid fhirUser` requests identity information about the signed-in user through OpenID Connect.
- The individual `patient/{Resource}.read` scopes request patient-scoped read access to the resources listed in Requirement 2, using the sandbox's SMART scope syntax. The authorization server determines the actual granted permissions; a request for access is not a guarantee that each resource is available.
- No resource write or offline-access scope is requested.

### Authorization implementation

At launch, the app constructs the sandbox FHIR issuer from encoded simulation options. It also accepts an explicit `iss` query parameter for launcher compatibility:

```javascript
FHIR.oauth2.authorize({
  clientId: "my_web_app",
  scope: "launch/patient openid fhirUser patient/Patient.read patient/AllergyIntolerance.read patient/Condition.read patient/MedicationRequest.read patient/MedicationStatement.read patient/Encounter.read patient/Procedure.read patient/Observation.read patient/DiagnosticReport.read patient/Immunization.read patient/RelatedPerson.read",
  redirectUri: "index.html",
  iss: new URLSearchParams(location.search).get("iss") || sandboxIss
});
```

This excerpt shows the actual launch settings in [launch.html](launch.html); surrounding setup and error handling are omitted. The SDK discovers SMART authorization endpoints from the FHIR server's configuration, initiates the authorization redirect, manages the OAuth state and completes the authorization-code exchange when the browser returns to the registered callback. The app does not implement its own OAuth token exchange.

The actual callback initialization in [app.js](app.js) includes:

```javascript
FHIR.oauth2.ready().then(function (client) {
  if (!client.patient || !client.patient.id) {
    throw new Error("No patient context was provided by the SMART launch.");
  }
  return loadReport(client);
}).catch(function (error) {
  if (authReturn) showAuthError(safeMessage(error));
});
```

Once the SMART client is ready, `loadReport(client)` obtains the selected patient and makes authorized FHIR requests through the SDK. The access token is used by the client for the permitted FHIR API requests rather than being passed to the recipient of an emergency report.

The library supports PKCE (Proof Key for Code Exchange) when supported by the server. Actual PKCE use and network-level authorization parameters should be confirmed in a live launch before claiming that they were independently verified. A production integration would require trusted issuer configuration, registered callback URLs, real identity assurance and additional security review.

### Sequence diagram 1 — SMART authorization and FHIR retrieval

```mermaid
sequenceDiagram
    autonumber
    actor P as Patient
    participant A as EmergencyReady
    participant S as SMART sandbox authorization
    participant F as FHIR R4 API

    P->>A: Open app and connect health record
    A->>F: Discover SMART authorization configuration
    F-->>A: Authorization and token endpoints
    A->>S: authorize() with client ID, scopes, redirect URI
    S-->>P: Select synthetic patient and request approval
    P->>S: Sign in and authorize requested access
    S-->>A: Redirect to index.html with authorization code
    A->>S: ready() completes code exchange via SDK
    S-->>A: Access token and patient context
    A->>F: Patient read and authorized patient-scoped searches
    F-->>A: Patient resource and FHIR search results
    A->>A: Organize data and disclose omissions or failures
    A-->>P: Show emergency report for review
```

## Requirement 4 — Accurate and understandable information

EmergencyReady is designed to communicate what is documented, rather than infer what is not documented.

- **Missing data:** Loading, empty search results, unavailable resources, malformed responses and partial retrieval are treated differently. A valid search Bundle with `total: 0` and no `entry` is accepted as empty. An empty allergy result never means no known allergies.
- **Condition status:** Recorded active, recurrence and relapse codes are distinguished from inactive, remission and resolved statuses. Missing, ambiguous, conflicting or unrecognized statuses remain uncertain rather than being assumed active.
- **Medication information:** Prescriptions are distinguished from patient-reported use. Stopped orders and missing dose or frequency details are identified; a prescription alone is not proof of adherence.
- **Clinical organization:** Significant encounters and procedures are selected using documented indicators and references. Investigation groups use recorded clinical information and dates. Routine history may be omitted, and vital signs are intentionally excluded.
- **Source and additions:** Patient-provided contact information and a short clarification are separately attributed. The prominent clarification is not clinician-verified and does not alter the original health record. Unshared additions remain in the current page session; an approved addition is part of the shared snapshot. Both PDF formats preserve this attribution.
- **Review:** The preview and shared document use the same policy-filtered content. Changes to included information or sharing choices invalidate the prior approval.

The approved document uses a FHIR R4 document Bundle with a Composition first and implements IPS-oriented structure and section coding. A previous synthetic fixture passed the HL7 FHIR Validator for the IPS 2.0.1 profile with zero fatal errors and zero errors. That historical result does not establish formal conformance for every generated document or PDF. Clinical completeness, accuracy for real patients and effects on clinical outcomes have not been established.

## Requirement 5 — Responsible development

### Privacy and data minimization

Patient name, date of birth and available gender are retained in the reviewed report. Addresses and identifiers are excluded by default. An eligible MRN requires explicit opt-in and a clearly documented identifier type and issuing source. Immunizations can be excluded.

The application applies resource-specific field selection, reports omissions and checks retained references. Sensitive or unknown security labels, unresolved essential dependencies, modifier extensions and unsupported diagnostic attachments are handled conservatively. Optional unresolved references and omitted material are disclosed. Eligibility filtering for emergency contacts is based on recorded relationships or patient confirmation.

### Sharing and credential handling

- Only the approved report is encrypted in the browser using JWE with direct symmetric encryption and AES-256-GCM (`jose` 4.15.5). The encrypted document is uploaded to a public demonstration SHL hosting service at `api.vaxx.link`.
- The recipient obtains the shared document through the SMART Health Link. Its payload carries the manifest URL and decryption key. The patient's SMART credentials are not required by the recipient.
- Anyone possessing a valid QR code or full link may be able to access the report. It is not limited to independently authenticated clinicians.
- The app stores only the minimum revocation-management record (hosting link ID, management token and timestamps), encrypted locally before report upload. It uses a separate passphrase, PBKDF2-HMAC-SHA256 with 600,000 iterations, a per-record random salt and AES-256-GCM with a random IV. It does not intentionally persist the plaintext management token, management passphrase, clinical report or SHL decryption key in these management records.
- Saved management records are separated by application URL, FHIR source and patient context. The patient must retain the passphrase and use the same browser/device context. Successful server-confirmed revocation removes the corresponding locally saved record. Failed revocation retains the record for retry. Storage failure prevents upload rather than silently creating a newly shared clinical report without saved management access.
- Do not include access tokens, authorization codes, management tokens, encryption keys, live share links, real patient information or active QR images in public code, recordings or issue reports.

### Important limitations

| Limitation | Implication |
| --- | --- |
| Synthetic, public demonstration environment | Not suitable for real patient information or clinical deployment |
| Configured expiry | The selected 24-hour or 30/60/90-day period is requested from the host and represented in the link and card; full retention and automatic server-side expiration are not established |
| Same-browser management | Lost passphrases, cleared browser data, a different origin/device or loss of earlier management credentials may prevent revocation through this prototype |
| Browser security | Local encryption helps protect stored management records at rest but does not provide production account-based credential management or protect against every compromise of the browser or its scripts |
| Snapshot, not a live record | The card does not automatically reflect subsequent changes to the EHR; review and create a replacement when information changes |
| Bearer access | A lost or copied card can expose its approved content until access becomes unavailable or revocation succeeds |
| Saved copies | Revocation cannot erase a report that a recipient already downloaded, printed, photographed or otherwise copied |
| Browser compatibility | Safari on iPhone did not download PDFs in the tested session; opening the shared report and downloading PDFs through Chrome on the same phone worked |
| Clinical limitations | Selected data may be incomplete, unavailable or outdated; the application does not diagnose, determine emergency risk or recommend treatment |

Persistent revocation has been manually tested locally after sign-out and reconnecting. It does not recover older links whose management credentials were lost before the feature was implemented. This prototype has not undergone an independent production security audit.

## Requirement 6 — Patient-facing Kill the Clipboard feature

EmergencyReady supports the objectives of the Kill the Clipboard initiative by enabling a patient to share documented, reviewed information electronically instead of repeatedly recalling and transcribing their health history. Its primary contribution is emergency preparedness: the patient can authorize and prepare the report in advance, and someone holding the valid emergency card can read it even when the patient cannot communicate or sign in.

The patient creates a SMART Health Link and QR code after review and approval. A wallet card can be printed or downloaded as an image. The recipient viewer offers a condensed **Emergency Summary** or a **Detailed Report** containing additional source documentation and exact recorded investigation values where available. Both outputs are printable or saveable as PDF through the browser.

This supports human-readable information sharing and may reduce repeated data entry. The application does not automatically import the report into a receiving EHR or EMR, create structured entries there, or guarantee that a recipient's workflow supports SMART Health Links. No official CMS affiliation or measured reduction in paperwork or clinical outcomes is claimed.

### Sequence diagram 2 — Approval, sharing, recipient access and revocation

```mermaid
sequenceDiagram
    autonumber
    actor P as Patient
    participant A as EmergencyReady app
    participant L as Local encrypted management store
    participant H as Demonstration SHL host
    participant V as Recipient viewer
    actor C as Clinician

    P->>A: Review report and explicitly approve
    P->>A: Select duration and management passphrase
    A->>A: Validate and encrypt approved document
    A->>H: Create link with configured expiry
    H-->>A: Link ID and management token
    A->>L: Save encrypted management record
    alt Storage succeeds
        A->>H: Upload encrypted FHIR document
        H-->>A: Confirm upload
        A-->>P: Show link, QR and wallet card
        C->>V: Scan card or open link
        V->>H: Retrieve SHL manifest and encrypted file
        H-->>V: Encrypted document
        V->>V: Decrypt and render approved report
        V-->>C: Read report or print PDF
        P->>A: Later reconnect as same synthetic patient
        P->>A: Unlock saved cards and confirm revocation
        A->>L: Unlock management record using passphrase
        L-->>A: Link management information
        A->>H: DELETE link using its management token
        alt Host confirms deletion
            H-->>A: Revocation confirmed
            A->>L: Remove saved management record
            A-->>P: Show link disabled
            C->>V: Open original link in a fresh session
            V->>H: Request shared document again
            H-->>V: Report no longer accessible
        else Revocation not confirmed
            A-->>P: Retain record and allow retry
        end
    else Storage fails
        A->>H: Attempt link cleanup
        A-->>P: No clinical report uploaded
    end
```

## Verification

### Automated testing

Run the full regression suite using Node.js (18 or newer):

```bash
node --test tests/*.test.cjs
```

**Latest full local regression suite (December 22, 2026): 91 tests passed, 0 failed**, reported by the developer after adding and testing the configurable access duration. The separate Codex review ran 44 selected tests successfully; that subset is not a replacement for the full-suite result.

Coverage includes FHIR pagination and empty/malformed searches, patient-specific filtering, clinical status and medication classification, IPS document structure and privacy filtering, report approval, patient-reported information, PDF placement, QR geometry and wallet-card rendering, encrypted local management records, wrong passphrases, patient/source context separation, tampering, storage failures and independent management of multiple links. Two additional tests exercise the configured-duration calculation and rejection of unsupported duration values.

### Manual verification

| Environment | Evidence |
| --- | --- |
| Local browser | Synthetic patient launch and FHIR retrieval; approved report and recipient workflow; PDF export; new persistent management tested by signing out, reconnecting, unlocking and revoking a saved link |
| Deployed staging | Earlier synthetic SMART launch, recipient QR access on a phone, PDF exports and session-based revocation were reported successful |
| Latest staging release | The developer reported successful manual verification of the latest features, including QR scanning, wallet-card creation, selectable duration and persistent revocation. On iPhone, opening the QR-linked report and downloading PDFs worked in Chrome; PDF downloading did not work in the reported Safari session. Broader browser and device coverage remains untested. |
| Long-term hosting | Configured long-duration choices implemented. Full 90-day availability and automatic expiration are not established |

The automated tests are not a substitute for a live SMART network trace, physical wallet-card scan, hosting retention test, independent security audit or conformance validation of each generated report.

## Local development

No build step or application backend is required. From the repository root:

```bash
python3 -m http.server 8000
```

Open [http://localhost:8000/](http://localhost:8000/) and follow the reviewer instructions. The sandbox must accept the exact callback URI. Use the hosted HTTPS site for cross-device QR testing; a link to one computer's localhost does not normally resolve correctly on a phone.

Dependencies are versioned in the application: `fhirclient` 3.0.1, `jose` 4.15.5 and QRCodeJS 1.0.0. The browser must support Web Crypto and local storage for persistent management.

## Source guide

| File | Responsibility |
| --- | --- |
| [launch.html](launch.html) | SMART standalone launch, issuer, client ID, scopes and redirect URI |
| [index.html](index.html), [app.js](app.js), [patient.css](patient.css), [patient-share-ui.js](patient-share-ui.js) | Patient interface, FHIR retrieval, report review, approval and sharing workflow |
| [core.js](core.js) | FHIR pagination, classification and clinical formatting |
| [sharing.js](sharing.js) | Policy-filtered FHIR document, clinical references and approval snapshot |
| [patient-clarification.js](patient-clarification.js) | Approved patient-reported information |
| [wallet-card.js](wallet-card.js) | QR rendering, wallet-card printing and image export |
| [link-management.js](link-management.js) | Configured expiration and passphrase-protected local revocation records |
| [viewer.html](viewer.html), [viewer.js](viewer.js), [viewer.css](viewer.css) | Standalone, read-only recipient report |
| [viewer-print.js](viewer-print.js) | Emergency Summary and Detailed Report print/PDF presentations |
| [tests/](tests/) | Synthetic regression tests and optional live integration check |

## Standards and supporting documentation

- [HL7 SMART App Launch: launch and authorization](https://hl7.org/fhir/smart-app-launch/STU2/app-launch.html)
- [HL7 SMART App Launch: scopes and launch context](https://hl7.org/fhir/smart-app-launch/STU2/scopes-and-launch-context.html)
- [SMART JavaScript client library](https://docs.smarthealthit.org/client-js/)
- [FHIR R4 documents](https://hl7.org/fhir/R4/documents.html)
- [HL7 International Patient Summary implementation guide](https://hl7.org/fhir/uv/ips/)
- [SMART Health Links protocol specification](https://docs.smarthealthit.org/smart-health-links/spec/)
- [OWASP HTML5 security guidance](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html)

Historical IPS fixture-validation procedure (requires a local HL7 validator JAR and synthetic document Bundle, not the source record collection):

```bash
java -jar validator_cli.jar synthetic-bundle.json -version 4.0.1 \
  -ig 'hl7.fhir.uv.ips#2.0.1' \
  -profile http://hl7.org/fhir/uv/ips/StructureDefinition/Bundle-uv-ips
```

---

**Author:** Michael Tesfu Teferi · HL7 Break the Code Fall 2026

EmergencyReady is an educational prototype exploring patient-controlled emergency information sharing. Real deployment would require clinical validation, stronger identity and access management, secure production hosting, interoperability testing with receiving systems and appropriate privacy and security review.
