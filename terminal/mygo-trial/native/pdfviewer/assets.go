// SPDX-License-Identifier: Apache-2.0

// Package pdfviewer renders local PDF files inside Zeta Terminal's native
// preview block. It embeds Mozilla PDF.js 6.5.438 (Apache-2.0) and serves one
// registered PDF and the viewer assets over an ephemeral loopback-only HTTP
// server protected by a per-run token.
package pdfviewer

import (
	"embed"
	"io/fs"
)

// assetsFS embeds the viewer shell and the vendored PDF.js build files,
// cmaps, standard fonts, wasm codecs and their upstream license notices.
//
//go:embed assets
var assetsFS embed.FS

var assetsRoot = mustSub(assetsFS, "assets")

func mustSub(fsys fs.FS, dir string) fs.FS {
	sub, err := fs.Sub(fsys, dir)
	if err != nil {
		panic(err)
	}
	return sub
}
