// SPDX-License-Identifier: Apache-2.0

package pdfviewer

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func minimalPDF(text string) []byte {
	var buf bytes.Buffer
	offsets := make([]int, 6)
	buf.WriteString("%PDF-1.4\n")
	writeObj := func(n int, body string) {
		offsets[n] = buf.Len()
		fmt.Fprintf(&buf, "%d 0 obj\n%s\nendobj\n", n, body)
	}
	writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>")
	writeObj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
	writeObj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>")
	writeObj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
	stream := fmt.Sprintf("BT /F1 18 Tf 24 120 Td (%s) Tj ET", text)
	writeObj(5, fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(stream), stream))
	xrefOffset := buf.Len()
	buf.WriteString("xref\n0 6\n")
	buf.WriteString("0000000000 65535 f \n")
	for n := 1; n <= 5; n++ {
		fmt.Fprintf(&buf, "%010d 00000 n \n", offsets[n])
	}
	buf.WriteString("trailer\n<< /Size 6 /Root 1 0 R >>\n")
	fmt.Fprintf(&buf, "startxref\n%d\n%%%%EOF\n", xrefOffset)
	return buf.Bytes()
}

func writeTestPDF(t *testing.T, name string, data []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func testClient() *http.Client {
	return &http.Client{
		Timeout:   5 * time.Second,
		Transport: &http.Transport{Proxy: nil},
	}
}

func get(t *testing.T, client *http.Client, rawURL string, headers map[string]string, method string) (*http.Response, []byte) {
	t.Helper()
	req, err := http.NewRequest(method, rawURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp, body
}

func TestValidatePDF(t *testing.T) {
	valid := minimalPDF("Hello PDF")
	validPath := writeTestPDF(t, "ok.pdf", valid)
	meta, err := Validate(validPath)
	if err != nil {
		t.Fatalf("Validate(valid) = %v", err)
	}
	if meta.Size != int64(len(valid)) || meta.Path != validPath {
		t.Fatalf("meta = %+v, want size %d path %q", meta, len(valid), validPath)
	}

	dir := t.TempDir()
	if _, err := Validate(dir); !errors.Is(err, ErrNotRegular) {
		t.Fatalf("Validate(dir) = %v, want ErrNotRegular", err)
	}
	if _, err := Validate(filepath.Join(dir, "missing.pdf")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("Validate(missing) = %v, want not exist", err)
	}

	cases := []struct {
		name string
		data []byte
		want error
	}{
		{name: "empty", data: nil, want: ErrInvalid},
		{name: "garbage", data: []byte("not a pdf"), want: ErrInvalid},
		{name: "header only", data: []byte("%PDF-1.4\n1 0 obj\n"), want: ErrCorrupt},
		{name: "missing header", data: []byte("hello\n%%EOF\n"), want: ErrInvalid},
		{name: "encrypted", data: bytes.Replace(valid, []byte("/Root 1 0 R"), []byte("/Root 1 0 R /Encrypt 6 0 R"), 1), want: ErrEncrypted},
		{name: "encrypt without delimiter is ignored", data: []byte("%PDF-1.4\ntrailer << /Encrypted 1 0 R >>\n%%EOF\n"), want: nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := writeTestPDF(t, "case.pdf", tc.data)
			_, err := Validate(path)
			if tc.want == nil {
				if err != nil {
					t.Fatalf("Validate = %v, want nil", err)
				}
				return
			}
			if !errors.Is(err, tc.want) {
				t.Fatalf("Validate = %v, want %v", err, tc.want)
			}
		})
	}

	t.Run("oversize", func(t *testing.T) {
		path := writeTestPDF(t, "huge.pdf", []byte("%PDF-1.4\n"))
		if err := os.Truncate(path, MaxPDFBytes+1); err != nil {
			t.Fatal(err)
		}
		if _, err := Validate(path); !errors.Is(err, ErrTooLarge) {
			t.Fatalf("Validate(huge) = %v, want ErrTooLarge", err)
		}
	})

	t.Run("header after leading junk", func(t *testing.T) {
		data := append([]byte("junk\n"), valid...)
		path := writeTestPDF(t, "junk.pdf", data)
		if _, err := Validate(path); err != nil {
			t.Fatalf("Validate(junk+valid) = %v", err)
		}
	})
}

func TestViewerServerSecurityHeadersAndRange(t *testing.T) {
	data := minimalPDF("Hello PDF")
	path := writeTestPDF(t, "sample.pdf", data)
	server, err := Start(path, Options{
		Dark:       true,
		Background: "#0f0f12",
		Foreground: "#ededed",
		Muted:      "#8a8a92",
		Accent:     "#2a5fe0",
		Surface:    "#17171a",
		Locale:     "zh-CN",
	})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	defer server.Close()

	parsed, err := url.Parse(server.URL())
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Scheme != "http" || parsed.Hostname() != "127.0.0.1" || parsed.Port() == "" || parsed.Port() == "0" {
		t.Fatalf("viewer URL = %q, want ephemeral loopback HTTP", server.URL())
	}
	if parsed.Path != "/t/"+server.token+"/" {
		t.Fatalf("viewer path = %q", parsed.Path)
	}
	if parsed.Query().Get("theme") != "dark" || parsed.Query().Get("bg") != "#0f0f12" || parsed.Query().Get("lang") != "zh-CN" {
		t.Fatalf("viewer query = %v", parsed.Query())
	}
	if len(server.token) < 32 {
		t.Fatalf("token length = %d, want at least 32", len(server.token))
	}
	if strings.Contains(server.URL(), " ") {
		t.Fatalf("viewer URL is not escaped: %q", server.URL())
	}

	client := testClient()
	defer client.CloseIdleConnections()
	base := parsed.Scheme + "://" + parsed.Host
	prefix := base + "/t/" + server.token + "/"

	// Token is mandatory for every route.
	for _, rawURL := range []string{
		base + "/",
		base + "/document.pdf",
		base + "/t/",
		base + "/t/wrong/document.pdf",
		base + "/t/" + server.token[:len(server.token)-1] + "/",
	} {
		resp, body := get(t, client, rawURL, nil, http.MethodGet)
		if resp.StatusCode != http.StatusNotFound {
			t.Fatalf("GET %s = %d, want 404", rawURL, resp.StatusCode)
		}
		if bytes.Contains(body, []byte(server.token)) {
			t.Fatalf("404 body for %s leaked the token", rawURL)
		}
	}

	// Other host names are rejected even with the token.
	req, err := http.NewRequest(http.MethodGet, prefix, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "evil.example"
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("wrong Host = %d, want 403", resp.StatusCode)
	}

	// Viewer shell and static assets.
	resp, body := get(t, client, prefix, nil, http.MethodGet)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET viewer = %d", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("viewer Content-Type = %q", ct)
	}
	if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("viewer Cache-Control = %q", cc)
	}
	if resp.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("viewer X-Content-Type-Options = %q", resp.Header.Get("X-Content-Type-Options"))
	}
	if csp := resp.Header.Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'self'") {
		t.Fatalf("viewer CSP = %q", csp)
	}
	if !bytes.Contains(body, []byte("viewer.js")) || !bytes.Contains(body, []byte("viewer.css")) {
		t.Fatalf("viewer HTML missing assets: %s", body)
	}
	if bytes.Contains(body, []byte(server.token)) {
		t.Fatal("viewer HTML embedded the per-run token")
	}

	assets := []struct {
		path     string
		wantType string
		wantText string
	}{
		{"viewer.js", "text/javascript", "GlobalWorkerOptions"},
		{"viewer.css", "text/css", "--bg"},
		{"pdfjs/pdf.min.mjs", "text/javascript", "6.5.438"},
		{"pdfjs/pdf.worker.min.mjs", "text/javascript", "pdfjsVersion"},
		{"pdfjs/cmaps/Adobe-GB1-UCS2.bcmap", "application/octet-stream", ""},
		{"pdfjs/standard_fonts/LiberationSans-Regular.ttf", "font/ttf", ""},
		{"pdfjs/wasm/openjpeg.wasm", "application/wasm", ""},
		{"pdfjs/LICENSE", "text/plain", "Apache License"},
	}
	for _, asset := range assets {
		resp, body := get(t, client, prefix+asset.path, nil, http.MethodGet)
		if resp.StatusCode != http.StatusOK {
			t.Errorf("GET %s = %d", asset.path, resp.StatusCode)
			continue
		}
		if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, asset.wantType) {
			t.Errorf("%s Content-Type = %q, want %q", asset.path, ct, asset.wantType)
		}
		if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
			t.Errorf("%s Cache-Control = %q", asset.path, cc)
		}
		if len(body) == 0 {
			t.Errorf("%s served empty body", asset.path)
		}
		if asset.wantText != "" && !bytes.Contains(body, []byte(asset.wantText)) {
			t.Errorf("%s missing %q", asset.path, asset.wantText)
		}
	}

	// The registered PDF is served byte-for-byte with HEAD and Range support.
	resp, body = get(t, client, prefix+"document.pdf", nil, http.MethodGet)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET document.pdf = %d", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "application/pdf" {
		t.Fatalf("PDF Content-Type = %q", ct)
	}
	if cc := resp.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("PDF Cache-Control = %q", cc)
	}
	if resp.Header.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("PDF Accept-Ranges = %q", resp.Header.Get("Accept-Ranges"))
	}
	if resp.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("PDF X-Content-Type-Options = %q", resp.Header.Get("X-Content-Type-Options"))
	}
	if resp.Header.Get("Content-Length") != strconv.Itoa(len(data)) {
		t.Fatalf("PDF Content-Length = %q, want %d", resp.Header.Get("Content-Length"), len(data))
	}
	if !bytes.Equal(body, data) {
		t.Fatalf("served PDF bytes differ from registered bytes")
	}

	resp, body = get(t, client, prefix+"document.pdf", nil, http.MethodHead)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("HEAD document.pdf = %d", resp.StatusCode)
	}
	if len(body) != 0 {
		t.Fatalf("HEAD document.pdf body length = %d, want 0", len(body))
	}
	if resp.Header.Get("Content-Length") != strconv.Itoa(len(data)) || resp.Header.Get("Content-Type") != "application/pdf" {
		t.Fatalf("HEAD document.pdf headers = %v", resp.Header)
	}

	const rangeStart, rangeEnd = 5, 14
	resp, body = get(t, client, prefix+"document.pdf", map[string]string{
		"Range": fmt.Sprintf("bytes=%d-%d", rangeStart, rangeEnd),
	}, http.MethodGet)
	if resp.StatusCode != http.StatusPartialContent {
		t.Fatalf("Range GET = %d, want 206", resp.StatusCode)
	}
	if got, want := resp.Header.Get("Content-Range"), fmt.Sprintf("bytes %d-%d/%d", rangeStart, rangeEnd, len(data)); got != want {
		t.Fatalf("Content-Range = %q, want %q", got, want)
	}
	if !bytes.Equal(body, data[rangeStart:rangeEnd+1]) {
		t.Fatalf("range body = %q, want %q", body, data[rangeStart:rangeEnd+1])
	}

	resp, _ = get(t, client, prefix+"document.pdf", map[string]string{"Range": "bytes=999999-"}, http.MethodGet)
	if resp.StatusCode != http.StatusRequestedRangeNotSatisfiable {
		t.Fatalf("invalid Range GET = %d, want 416", resp.StatusCode)
	}

	// Methods and other paths.
	resp, _ = get(t, client, prefix+"document.pdf", nil, http.MethodPost)
	if resp.StatusCode != http.StatusMethodNotAllowed || resp.Header.Get("Allow") != "GET, HEAD" {
		t.Fatalf("POST document.pdf = %d Allow=%q", resp.StatusCode, resp.Header.Get("Allow"))
	}
	for _, path := range []string{
		"other.pdf",
		"document.pdf/extra",
		"pdfjs/does-not-exist.mjs",
		"pdfjs",
	} {
		resp, _ := get(t, client, prefix+path, nil, http.MethodGet)
		if resp.StatusCode != http.StatusNotFound {
			t.Errorf("GET %s = %d, want 404", path, resp.StatusCode)
		}
	}
}

func TestViewerServerRejectsTraversal(t *testing.T) {
	path := writeTestPDF(t, "sample.pdf", minimalPDF("Traversal"))
	server, err := Start(path, Options{})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()

	targets := []string{
		"/t/" + server.token + "/../document.pdf",
		"/t/" + server.token + "/pdfjs/../document.pdf",
		"/t/" + server.token + "/pdfjs/%2e%2e/document.pdf",
		"/t/" + server.token + "/%2e%2e/document.pdf",
		"/t/" + server.token + "/..%2fdocument.pdf",
		"/t/" + server.token + "/pdfjs/%2f..%2fdocument.pdf",
		"/t/" + server.token + "/pdfjs/..\\document.pdf",
		"/t/" + server.token + "/pdfjs/./pdf.min.mjs",
		"/t/" + server.token + "/document.pdf%00.txt",
	}
	for _, target := range targets {
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1"+target, nil)
		req.Host = server.addr
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Errorf("GET %s = %d, want 404", target, rec.Code)
		}
	}
}

func TestViewerServerCloseAndTokenIsolation(t *testing.T) {
	path := writeTestPDF(t, "sample.pdf", minimalPDF("Isolation"))
	first, err := Start(path, Options{})
	if err != nil {
		t.Fatal(err)
	}
	second, err := Start(path, Options{})
	if err != nil {
		_ = first.Close()
		t.Fatal(err)
	}
	if first.token == second.token {
		t.Fatal("two viewer runs reused the same token")
	}
	client := testClient()
	defer client.CloseIdleConnections()

	// Server one rejects server two's token and vice versa.
	for _, tc := range []struct {
		server  *Server
		foreign string
	}{
		{first, second.token},
		{second, first.token},
	} {
		u, _ := url.Parse(tc.server.URL())
		raw := u.Scheme + "://" + u.Host + "/t/" + tc.foreign + "/document.pdf"
		resp, _ := get(t, client, raw, nil, http.MethodGet)
		if resp.StatusCode != http.StatusNotFound {
			t.Fatalf("foreign token = %d, want 404", resp.StatusCode)
		}
	}

	if err := first.Close(); err != nil {
		t.Fatalf("first Close: %v", err)
	}
	if err := first.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	if err := second.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
	// The PDF handle is released with the server, so the file can be removed.
	if err := os.Remove(path); err != nil {
		t.Fatalf("Remove after Close: %v", err)
	}
}

func TestBuildViewerURLOmitsInvalidColors(t *testing.T) {
	raw := buildViewerURL("127.0.0.1:1234", "tok", Options{
		Background: "red; background:url(https://evil.example)",
		Foreground: "#fff",
		Locale:     "fr",
	})
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if u.Query().Get("bg") != "" {
		t.Fatalf("invalid color passed through: %q", u.Query().Get("bg"))
	}
	if u.Query().Get("fg") != "#fff" {
		t.Fatalf("valid color missing: %q", u.Query().Get("fg"))
	}
	if u.Query().Get("theme") != "light" || u.Query().Get("lang") != "en" {
		t.Fatalf("locale/theme defaults = %v", u.Query())
	}
}
