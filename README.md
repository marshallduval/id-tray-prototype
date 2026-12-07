# ID Tray public prototype

This repository contains a public, limited PDF417 barcode-checking prototype associated with the private [`id-tray-research`](https://github.com/marshallduval/id-tray-research) project. It is not the broader optical-format research project. The hosted page and downloadable single-file demo are generated from the editable files under `prototype/src/`.

## Build and run

- `npm run build` writes a standalone `dist/barcode-check.html` and a Pages-ready allowlisted artifact in `dist/site/`.
- Open the standalone HTML directly for offline use. Camera access may require HTTPS or localhost, depending on the browser.
- `npm test` runs the existing unit and browser checks; Chrome is needed for the browser check.
- After editing `data/design_eras.csv`, run `npm run data:embed`, then rebuild.

The checker processes barcode and photo data locally. Its "NO DATA ISSUES" verdict means only that the checks performed found no reason to look closer; absence of findings is not validation, and the prototype never claims a card is valid. California signature verification is separate from the opt-in live revocation/status check. The hosted landing page may generate ordinary GitHub Pages request logs; the checker does not send barcode or photo data to the site.

## California signed barcodes

For California cards carrying a VC Barcode, the checker verifies the issuer's
cryptographic signature over the barcode data offline, against an embedded key
snapshot. Separately, an opt-in live revocation/status check contacts
`credentials.dmv.ca.gov` and `api.credentials.dmv.ca.gov`. No barcode data is
sent to those endpoints. A successful signature or status check does not
authenticate the physical card, its printed portrait, or its bearer.

## Development

This repository is a generated public mirror. The source of truth is the
private `id-tray-research` repository; its `scripts/publish-public.ps1` script
publishes the prototype tree, data, and public scaffolding here. Do not edit
this mirror directly; changes made here may be overwritten by the next publish.
Pushes to `main` trigger the GitHub Pages build and deployment workflow.

## Source layout

- `prototype/src/index.html` holds the UI markup and browser security policy.
- `prototype/src/js/core.js` holds pure parsing and rule checks; `app.js` contains UI, camera, decoding, and signature-check orchestration.
- Decoder, California SDK, keys, and reference data are kept as separate source assets and embedded only in the generated standalone HTML.
- `site/public/index.html` is the reviewed landing page. The build script publishes only that page, the standalone demo, and its third-party notices.

## Licensing

Project code is Apache-2.0 (`LICENSE`). Curated reference data is CC0 1.0 (`data/LICENSE`). Third-party code licenses are reproduced in `prototype/THIRD_PARTY_NOTICES.md`.
