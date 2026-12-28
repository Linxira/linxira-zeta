# Open-Source Acknowledgements

We make use of many amazing open-source projects to build Wave Terminal. We automatically generate license reports via FOSSA to comply with the license distribution requirements of our dependencies. Below is a summary of the licenses used by our product. For a full report, see [here](https://app.fossa.com/reports/24d13570-624b-4450-8c22-756e513060c9?full=true) (the page may take 20-30s to load).

[![FOSSA Status](https://app.fossa.com/api/projects/git%2Bgithub.com%2Fwavetermdev%2Fwaveterm.svg?type=large)](https://app.fossa.com/projects/git%2Bgithub.com%2Fwavetermdev%2Fwaveterm?ref=badge_large)

## Zeta Terminal additions

The following components are bundled by the native Zeta Terminal host in addition to the Wave upstream dependencies:

- **PDF.js** (`pdfjs-dist` 6.5.438 legacy build; `mygo-trial/native/pdfviewer/assets/pdfjs/`): Apache-2.0. Includes Adobe CMaps (Adobe BSD-style license, `cmaps/LICENSE`), PDFium/Foxit standard fonts (BSD-3-Clause, `standard_fonts/LICENSE_FOXIT`), Liberation fonts (GPLv2 with font exception, `standard_fonts/LICENSE_LIBERATION`), OpenJPEG (BSD-2-Clause, `wasm/LICENSE_OPENJPEG`), JBIG2/PDFium (BSD-3-Clause, `wasm/LICENSE_JBIG2`), qcms (MIT, `wasm/LICENSE_QCMS`), QuickJS (MIT, `wasm/LICENSE_QUICKJS`), and the ICC profile (CC0 1.0, `iccs/LICENSE`). The full PDF.js license is at `assets/pdfjs/LICENSE`.
- **modernc.org/sqlite** v1.64.0 (BSD-3-Clause; embeds SQLite 3.54.1, public domain; bundled third-party notices in the module's `LICENSE-3RD-PARTY.md`), with compiled indirect modules `modernc.org/libc` v1.80.1 (BSD-3-Clause), `modernc.org/mathutil` v1.7.1 (BSD-3-Clause), `modernc.org/memory` v1.12.1 (BSD-3-Clause), `github.com/dustin/go-humanize` v1.1.0 (MIT), `github.com/google/uuid` v1.6.0 (BSD-3-Clause), `github.com/mattn/go-isatty` v0.0.24 (MIT), `github.com/ncruces/go-strftime` v1.1.0 (MIT), and `github.com/remyoudompheng/bigfft` (BSD-3-Clause). Go module checksums are recorded in `mygo-trial/go.sum`.
