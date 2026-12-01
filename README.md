# ID Tray prototype

This is the public working prototype derived from results reviewed in the private [`id-tray-research`](https://github.com/marshallduval/id-tray-research) project. The hosted page and downloadable single-file demo are generated from the editable files under `prototype/src/`.

## Build and run

- `npm run build` writes a standalone `dist/barcode-check.html` and a Pages-ready allowlisted artifact in `dist/site/`.
- Open the standalone HTML directly for offline use. Camera access may require HTTPS or localhost, depending on the browser.
- `npm test` runs the existing unit and browser checks; Chrome is needed for the browser check.
- After editing `data/design_eras.csv`, run `npm run data:embed`, then rebuild.

The standalone checker does not make network requests while processing a barcode. The hosted landing page explains ordinary GitHub Pages request logging and the limits of each result. A "NO DATA ISSUES" verdict means only that the checks performed did not find a reason to look closer — the tool fails an ID's data with much more certainty than it can validate an ID, and never claims a card is valid. The full statement of what each check can and cannot tell you is on the page and in the private research repo's validation-levels document.

## California signed barcodes

For California cards carrying a VC Barcode, the checker verifies the issuer's
cryptographic signature over the barcode data offline, against an embedded key
snapshot. After a valid signature it offers — on an explicit button press only —
a live revocation check, which contacts `credentials.dmv.ca.gov` and
`api.credentials.dmv.ca.gov` (the issuer's own status service, the same one the
DMV SDK's public verifier uses). No barcode data is sent. Every check shows an
API interaction report (URLs, HTTP statuses, SDK messages; no personal data) that
can be copied and saved.

## Development

This repository is generated. The source of truth is the private
`id-tray-research` repo; `scripts/publish-public.ps1` there mirrors the
prototype tree, data and this scaffolding, then pushes (the push auto-deploys).
Do not edit here; edits will be overwritten by the next mirror.

## Source layout

- `prototype/src/index.html` holds the UI markup and browser security policy.
- `prototype/src/js/core.js` holds pure parsing and rule checks; `app.js` contains UI, camera, decoding, and signature-check orchestration.
- Decoder, California SDK, keys, and reference data are kept as separate source assets and embedded only in the generated standalone HTML.
- `site/public/index.html` is the reviewed landing page. The build script publishes only that page, the standalone demo, and its third-party notices.

## Licensing

Project code is Apache-2.0 (`LICENSE`). Curated reference data is CC0 1.0 (`data/LICENSE`). Third-party code licenses are reproduced in `prototype/THIRD_PARTY_NOTICES.md`.
