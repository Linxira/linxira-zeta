// SPDX-License-Identifier: Apache-2.0

package pdfviewer

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	viewerCSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
		"style-src 'self'; img-src 'self' blob: data:; font-src 'self' data:; " +
		"connect-src 'self'; worker-src 'self' blob:; object-src 'none'; " +
		"base-uri 'none'; form-action 'none'"
	tokenBytes = 32
)

// Options tune the viewer's initial theme and copy.
type Options struct {
	Dark       bool
	Background string
	Foreground string
	Muted      string
	Accent     string
	Surface    string
	Border     string
	Locale     string
}

// Server serves one registered PDF and the embedded viewer assets from an
// ephemeral loopback listener. Every request must carry the per-run token in
// its path.
type Server struct {
	token     string
	addr      string
	viewerURL string
	path      string
	file      *os.File
	size      int64

	httpServer *http.Server
	done       chan struct{}
	closeOnce  sync.Once
	closeErr   error
}

// Start validates path, opens it for serving, and starts a loopback-only HTTP
// server. The returned server must be closed when the preview closes.
func Start(path string, opts Options) (*Server, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrNotRegular
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	fileInfo, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	meta, err := validateOpenFile(f, fileInfo, path)
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	token, err := randomToken()
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	s := &Server{
		token: token,
		addr:  ln.Addr().String(),
		path:  path,
		file:  f,
		size:  meta.Size,
		done:  make(chan struct{}),
	}
	s.viewerURL = buildViewerURL(s.addr, token, opts)
	s.httpServer = &http.Server{
		Handler:           s,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    32 << 10,
		// Serve errors never carry the token, and keeping the logger silent
		// avoids noisy connection-close lines when a preview block closes.
		ErrorLog: log.New(io.Discard, "", 0),
	}
	go func() {
		defer close(s.done)
		_ = s.httpServer.Serve(ln)
	}()
	return s, nil
}

func randomToken() (string, error) {
	buf := make([]byte, tokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func buildViewerURL(addr, token string, opts Options) string {
	q := url.Values{}
	if opts.Dark {
		q.Set("theme", "dark")
	} else {
		q.Set("theme", "light")
	}
	if isHexColor(opts.Background) {
		q.Set("bg", opts.Background)
	}
	if isHexColor(opts.Foreground) {
		q.Set("fg", opts.Foreground)
	}
	if isHexColor(opts.Muted) {
		q.Set("muted", opts.Muted)
	}
	if isHexColor(opts.Accent) {
		q.Set("accent", opts.Accent)
	}
	if isHexColor(opts.Surface) {
		q.Set("surface", opts.Surface)
	}
	if isHexColor(opts.Border) {
		q.Set("border", opts.Border)
	}
	if opts.Locale == "zh-CN" {
		q.Set("lang", "zh-CN")
	} else {
		q.Set("lang", "en")
	}
	u := url.URL{Scheme: "http", Host: addr, Path: "/t/" + token + "/", RawQuery: q.Encode()}
	return u.String()
}

func isHexColor(value string) bool {
	v := strings.TrimPrefix(strings.TrimSpace(value), "#")
	if len(v) != 3 && len(v) != 4 && len(v) != 6 && len(v) != 8 {
		return false
	}
	for i := 0; i < len(v); i++ {
		c := v[i]
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return false
		}
	}
	return true
}

// URL returns the viewer URL, including the per-run token. Do not log it.
func (s *Server) URL() string {
	if s == nil {
		return ""
	}
	return s.viewerURL
}

// Close stops the loopback server and releases the PDF file handle. It is
// safe to call more than once.
func (s *Server) Close() error {
	if s == nil {
		return nil
	}
	s.closeOnce.Do(func() {
		if s.httpServer != nil {
			if err := s.httpServer.Close(); err != nil {
				s.closeErr = err
			}
		}
		if s.done != nil {
			<-s.done
		}
		if s.file != nil {
			if err := s.file.Close(); err != nil && s.closeErr == nil {
				s.closeErr = err
			}
			s.file = nil
		}
	})
	return s.closeErr
}

// ServeHTTP routes authenticated viewer and PDF requests. Paths outside the
// exact set of viewer assets and the registered PDF are rejected.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store, max-age=0")
	h.Set("Pragma", "no-cache")
	h.Set("Expires", "0")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Content-Security-Policy", viewerCSP)

	if r.Host != s.addr {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	escaped := strings.ToLower(r.URL.EscapedPath())
	if hasTraversal(escaped) {
		http.NotFound(w, r)
		return
	}
	rest, ok := s.route(r.URL.Path)
	if !ok {
		http.NotFound(w, r)
		return
	}
	switch rest {
	case "":
		s.serveAsset(w, r, "viewer.html", "text/html; charset=utf-8")
	case "viewer.js":
		s.serveAsset(w, r, "viewer.js", "text/javascript; charset=utf-8")
	case "viewer.css":
		s.serveAsset(w, r, "viewer.css", "text/css; charset=utf-8")
	case "document.pdf":
		s.servePDF(w, r)
	default:
		if rel, ok := strings.CutPrefix(rest, "pdfjs/"); ok && validAssetPath(rel) {
			s.serveAsset(w, r, "pdfjs/"+rel, assetContentType(rel))
			return
		}
		http.NotFound(w, r)
	}
}

func hasTraversal(escapedPath string) bool {
	if strings.Contains(escapedPath, "..") || strings.ContainsAny(escapedPath, "\\\x00") {
		return true
	}
	for _, token := range []string{"%2e", "%2f", "%5c", "%00"} {
		if strings.Contains(escapedPath, token) {
			return true
		}
	}
	return false
}

// route extracts the asset suffix when the path carries the exact per-run
// token. Token comparison is constant time.
func (s *Server) route(path string) (string, bool) {
	rest, ok := strings.CutPrefix(path, "/t/")
	if !ok {
		return "", false
	}
	slash := strings.IndexByte(rest, '/')
	if slash < 0 {
		return "", false
	}
	token := rest[:slash]
	if subtle.ConstantTimeCompare([]byte(token), []byte(s.token)) != 1 {
		return "", false
	}
	return rest[slash+1:], true
}

func validAssetPath(rel string) bool {
	if rel == "" || strings.HasPrefix(rel, "/") || strings.HasSuffix(rel, "/") {
		return false
	}
	if strings.Contains(rel, "//") || strings.ContainsAny(rel, "\\\x00") {
		return false
	}
	for _, seg := range strings.Split(rel, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return false
		}
	}
	return fs.ValidPath(rel)
}

func (s *Server) serveAsset(w http.ResponseWriter, r *http.Request, name, contentType string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	info, err := fs.Stat(assetsRoot, name)
	if err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}
	f, err := assetsRoot.Open(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", contentType)
	h.Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	_, _ = io.Copy(w, f)
}

func (s *Server) servePDF(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "application/pdf")
	h.Set("Content-Disposition", `inline; filename="document.pdf"`)
	h.Set("Accept-Ranges", "bytes")
	// ServeContent handles HEAD and byte ranges over the registered file.
	sr := io.NewSectionReader(s.file, 0, s.size)
	http.ServeContent(w, r, "document.pdf", time.Time{}, sr)
}

func assetContentType(rel string) string {
	base := filepath.Base(rel)
	switch strings.ToLower(filepath.Ext(base)) {
	case ".mjs", ".js":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".html":
		return "text/html; charset=utf-8"
	case ".json":
		return "application/json"
	case ".ttf":
		return "font/ttf"
	case ".wasm":
		return "application/wasm"
	case ".txt", ".md":
		return "text/plain; charset=utf-8"
	}
	if strings.HasPrefix(base, "LICENSE") || base == "LICENSE" {
		return "text/plain; charset=utf-8"
	}
	return "application/octet-stream"
}
