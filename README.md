# SMART Patient App

A static, patient-facing SMART on FHIR app for GitHub Pages. It uses the SMART Health IT R4 sandbox and presents a **My Summary** page after sign-in.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | OAuth redirect target and My Summary page. Displays Patient details and selected Observation results, with consent-based sharing. |
| `launch.html` | Starts SMART standalone patient sign-in. |
| `health.html` | Static hosting smoke check. |
| `.nojekyll` | Serves static files as-is on GitHub Pages. |

## Available data

The page reads the signed-in Patient and searches that patient's Observations for height (8302-2), blood pressure (85354-9 with components 8480-6 and 8462-4, or separate observations), HDL (2085-9), and LDL (13457-7). It displays patient identifiers and contact details when recorded. It does not request Conditions, AllergyIntolerance, MedicationRequest, Immunization, imaging, or other resource types; those sections are marked unavailable.

The SMART Health Link share creates a FHIR R4 document Bundle from the Patient field allowlist and the results the patient selects. It encrypts the file with JWE and sends it to the public demo service at `api.vaxx.link`. The QR holds a SMART Health Link URI, not readable clinical values. The page asks for explicit consent and offers link expiry and revocation.

This is a static demo integration, not a production service. The external demo service hosts the encrypted file and controls manifest behavior. Expiry, revocation, service availability, patient access management after the page is closed, and production privacy/compliance controls need deployment-specific validation. The Bundle is not claimed to conform to the International Patient Summary profile, and cross-vendor interoperability has not been tested.

## Publish and verify

1. Keep the static files at the repository root.
2. In **Settings → Pages → Build and deployment**, choose **Deploy from a branch** and the root of the branch you intend to publish.
3. Open `launch.html`, sign in as a patient, review My Summary, and test sharing only with non-production sandbox data.

| Page | Default project-site URL |
| --- | --- |
| App after sign-in | `https://<owner>.github.io/<repo>/` |
| Health check | `https://<owner>.github.io/<repo>/health.html` |
| Patient sign-in | `https://<owner>.github.io/<repo>/launch.html` |

A repository named `<owner>.github.io` publishes at `https://<owner>.github.io/`.

## Standards references

- [HL7 FHIR R4](https://hl7.org/fhir/R4/)
- [SMART App Launch](https://hl7.org/fhir/smart-app-launch/app-launch.html)
- [SMART Health Links specification](https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html)
- [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
