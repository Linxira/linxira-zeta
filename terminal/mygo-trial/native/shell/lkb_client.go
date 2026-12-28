// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

// KnowledgeBaseView is the block view id for the read-only Linxira Knowledge
// Base (LKB) client. The view never owns a local index, database or schema: it
// only consumes LKB's public HTTP REST contract.
const KnowledgeBaseView = "knowledgebase"

const (
	// LKB_URL selects the LKB server; solo lkb serve listens on loopback by
	// default with auth.mode = "none".
	lkbEnvURL      = "LKB_URL"
	lkbEnvToken    = "LKB_TOKEN"
	lkbEnvAPIToken = "LKB_API_TOKEN"

	lkbDefaultBaseURL = "http://127.0.0.1:7331"

	lkbRequestTimeout    = 10 * time.Second
	lkbMaxResponseBytes  = 4 << 20
	lkbMaxErrorTextRunes = 512
	lkbMaxQueryRunes     = 8192
	lkbPageListLimit     = 100
	lkbMaxPageItems      = 200
	lkbMaxHits           = 200
	lkbMaxCitations      = 200
	lkbMaxDegraded       = 100
	lkbMaxTitleRunes     = 512
	lkbMaxPathRunes      = 1024
	lkbMaxQuoteRunes     = 4000
	lkbMaxAnswerRunes    = 64 << 10
)

// lkbConfig is the env-only client configuration. It is never persisted to
// block metadata, settings, URLs or error values. Token is sent only in the
// Authorization header and is held only by the in-memory HTTP client.
type lkbConfig struct {
	BaseURL string
	Token   string
}

// loadLKBConfig resolves LKB_URL (default loopback) and the optional Bearer
// token from LKB_TOKEN then LKB_API_TOKEN. It never reads user credential
// files.
func loadLKBConfig() lkbConfig {
	base := strings.TrimSpace(os.Getenv(lkbEnvURL))
	if base == "" {
		base = lkbDefaultBaseURL
	}
	token := strings.TrimSpace(os.Getenv(lkbEnvToken))
	if token == "" {
		token = strings.TrimSpace(os.Getenv(lkbEnvAPIToken))
	}
	return lkbConfig{BaseURL: base, Token: token}
}

type lkbErrorKind int

const (
	lkbErrNone lkbErrorKind = iota
	lkbErrConfig
	lkbErrInvalidArgument
	lkbErrNetwork
	lkbErrTimeout
	lkbErrUnauthorized
	lkbErrForbidden
	lkbErrNotFound
	lkbErrConflict
	lkbErrRateLimited
	lkbErrBadRequest
	lkbErrServer
	lkbErrHTTP
	lkbErrInvalidResponse
	lkbErrTooLarge
	lkbErrCapability
	lkbErrQueryEmpty
	lkbErrQueryTooLarge
	lkbErrNotWiki
	lkbErrNoSpaces
)

// lkbError is a bounded, token-free error state. Every field is safe to show
// in the view: server and transport text is redacted and truncated before it
// is stored here.
type lkbError struct {
	Kind       lkbErrorKind
	Status     int
	Code       string
	Message    string
	RequestID  string
	RetryAfter time.Duration
	Missing    string
}

func (e lkbError) isEmpty() bool { return e.Kind == lkbErrNone }

func (e lkbError) Error() string {
	if e.Kind == lkbErrNone {
		return ""
	}
	parts := []string{"lkb error"}
	if e.Status > 0 {
		parts = append(parts, fmt.Sprintf("status=%d", e.Status))
	}
	if e.Code != "" {
		parts = append(parts, "code="+e.Code)
	}
	if e.Message != "" {
		parts = append(parts, e.Message)
	}
	return strings.Join(parts, ": ")
}

// lkbSpace is one entry from GET /api/v1/spaces.
type lkbSpace struct {
	SpaceID string
	Name    string
}

// lkbPageSummary is one entry from GET /api/v1/pages.
type lkbPageSummary struct {
	Slug              string
	Title             string
	Lang              string
	Summary           string
	UpdatedAt         string
	CurrentRevisionID string
	Version           int
}

type lkbPageList struct {
	Pages      []lkbPageSummary
	NextCursor string
}

// lkbPage is the GET /api/v1/pages/{space}/{slug} response used by the
// reader. Only the public fields consumed by the view are kept.
type lkbPage struct {
	Space           string
	Slug            string
	Lang            string
	Title           string
	Summary         string
	Markdown        string
	Author          string
	UpdatedAt       string
	Version         int
	RevisionVersion int
}

type lkbDegraded struct {
	Code       string
	Category   string
	Capability string
	Reason     string
	Impact     string
	Fallback   string
}

type lkbHit struct {
	Title         string
	Path          string
	Quote         string
	DocID         string
	ChunkID       string
	LineStart     int
	LineEnd       int
	Score         float64
	ExactFallback bool
}

type lkbCitation struct {
	DocID     string
	ChunkID   string
	Path      string
	Quote     string
	SourceURL string
	LineStart int
	LineEnd   int
}

type lkbConfidence struct {
	Score   float64
	Band    string
	Basis   []string
	Present bool
}

type lkbAnswer struct {
	Answer           string
	HasAnswer        bool
	Citations        []lkbCitation
	Confidence       lkbConfidence
	Degraded         []lkbDegraded
	KnowledgeAsOf    string
	HasKnowledgeAsOf bool
	Mode             string
}

type lkbSearchResults struct {
	Query         string
	ModeRequested string
	ModeUsed      string
	Lang          string
	KeywordEngine string
	AsOf          string
	Hits          []lkbHit
	Degraded      []lkbDegraded
}

type lkbQueryResult struct {
	Mode            string
	RewrittenQuery  string
	ConversationID  string
	Results         *lkbSearchResults
	Answer          *lkbAnswer
	Degraded        []lkbDegraded
	RequestedAction string
}

type lkbQueryRequest struct {
	Query string
	Space string
	Lang  string
	Mode  string
}

// lkbClient is a read-only LKB REST client. Every request carries a unique
// X-Request-Id; the optional Bearer token travels only in Authorization.
type lkbClient struct {
	base             string
	token            string
	http             *http.Client
	timeout          time.Duration
	maxResponseBytes int64
	requestID        func() string
}

func newLKBClient(cfg lkbConfig) (*lkbClient, *lkbError) {
	return newLKBClientWithHTTP(cfg, &http.Client{
		Timeout: lkbRequestTimeout,
		// Never follow redirects: a redirect could move the Authorization
		// header to another host or hide an unexpected proxy.
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	})
}

func newLKBClientWithHTTP(cfg lkbConfig, hc *http.Client) (*lkbClient, *lkbError) {
	raw := strings.TrimSpace(cfg.BaseURL)
	if raw == "" {
		raw = lkbDefaultBaseURL
	}
	base, err := normalizeLKBBaseURL(raw)
	if err != nil {
		return nil, err
	}
	if hc == nil {
		hc = &http.Client{Timeout: lkbRequestTimeout}
	}
	if hc.Timeout <= 0 {
		hc.Timeout = lkbRequestTimeout
	}
	return &lkbClient{
		base:             base,
		token:            strings.TrimSpace(cfg.Token),
		http:             hc,
		timeout:          lkbRequestTimeout,
		maxResponseBytes: lkbMaxResponseBytes,
		requestID:        newLKBRequestID,
	}, nil
}

// normalizeLKBBaseURL validates an env-supplied base URL without ever echoing
// it back in an error. Credentials, query and fragment are rejected so a
// token can never be smuggled into a URL.
func normalizeLKBBaseURL(raw string) (string, *lkbError) {
	if raw == "" || strings.ContainsAny(raw, " \t\r\n") {
		return "", &lkbError{Kind: lkbErrConfig, Message: "LKB_URL is not a valid http(s) URL"}
	}
	u, err := url.Parse(raw)
	if err != nil || u.Opaque != "" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", &lkbError{Kind: lkbErrConfig, Message: "LKB_URL is not a valid http(s) URL"}
	}
	u.Scheme = strings.ToLower(u.Scheme)
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", &lkbError{Kind: lkbErrConfig, Message: "LKB_URL is not a valid http(s) URL"}
	}
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawPath = ""
	return u.String(), nil
}

var (
	lkbRequestSeq atomic.Uint64
	lkbBearerRE   = regexp.MustCompile(`(?i)\bbearer\s+[A-Za-z0-9._~+/_=-]+`)
	lkbTokenRE    = regexp.MustCompile(`\blkb_[A-Za-z0-9._~+/_=-]+`)
)

func newLKBRequestID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err == nil {
		return "zeta-kb-" + hex.EncodeToString(b[:])
	}
	return fmt.Sprintf("zeta-kb-%d-%d", time.Now().UnixNano(), lkbRequestSeq.Add(1))
}

// sanitizeLKBText removes configured token echoes and bearer/token-shaped
// strings, flattens control characters and bounds the result.
func sanitizeLKBText(raw, token string, maxRunes int) string {
	if token != "" {
		raw = strings.ReplaceAll(raw, token, "[redacted]")
	}
	raw = lkbBearerRE.ReplaceAllString(raw, "Bearer [redacted]")
	raw = lkbTokenRE.ReplaceAllString(raw, "lkb_[redacted]")
	raw = strings.Map(func(r rune) rune {
		switch r {
		case '\n', '\r', '\t':
			return ' '
		}
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, raw)
	raw = strings.Join(strings.Fields(raw), " ")
	return lkbClampRunes(raw, maxRunes)
}

func lkbClampRunes(raw string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(raw) <= maxRunes {
		return raw
	}
	runes := []rune(raw)
	return string(runes[:maxRunes]) + "…"
}

func (c *lkbClient) sanitize(raw string, maxRunes int) string {
	return sanitizeLKBText(raw, c.token, maxRunes)
}

// lkbReadOnlyEndpointAllowed is defense in depth: the HTTP helper refuses any
// method/path outside the read-only LKB surface this view consumes.
func lkbReadOnlyEndpointAllowed(method, apiPath string) bool {
	if strings.ContainsAny(apiPath, "?#") {
		return false
	}
	switch method {
	case http.MethodGet:
		if apiPath == "/openapi.json" || apiPath == "/api/v1/spaces" || apiPath == "/api/v1/pages" {
			return true
		}
		if strings.HasPrefix(apiPath, "/api/v1/pages/") {
			parts := strings.Split(apiPath, "/")
			return len(parts) == 6 && parts[4] != "" && parts[5] != ""
		}
		return false
	case http.MethodPost:
		return apiPath == "/api/v1/query"
	default:
		return false
	}
}

func (c *lkbClient) do(ctx context.Context, method, apiPath string, params url.Values, body []byte) ([]byte, http.Header, string, *lkbError) {
	if !lkbReadOnlyEndpointAllowed(method, apiPath) {
		return nil, nil, "", &lkbError{
			Kind:    lkbErrConfig,
			Message: "blocked non-read-only LKB request",
		}
	}
	reqID := newLKBRequestID()
	if c.requestID != nil {
		reqID = c.requestID()
	}
	target := c.base + apiPath
	if len(params) > 0 {
		target += "?" + params.Encode()
	}
	reqCtx := ctx
	var cancel context.CancelFunc
	if c.timeout > 0 {
		reqCtx, cancel = context.WithTimeout(ctx, c.timeout)
		defer cancel()
	}
	req, err := http.NewRequestWithContext(reqCtx, method, target, bytes.NewReader(body))
	if err != nil {
		return nil, nil, reqID, &lkbError{
			Kind:      lkbErrNetwork,
			Message:   c.sanitize(err.Error(), lkbMaxErrorTextRunes),
			RequestID: reqID,
		}
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Request-Id", reqID)
	if len(body) > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		// The token is never placed in URLs, bodies, logs or error values.
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		kind := lkbErrNetwork
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(reqCtx.Err(), context.DeadlineExceeded) ||
			(errors.As(err, &netErr) && netErr.Timeout()) {
			kind = lkbErrTimeout
		}
		return nil, nil, reqID, &lkbError{
			Kind:      kind,
			Message:   c.sanitize(err.Error(), lkbMaxErrorTextRunes),
			RequestID: reqID,
		}
	}
	defer resp.Body.Close()
	responseID := strings.TrimSpace(resp.Header.Get("X-Request-Id"))
	if responseID != "" {
		requestSafeID := sanitizeLKBText(responseID, c.token, 128)
		if requestSafeID != "" {
			reqID = requestSafeID
		}
	}
	limit := c.maxResponseBytes
	if limit <= 0 {
		limit = lkbMaxResponseBytes
	}
	data, readErr := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if readErr != nil {
		kind := lkbErrNetwork
		var netErr net.Error
		if errors.Is(readErr, context.DeadlineExceeded) || errors.Is(reqCtx.Err(), context.DeadlineExceeded) ||
			(errors.As(readErr, &netErr) && netErr.Timeout()) {
			kind = lkbErrTimeout
		}
		return nil, resp.Header, reqID, &lkbError{
			Kind:      kind,
			Message:   c.sanitize(readErr.Error(), lkbMaxErrorTextRunes),
			RequestID: reqID,
		}
	}
	if int64(len(data)) > limit {
		return nil, resp.Header, reqID, &lkbError{
			Kind:      lkbErrTooLarge,
			RequestID: reqID,
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, resp.Header, reqID, c.statusError(resp.StatusCode, resp.Header, data, reqID)
	}
	return data, resp.Header, reqID, nil
}

func (c *lkbClient) statusError(status int, header http.Header, data []byte, reqID string) *lkbError {
	code := ""
	message := ""
	var payload map[string]any
	if len(data) > 0 && json.Unmarshal(data, &payload) == nil {
		if s, ok := payload["error"].(string); ok {
			code = s
		}
		if code == "" {
			if s, ok := payload["code"].(string); ok {
				code = s
			}
		}
		if s, ok := payload["message"].(string); ok {
			message = s
		}
	}
	code = c.sanitize(code, 64)
	message = c.sanitize(message, lkbMaxErrorTextRunes)
	if message == "" {
		if code != "" {
			message = code
		} else {
			message = lkbClampRunes(http.StatusText(status), lkbMaxErrorTextRunes)
		}
	}
	kind := lkbErrHTTP
	switch {
	case status == http.StatusBadRequest || status == http.StatusUnprocessableEntity:
		kind = lkbErrBadRequest
	case status == http.StatusUnauthorized:
		kind = lkbErrUnauthorized
	case status == http.StatusPaymentRequired || status == http.StatusForbidden:
		kind = lkbErrForbidden
	case status == http.StatusNotFound:
		kind = lkbErrNotFound
	case status == http.StatusConflict:
		kind = lkbErrConflict
	case status == http.StatusTooManyRequests:
		kind = lkbErrRateLimited
	case status >= 500:
		kind = lkbErrServer
	}
	return &lkbError{
		Kind:       kind,
		Status:     status,
		Code:       code,
		Message:    message,
		RequestID:  reqID,
		RetryAfter: parseRetryAfter(header.Get("Retry-After")),
	}
}

func parseRetryAfter(raw string) time.Duration {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if seconds, err := strconv.Atoi(raw); err == nil {
		if seconds < 0 {
			return 0
		}
		if seconds > 24*60*60 {
			seconds = 24 * 60 * 60
		}
		return time.Duration(seconds) * time.Second
	}
	if when, err := http.ParseTime(raw); err == nil {
		if d := time.Until(when); d > 0 {
			if d > 24*time.Hour {
				return 24 * time.Hour
			}
			return d
		}
	}
	return 0
}

func (c *lkbClient) invalidResponse(reqID string) *lkbError {
	return &lkbError{Kind: lkbErrInvalidResponse, RequestID: reqID}
}

func decodeLKBObject(data []byte, reqID string, c *lkbClient) (map[string]any, *lkbError) {
	var root map[string]any
	if len(data) == 0 || json.Unmarshal(data, &root) != nil || root == nil {
		return nil, c.invalidResponse(reqID)
	}
	return root, nil
}

func lkbStringValue(m map[string]any, key string) string {
	value, _ := m[key].(string)
	return value
}

func lkbIntValue(m map[string]any, key string) int {
	switch v := m[key].(type) {
	case float64:
		return int(v)
	case int:
		return v
	case json.Number:
		n, _ := v.Int64()
		return int(n)
	default:
		return 0
	}
}

func lkbFloatValue(m map[string]any, key string) float64 {
	switch v := m[key].(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case json.Number:
		n, _ := v.Float64()
		return n
	default:
		return 0
	}
}

func lkbBoolValue(m map[string]any, key string) bool {
	value, _ := m[key].(bool)
	return value
}

func lkbObjectSlice(m map[string]any, key string) []any {
	if raw, ok := m[key]; ok {
		if items, ok := raw.([]any); ok {
			return items
		}
	}
	return nil
}

// probe checks GET /openapi.json for the exact read endpoints this view uses.
// Missing capabilities fail closed instead of falling back to a local index.
func (c *lkbClient) probe(ctx context.Context) *lkbError {
	var required = []struct {
		path   string
		method string
	}{
		{"/api/v1/query", http.MethodPost},
		{"/api/v1/pages", http.MethodGet},
		{"/api/v1/pages/{space}/{slug}", http.MethodGet},
		{"/api/v1/spaces", http.MethodGet},
	}
	data, _, reqID, lerr := c.do(ctx, http.MethodGet, "/openapi.json", nil, nil)
	if lerr != nil {
		return lerr
	}
	root, lerr := decodeLKBObject(data, reqID, c)
	if lerr != nil {
		return lerr
	}
	paths, pathsOK := root["paths"].(map[string]any)
	var missing []string
	if !pathsOK && root["paths"] != nil {
		return c.invalidResponse(reqID)
	}
	for _, item := range required {
		if !pathsOK {
			missing = append(missing, item.method+" "+item.path)
			continue
		}
		entry, exists := paths[item.path]
		entryMap, isMap := entry.(map[string]any)
		if !exists || !isMap || len(entryMap) == 0 || !lkbOpenAPIMethodPresent(entryMap, item.method) {
			missing = append(missing, item.method+" "+item.path)
		}
	}
	if len(missing) > 0 {
		missingText := strings.Join(missing, ", ")
		return &lkbError{
			Kind:      lkbErrCapability,
			Missing:   missingText,
			Message:   missingText,
			RequestID: reqID,
		}
	}
	return nil
}

func lkbOpenAPIMethodPresent(methods map[string]any, want string) bool {
	for key := range methods {
		if strings.EqualFold(key, want) {
			return true
		}
	}
	return false
}

// listSpaces reads GET /api/v1/spaces.
func (c *lkbClient) listSpaces(ctx context.Context) ([]lkbSpace, *lkbError) {
	data, _, reqID, lerr := c.do(ctx, http.MethodGet, "/api/v1/spaces", nil, nil)
	if lerr != nil {
		return nil, lerr
	}
	root, lerr := decodeLKBObject(data, reqID, c)
	if lerr != nil {
		return nil, lerr
	}
	raw, exists := root["spaces"]
	if !exists {
		return nil, c.invalidResponse(reqID)
	}
	items, ok := raw.([]any)
	if !ok {
		return nil, c.invalidResponse(reqID)
	}
	spaces := make([]lkbSpace, 0, len(items))
	for _, item := range items {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		id := strings.TrimSpace(lkbStringValue(m, "space_id"))
		if id == "" {
			continue
		}
		name := strings.TrimSpace(lkbStringValue(m, "name"))
		if name == "" {
			name = id
		}
		spaces = append(spaces, lkbSpace{
			SpaceID: id,
			Name:    lkbClampRunes(name, lkbMaxTitleRunes),
		})
	}
	return spaces, nil
}

// listPages reads GET /api/v1/pages?space&lang&q&limit&cursor.
func (c *lkbClient) listPages(ctx context.Context, space, lang, query, cursor string, limit int) (lkbPageList, *lkbError) {
	if limit <= 0 {
		limit = lkbPageListLimit
	}
	if limit > 200 {
		limit = 200
	}
	params := url.Values{}
	params.Set("limit", strconv.Itoa(limit))
	if s := strings.TrimSpace(space); s != "" {
		if !validLKBSegment(s) {
			return lkbPageList{}, &lkbError{Kind: lkbErrInvalidArgument}
		}
		params.Set("space", s)
	}
	if s := strings.TrimSpace(lang); s != "" {
		if !validLKBSegment(s) {
			return lkbPageList{}, &lkbError{Kind: lkbErrInvalidArgument}
		}
		params.Set("lang", s)
	}
	if s := strings.TrimSpace(query); s != "" {
		params.Set("q", s)
	}
	if s := strings.TrimSpace(cursor); s != "" {
		params.Set("cursor", s)
	}
	data, _, reqID, lerr := c.do(ctx, http.MethodGet, "/api/v1/pages", params, nil)
	if lerr != nil {
		return lkbPageList{}, lerr
	}
	root, lerr := decodeLKBObject(data, reqID, c)
	if lerr != nil {
		return lkbPageList{}, lerr
	}
	raw, exists := root["pages"]
	if !exists {
		return lkbPageList{}, c.invalidResponse(reqID)
	}
	items, ok := raw.([]any)
	if !ok {
		return lkbPageList{}, c.invalidResponse(reqID)
	}
	result := lkbPageList{
		Pages:      make([]lkbPageSummary, 0, min(len(items), lkbMaxPageItems)),
		NextCursor: strings.TrimSpace(lkbStringValue(root, "next_cursor")),
	}
	for _, item := range items {
		if len(result.Pages) >= lkbMaxPageItems {
			break
		}
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		slug := strings.TrimSpace(lkbStringValue(m, "slug"))
		if slug == "" {
			continue
		}
		pageLang := strings.TrimSpace(lkbStringValue(m, "lang"))
		if pageLang == "" {
			pageLang = strings.TrimSpace(lang)
		}
		title := strings.TrimSpace(lkbStringValue(m, "title"))
		if title == "" {
			title = slug
		}
		result.Pages = append(result.Pages, lkbPageSummary{
			Slug:              slug,
			Title:             lkbClampRunes(title, lkbMaxTitleRunes),
			Lang:              pageLang,
			Summary:           lkbClampRunes(strings.TrimSpace(lkbStringValue(m, "summary")), lkbMaxQuoteRunes),
			UpdatedAt:         strings.TrimSpace(lkbStringValue(m, "updated_at")),
			CurrentRevisionID: strings.TrimSpace(lkbStringValue(m, "current_revision_id")),
			Version:           lkbIntValue(m, "version"),
		})
	}
	return result, nil
}

func validLKBSegment(segment string) bool {
	if segment == "" || len(segment) > 200 || segment == "." || segment == ".." {
		return false
	}
	for _, r := range segment {
		if r == '/' || r == '\\' || r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

// getPage reads GET /api/v1/pages/{space}/{slug}?lang=.
func (c *lkbClient) getPage(ctx context.Context, space, slug, lang string) (lkbPage, *lkbError) {
	space = strings.TrimSpace(space)
	slug = strings.TrimSpace(slug)
	lang = strings.TrimSpace(lang)
	if !validLKBSegment(space) || !validLKBSegment(slug) || (lang != "" && !validLKBSegment(lang)) {
		return lkbPage{}, &lkbError{Kind: lkbErrInvalidArgument}
	}
	apiPath := "/api/v1/pages/" + url.PathEscape(space) + "/" + url.PathEscape(slug)
	params := url.Values{}
	if lang != "" {
		params.Set("lang", lang)
	}
	data, _, reqID, lerr := c.do(ctx, http.MethodGet, apiPath, params, nil)
	if lerr != nil {
		return lkbPage{}, lerr
	}
	root, lerr := decodeLKBObject(data, reqID, c)
	if lerr != nil {
		return lkbPage{}, lerr
	}
	markdown, ok := root["markdown"].(string)
	if !ok {
		return lkbPage{}, c.invalidResponse(reqID)
	}
	title := strings.TrimSpace(lkbStringValue(root, "title"))
	if title == "" {
		title = slug
	}
	page := lkbPage{
		Space:           strings.TrimSpace(lkbStringValue(root, "space")),
		Slug:            strings.TrimSpace(lkbStringValue(root, "slug")),
		Lang:            strings.TrimSpace(lkbStringValue(root, "lang")),
		Title:           lkbClampRunes(title, lkbMaxTitleRunes),
		Summary:         lkbClampRunes(strings.TrimSpace(lkbStringValue(root, "summary")), lkbMaxQuoteRunes),
		Markdown:        markdown,
		Author:          strings.TrimSpace(lkbStringValue(root, "author")),
		UpdatedAt:       strings.TrimSpace(lkbStringValue(root, "updated_at")),
		Version:         lkbIntValue(root, "version"),
		RevisionVersion: lkbIntValue(root, "revision_version"),
	}
	if page.Space == "" {
		page.Space = space
	}
	if page.Slug == "" {
		page.Slug = slug
	}
	if page.Lang == "" {
		page.Lang = lang
	}
	return page, nil
}

// query posts the unified query contract POST /api/v1/query. Only mode
// search/answer/both and the user-visible query text are sent; optional empty
// space/lang fields are omitted so LKB can resolve its own defaults. LKB's
// /api/v1/query request does not accept external_session_id (binding it is a
// separate kb.write endpoint), so this read-only client sends none.
func (c *lkbClient) query(ctx context.Context, req lkbQueryRequest) (lkbQueryResult, *lkbError) {
	query := strings.TrimSpace(req.Query)
	if query == "" {
		return lkbQueryResult{}, &lkbError{Kind: lkbErrQueryEmpty}
	}
	if utf8.RuneCountInString(query) > lkbMaxQueryRunes {
		return lkbQueryResult{}, &lkbError{Kind: lkbErrQueryTooLarge}
	}
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		mode = "both"
	}
	if mode != "search" && mode != "answer" && mode != "both" {
		return lkbQueryResult{}, &lkbError{Kind: lkbErrInvalidArgument}
	}
	payload := struct {
		Query string `json:"query"`
		Space string `json:"space,omitempty"`
		Lang  string `json:"lang,omitempty"`
		Mode  string `json:"mode"`
	}{
		Query: query,
		Space: strings.TrimSpace(req.Space),
		Lang:  strings.TrimSpace(req.Lang),
		Mode:  mode,
	}
	if payload.Space != "" && !validLKBSegment(payload.Space) {
		return lkbQueryResult{}, &lkbError{Kind: lkbErrInvalidArgument}
	}
	if payload.Lang != "" && !validLKBSegment(payload.Lang) {
		return lkbQueryResult{}, &lkbError{Kind: lkbErrInvalidArgument}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return lkbQueryResult{}, &lkbError{Kind: lkbErrInvalidArgument}
	}
	data, _, reqID, lerr := c.do(ctx, http.MethodPost, "/api/v1/query", nil, body)
	if lerr != nil {
		return lkbQueryResult{}, lerr
	}
	root, lerr := decodeLKBObject(data, reqID, c)
	if lerr != nil {
		return lkbQueryResult{}, lerr
	}
	result := lkbQueryResult{
		Mode:            strings.TrimSpace(lkbStringValue(root, "mode")),
		RewrittenQuery:  strings.TrimSpace(lkbStringValue(root, "rewritten_query")),
		ConversationID:  strings.TrimSpace(lkbStringValue(root, "conversation_id")),
		RequestedAction: mode,
	}
	if result.Mode == "" {
		result.Mode = mode
	}
	result.Degraded = append(result.Degraded, c.parseDegraded(root["degraded"])...)

	if raw, ok := root["results"]; ok && raw != nil {
		if m, ok := raw.(map[string]any); ok {
			search := &lkbSearchResults{
				Query:         lkbClampRunes(strings.TrimSpace(lkbStringValue(m, "query")), lkbMaxQueryRunes),
				ModeRequested: strings.TrimSpace(lkbStringValue(m, "mode_requested")),
				ModeUsed:      strings.TrimSpace(lkbStringValue(m, "mode_used")),
				Lang:          strings.TrimSpace(lkbStringValue(m, "lang")),
				KeywordEngine: strings.TrimSpace(lkbStringValue(m, "keyword_engine")),
				AsOf:          strings.TrimSpace(lkbStringValue(m, "as_of")),
				Degraded:      c.parseDegraded(m["degraded"]),
			}
			for _, item := range lkbObjectSlice(m, "hits") {
				if len(search.Hits) >= lkbMaxHits {
					break
				}
				hm, ok := item.(map[string]any)
				if !ok {
					continue
				}
				hit := lkbHit{
					Title:         lkbClampRunes(strings.TrimSpace(lkbStringValue(hm, "title")), lkbMaxTitleRunes),
					Path:          lkbClampRunes(strings.TrimSpace(lkbStringValue(hm, "path")), lkbMaxPathRunes),
					Quote:         lkbClampRunes(lkbStringValue(hm, "quote"), lkbMaxQuoteRunes),
					DocID:         strings.TrimSpace(lkbStringValue(hm, "doc_id")),
					ChunkID:       strings.TrimSpace(lkbStringValue(hm, "chunk_id")),
					LineStart:     lkbIntValue(hm, "line_start"),
					LineEnd:       lkbIntValue(hm, "line_end"),
					Score:         lkbFloatValue(hm, "score"),
					ExactFallback: lkbBoolValue(hm, "exact_fallback"),
				}
				if hit.Title == "" {
					hit.Title = hit.Path
				}
				search.Hits = append(search.Hits, hit)
			}
			result.Results = search
			result.Degraded = mergeLKBDegraded(result.Degraded, search.Degraded)
		}
	}
	if raw, ok := root["answer"]; ok && raw != nil {
		if m, ok := raw.(map[string]any); ok {
			answer := &lkbAnswer{
				Mode: strings.TrimSpace(lkbStringValue(m, "mode")),
			}
			if text, ok := m["answer"].(string); ok {
				answer.Answer = lkbClampRunes(text, lkbMaxAnswerRunes)
				answer.HasAnswer = strings.TrimSpace(text) != ""
			}
			if knowledge, ok := m["knowledge_as_of"].(string); ok && strings.TrimSpace(knowledge) != "" {
				answer.KnowledgeAsOf = strings.TrimSpace(knowledge)
				answer.HasKnowledgeAsOf = true
			}
			for _, item := range lkbObjectSlice(m, "citations") {
				if len(answer.Citations) >= lkbMaxCitations {
					break
				}
				cm, ok := item.(map[string]any)
				if !ok {
					continue
				}
				citation := lkbCitation{
					DocID:     strings.TrimSpace(lkbStringValue(cm, "doc_id")),
					ChunkID:   strings.TrimSpace(lkbStringValue(cm, "chunk_id")),
					Path:      lkbClampRunes(strings.TrimSpace(lkbStringValue(cm, "path")), lkbMaxPathRunes),
					Quote:     lkbClampRunes(lkbStringValue(cm, "quote"), lkbMaxQuoteRunes),
					SourceURL: strings.TrimSpace(lkbStringValue(cm, "source_url")),
					LineStart: lkbIntValue(cm, "line_start"),
					LineEnd:   lkbIntValue(cm, "line_end"),
				}
				answer.Citations = append(answer.Citations, citation)
			}
			if confidence, ok := m["confidence"].(map[string]any); ok {
				_, hasScore := confidence["score"]
				_, hasBand := confidence["band"]
				_, hasBasis := confidence["basis"]
				if hasScore || hasBand || hasBasis {
					answer.Confidence = lkbConfidence{
						Score:   lkbFloatValue(confidence, "score"),
						Band:    strings.TrimSpace(lkbStringValue(confidence, "band")),
						Present: true,
					}
					for _, basis := range lkbObjectSlice(confidence, "basis") {
						if s, ok := basis.(string); ok && strings.TrimSpace(s) != "" {
							answer.Confidence.Basis = append(answer.Confidence.Basis, lkbClampRunes(strings.TrimSpace(s), 256))
						}
					}
				}
			}
			answer.Degraded = c.parseDegraded(m["degraded"])
			result.Answer = answer
			result.Degraded = mergeLKBDegraded(result.Degraded, answer.Degraded)
		}
	}
	return result, nil
}

func (c *lkbClient) parseDegraded(raw any) []lkbDegraded {
	items, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := make([]lkbDegraded, 0, min(len(items), lkbMaxDegraded))
	for _, item := range items {
		if len(out) >= lkbMaxDegraded {
			break
		}
		switch v := item.(type) {
		case string:
			code := strings.TrimSpace(v)
			if code != "" {
				out = append(out, lkbDegraded{Code: lkbClampRunes(code, 128)})
			}
		case map[string]any:
			entry := lkbDegraded{
				Code:       lkbClampRunes(strings.TrimSpace(lkbStringValue(v, "code")), 128),
				Category:   strings.TrimSpace(lkbStringValue(v, "category")),
				Capability: strings.TrimSpace(lkbStringValue(v, "capability")),
				Reason:     strings.TrimSpace(lkbStringValue(v, "reason")),
				Impact:     lkbClampRunes(strings.TrimSpace(lkbStringValue(v, "impact")), lkbMaxErrorTextRunes),
				Fallback:   lkbClampRunes(strings.TrimSpace(lkbStringValue(v, "fallback")), lkbMaxErrorTextRunes),
			}
			if entry.Code == "" && entry.Impact == "" && entry.Capability == "" {
				continue
			}
			out = append(out, entry)
		}
	}
	return out
}

func mergeLKBDegraded(base []lkbDegraded, extra []lkbDegraded) []lkbDegraded {
	if len(extra) == 0 {
		return base
	}
	seen := make(map[string]struct{}, len(base)+len(extra))
	out := make([]lkbDegraded, 0, len(base)+len(extra))
	for _, list := range [][]lkbDegraded{base, extra} {
		for _, item := range list {
			key := item.Code + "\x00" + item.Capability + "\x00" + item.Impact
			if _, exists := seen[key]; exists {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, item)
		}
	}
	return out
}

// lkbPageRefFromPath maps LKB's wiki document path (wiki/{space}/{lang}/{slug}.md)
// back to a page API reference. Non-wiki import paths are not page references.
func lkbPageRefFromPath(raw string) (space, lang, slug string, ok bool) {
	path := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	path = strings.TrimLeft(path, "/")
	if !strings.HasPrefix(path, "wiki/") {
		return "", "", "", false
	}
	parts := strings.Split(strings.TrimPrefix(path, "wiki/"), "/")
	if len(parts) != 3 {
		return "", "", "", false
	}
	space, lang, file := parts[0], parts[1], parts[2]
	if !validLKBSegment(space) || !validLKBSegment(lang) || !strings.HasSuffix(file, ".md") {
		return "", "", "", false
	}
	slug = strings.TrimSuffix(file, ".md")
	if !validLKBSegment(slug) {
		return "", "", "", false
	}
	return space, lang, slug, true
}
