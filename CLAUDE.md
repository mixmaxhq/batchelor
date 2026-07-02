# batchelor — repo card

> A map, not a manual. Keep it ~1 screen; point to detail, don't inline it.

## What it is
A small Node.js library (published to npm, not a service) that performs batch requests against the Google REST API. It builds a `multipart/mixed` batch body, POSTs it, and demultiplexes the parts back to per-request callbacks. Mixmax's fork of the upstream `wapisasa/Batchelor`.

## serves
role: Google REST API batch-request builder/parser — construct a batch, add sub-requests, run, and route responses (with per-request callbacks + pass-through `extend` data).
referenced-by: [google-apis]

## Code map
- Entry / whole library -> lib/batchelor.js (constructor + `add` / `run` / `reset` prototype methods)
- Package manifest / deps -> package.json

## Conventions
- No package manager pinned and no lockfile committed; `main` is `./lib/batchelor`.
- No test framework — `npm test` is the stub `echo "Error: no test specified" && exit 1`.
- No build step; ships plain CommonJS (`var` / `require`, `'use strict'`).
- No CI: no `.github/workflows/` and no Jenkinsfile. Only `renovate.json` (extends `mixmaxhq/renovate-config`) is present.
- Runtime deps: request, dicer, http-string-parser, hat.

## Run / test
- No automated tests. Manual use only: `require('batchelor')`, `new Batchelor({uri})`, `.add(...)`, `.run((err, res) => ...)`.

## Load the matching domain card
- Cross-cutting library — load the consuming capability's card, not a domain-* for this repo.
