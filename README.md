# ID Tray public prototype

This repository contains a public, limited PDF417 barcode-checking prototype associated with the private [`id-tray-research`](https://github.com/marshallduval/id-tray-research) project. It is not the broader optical-format research project. The hosted page and downloadable single-file demo are generated from the modular source under `prototype/src/`.

## Build and run

- `npm ci` installs `esbuild` for the single-file bundle step.
- `npm run build` (`prototype/tools/build.cjs`) writes a standalone `dist/barcode-check.html` and a Pages-ready allowlisted artifact in `dist/site/`.
- Open `dist/barcode-check.html` directly for offline `file://` use, or serve `prototype/src/` over `localhost`/HTTPS to develop directly against separate ES modules and JSON/WASM files without rebuilding. Camera access may require HTTPS or localhost, depending on the browser.
- `npm test` runs the unit checks; `npm run test:browser` runs both unit and headless Chrome checks (covering both `dist/barcode-check.html` and separate-imports `prototype/src/index.html`).
- After editing `data/*.csv`, run `npm run data:embed`, then rebuild.
- `node build.cjs` also builds the ID design data app (`demo/src/`, `scripts/build-demo-data.cjs`) into `dist/site/app/`, with a single-file copy at `dist/site/app/demo.html`, and checks the whole artifact against an allowlist. The app reads the CSVs in `data/`. It shows sourced design data by issuer and era and a scan view that links into it; it is not a card verifier.

The browser app reports "NO DATA ISSUES", "LOOK CLOSER", or "COULD NOT CHECK". "NO DATA ISSUES" means only that the checks performed found no known issue; absence of findings is not validation, and the prototype never claims a card is valid. California signature verification is separate from the opt-in live revocation/status check. Loading the hosted page makes requests to GitHub Pages; any host-side request logging is controlled by the hosting provider, not implemented by this prototype.

## California signed barcodes

For California cards carrying a VC Barcode, the checker verifies the issuer's
cryptographic signature over the barcode data offline, against an embedded key
snapshot. Separately, an opt-in live revocation/status check contacts
`credentials.dmv.ca.gov` and `api.credentials.dmv.ca.gov`. A successful
signature or status check does not authenticate the physical card, its printed
portrait, or its bearer.

## Development

This repository is a generated public mirror. The source of truth is the
private `id-tray-research` repository; its `scripts/publish-public.ps1` script
publishes the prototype tree, data, and public scaffolding here. Do not edit
this mirror directly; changes made here may be overwritten by the next publish.
Pushes to `main` trigger the GitHub Pages build and deployment workflow.

## Source layout

- `prototype/src/index.html` & `styles.css` hold the semantic UI shell, CSP, and styles.
- `prototype/src/js/` separates pure rules (`core/`), CA verification (`verify/`), decoders (`decode/`), camera/photo (`media/`), dual-mode asset loading (`env/`), and DOM rendering/reporting (`ui/`).
- `prototype/src/vendor/` (`zx.js`, `ca-sdk.js`), `prototype/src/assets/decoder.wasm`, and `prototype/src/data/*.json` stay separate in dev mode and are embedded by `esbuild` / `build.cjs` into the single-file `dist/barcode-check.html`.
- `site/public/index.html` is the reviewed landing page. The build script publishes only that page, the standalone demo, and its third-party notices.

## Licensing

Project code is Apache-2.0 (`LICENSE`). Curated reference data is CC0 1.0 (`data/LICENSE`). Third-party code licenses are reproduced in `prototype/THIRD_PARTY_NOTICES.md`.
