// SPDX-License-Identifier: Apache-2.0

package pdfviewer

import (
	"bytes"
	"errors"
	"io"
	"os"
	"time"
)

// MaxPDFBytes bounds the size of a PDF that the native preview will open.
// Larger files are rejected before any WebView or loopback server is created.
const MaxPDFBytes int64 = 128 << 20

var (
	// ErrNotRegular reports a path that exists but is not a regular file.
	ErrNotRegular = errors.New("not a regular file")
	// ErrTooLarge reports a PDF above MaxPDFBytes.
	ErrTooLarge = errors.New("PDF is too large to preview")
	// ErrInvalid reports a file without a PDF header.
	ErrInvalid = errors.New("not a valid PDF")
	// ErrCorrupt reports a PDF missing its end-of-file marker.
	ErrCorrupt = errors.New("PDF appears to be corrupted")
	// ErrEncrypted reports a password-protected PDF.
	ErrEncrypted = errors.New("PDF is password-protected")
)

const (
	pdfHeaderWindow = 1024
	pdfTailWindow   = 64 << 10
)

// FileMeta describes a validated local PDF file.
type FileMeta struct {
	Path    string
	Size    int64
	ModTime time.Time
}

// Validate checks that path is a local regular PDF file that the viewer can
// serve. It reads only the header and trailer windows, never the full file.
func Validate(path string) (FileMeta, error) {
	info, err := os.Stat(path)
	if err != nil {
		return FileMeta{}, err
	}
	if !info.Mode().IsRegular() {
		return FileMeta{}, ErrNotRegular
	}
	f, err := os.Open(path)
	if err != nil {
		return FileMeta{}, err
	}
	defer f.Close()
	return validateOpenFile(f, info, path)
}

func validateOpenFile(f *os.File, info os.FileInfo, path string) (FileMeta, error) {
	if info == nil || !info.Mode().IsRegular() {
		return FileMeta{}, ErrNotRegular
	}
	size := info.Size()
	if size > MaxPDFBytes {
		return FileMeta{}, ErrTooLarge
	}
	if size <= 0 {
		return FileMeta{}, ErrInvalid
	}

	headerLen := min(size, int64(pdfHeaderWindow))
	header := make([]byte, headerLen)
	if _, err := f.ReadAt(header, 0); err != nil && !errors.Is(err, io.EOF) {
		return FileMeta{}, err
	}
	headerAt := bytes.Index(header, []byte("%PDF-"))
	if headerAt < 0 || headerAt+5 >= len(header) {
		return FileMeta{}, ErrInvalid
	}

	tailLen := min(size, int64(pdfTailWindow))
	tail := make([]byte, tailLen)
	if _, err := f.ReadAt(tail, size-tailLen); err != nil && !errors.Is(err, io.EOF) {
		return FileMeta{}, err
	}
	if !bytes.Contains(tail, []byte("%%EOF")) {
		return FileMeta{}, ErrCorrupt
	}
	if containsEncryptName(tail) {
		return FileMeta{}, ErrEncrypted
	}
	return FileMeta{Path: path, Size: size, ModTime: info.ModTime()}, nil
}

// containsEncryptName looks for the trailer /Encrypt entry in the tail
// window. Encrypted PDFs normally place the dictionary reference in the
// trailer or xref stream dictionary near EOF.
func containsEncryptName(tail []byte) bool {
	needle := []byte("/Encrypt")
	for {
		i := bytes.Index(tail, needle)
		if i < 0 {
			return false
		}
		next := i + len(needle)
		if next >= len(tail) || isPDFDelimiter(tail[next]) {
			return true
		}
		tail = tail[next:]
	}
}

func isPDFDelimiter(b byte) bool {
	switch b {
	case 0, '\t', '\n', '\f', '\r', ' ',
		'(', ')', '<', '>', '[', ']', '{', '}', '/', '%':
		return true
	}
	return false
}
