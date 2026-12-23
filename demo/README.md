# Demo (single-page app, phase 3)

A mobile-first reading surface for the data in `data/*.csv`, by issuer and design era. Design and decisions: `project/DEMO_REDESIGN_2026-12.md` (sections 5, 6, 10, 18). Wireframes: `project/DEMO_REDESIGN_WIREFRAME_2026-12.md`.

- `npm run demo:build` writes `demo/dist/` (ignored by Git): the shell from `demo/src/`, JSON under `data/`, `schema.md`, `build-info.json` and two icons.
- Serve `demo/dist/` with any static server (for example `python -m http.server` inside it). `fetch()` of JSON does not work from `file://`; the single-file bundle for that case is phase 4.
- `npm run test:demo` runs the build and view tests (no network, no browser).

Phase 3 adds `#/scan`: camera, photo, paste and made-up samples, decoded on the device with the prototype decoder (copied at build time), linking to issuer and era views. Phase 2 built every issuer, design era, Annex B and D feature, and source, plus a "Needs review" view (`#/review`). The demo is not mirrored to the public site yet (phase 4). It is not a card verifier.
