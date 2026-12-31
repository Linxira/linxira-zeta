// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo/ui"
)

const (
	serveProbeTimeout    = 1500 * time.Millisecond
	serveRequestTimeout  = 5 * time.Second
	serveDiscoveryTTL    = 15 * time.Second
	serveOfflineRetryTTL = 5 * time.Second
	serveMaxBodyBytes    = 8 << 20
)

var errServeOffline = errors.New("zeta server is offline")

type serveRegistration struct {
	PID        int    `json:"pid"`
	WebURL     string `json:"webUrl"`
	StatsURL   string `json:"statsUrl"`
	GatewayURL string `json:"gatewayUrl"`
	Version    string `json:"version"`
	StartedAt  string `json:"startedAt"`
	Cwd        string `json:"cwd"`
	Own        bool   `json:"own"`
}

type serveIdentityPages struct {
	Home     string `json:"home"`
	Resume   string `json:"resume"`
	Team     string `json:"team"`
	Rooms    string `json:"rooms"`
	IM       string `json:"im"`
	Models   string `json:"models"`
	Board    string `json:"board"`
	Plugins  string `json:"plugins"`
	Settings string `json:"settings"`
	Remote   string `json:"remote"`
}

type serveIdentity struct {
	App        string              `json:"app"`
	Version    string              `json:"version"`
	PID        int                 `json:"pid"`
	Hostname   string              `json:"hostname"`
	StartedAt  string              `json:"startedAt"`
	WebURL     string              `json:"webUrl"`
	StatsURL   string              `json:"statsUrl"`
	GatewayURL string              `json:"gatewayUrl"`
	Pages      *serveIdentityPages `json:"pages"`
}

type serveClientState struct {
	mu         sync.Mutex
	baseURL    string
	identity   serveIdentity
	online     bool
	checkedAt  time.Time
	refreshing bool
	lastErr    string
	rev        *ui.Signal[int]
}

var serveClientStates sync.Map // *App -> *serveClientState

func (a *App) serveState() *serveClientState {
	if value, ok := serveClientStates.Load(a); ok {
		return value.(*serveClientState)
	}
	state := &serveClientState{rev: ui.NewSignal(0)}
	actual, _ := serveClientStates.LoadOrStore(a, state)
	return actual.(*serveClientState)
}

func cleanupServeStates(a *App) {
	serveClientStates.Delete(a)
}

func (a *App) serveRevision() *ui.Signal[int] {
	return a.serveState().rev
}

func (a *App) bumpServeRevision() {
	state := a.serveState()
	a.post(func() {
		state.rev.Set(state.rev.Peek() + 1)
	})
}

func configDirName(getenv func(string) string) string {
	raw := strings.TrimSpace(getenv("ZETA_CONFIG_DIR"))
	if raw == "" {
		return ".zeta"
	}
	if filepath.IsAbs(raw) || raw == "." || raw == ".." || strings.ContainsAny(raw, `/\`) {
		return ".zeta"
	}
	return raw
}

func serveRegistryPaths(getenv func(string) string, home string) (registry, owner, instanceDir string) {
	registry = strings.TrimSpace(getenv("ZETA_SERVE_REGISTRY"))
	if registry == "" {
		registry = filepath.Join(home, configDirName(getenv), "serve.json")
	}
	registry = filepath.Clean(registry)
	owner = filepath.Join(filepath.Dir(registry), "serve-owner.json")
	instanceDir = strings.TrimSpace(getenv("ZETA_SERVE_INSTANCE_DIR"))
	if instanceDir == "" {
		instanceDir = filepath.Join(filepath.Dir(registry), "serve")
	}
	return registry, owner, filepath.Clean(instanceDir)
}

func readServeRegistration(path string) (serveRegistration, bool) {
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 || len(data) > 1<<20 {
		return serveRegistration{}, false
	}
	var reg serveRegistration
	if err := json.Unmarshal(data, &reg); err != nil {
		return serveRegistration{}, false
	}
	if reg.PID <= 0 || strings.TrimSpace(reg.WebURL) == "" {
		return serveRegistration{}, false
	}
	return reg, true
}

func serveRegistryCandidates(getenv func(string) string, home string) []serveRegistration {
	registry, owner, instanceDir := serveRegistryPaths(getenv, home)
	var out []serveRegistration
	seen := make(map[string]bool)
	add := func(reg serveRegistration) {
		if reg.PID <= 0 || strings.TrimSpace(reg.WebURL) == "" {
			return
		}
		key := fmt.Sprintf("%d|%s", reg.PID, reg.WebURL)
		if seen[key] {
			return
		}
		seen[key] = true
		out = append(out, reg)
	}
	if reg, ok := readServeRegistration(owner); ok {
		add(reg)
	}
	if reg, ok := readServeRegistration(registry); ok {
		add(reg)
	}
	if entries, err := os.ReadDir(instanceDir); err == nil {
		var names []string
		for _, entry := range entries {
			if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".json") {
				names = append(names, entry.Name())
			}
		}
		sort.Strings(names)
		for _, name := range names {
			if reg, ok := readServeRegistration(filepath.Join(instanceDir, name)); ok && !reg.Own {
				add(reg)
			}
		}
	}
	return out
}

func loopbackBaseURL(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Host == "" {
		return "", false
	}
	host := strings.ToLower(u.Hostname())
	if host != "127.0.0.1" && host != "localhost" && host != "::1" {
		return "", false
	}
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawQuery = ""
	u.Fragment = ""
	return strings.TrimRight(u.String(), "/"), true
}

func loopbackHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout: timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			if _, ok := loopbackBaseURL(req.URL.String()); !ok {
				return errors.New("redirect off loopback")
			}
			return nil
		},
	}
}

func probeServeIdentity(ctx context.Context, base string) (serveIdentity, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/server/identity", nil)
	if err != nil {
		return serveIdentity{}, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := loopbackHTTPClient(serveProbeTimeout).Do(req)
	if err != nil {
		return serveIdentity{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return serveIdentity{}, fmt.Errorf("identity status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return serveIdentity{}, err
	}
	var identity serveIdentity
	if err := json.Unmarshal(body, &identity); err != nil {
		return serveIdentity{}, err
	}
	if identity.App != "zeta" || strings.TrimSpace(identity.Version) == "" || identity.PID <= 0 {
		return serveIdentity{}, errors.New("not a zeta server identity")
	}
	return identity, nil
}

func refreshServeDiscovery(ctx context.Context, a *App) bool {
	state := a.serveState()
	state.mu.Lock()
	if state.refreshing {
		state.mu.Unlock()
		return false
	}
	state.refreshing = true
	state.mu.Unlock()
	defer func() {
		state.mu.Lock()
		state.refreshing = false
		state.mu.Unlock()
	}()
	return doRefreshServeDiscovery(ctx, a)
}

// serveProbeConcurrency bounds the loopback identity fan-out. Discovery used to
// probe registrations one at a time with a 1.5s budget each, so a stale or
// unreachable registration could delay the first serve-backed view by seconds.
const serveProbeConcurrency = 4

type serveProbeHit struct {
	base     string
	identity serveIdentity
}

// probeServeCandidates probes every candidate concurrently and returns the
// first healthy identity. The remaining probes are cancelled once one answers,
// so a healthy serve attaches in milliseconds instead of waiting out every
// stale registration.
func probeServeCandidates(ctx context.Context, candidates []serveRegistration) (serveProbeHit, bool) {
	seen := make(map[string]bool, len(candidates))
	bases := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		base, ok := loopbackBaseURL(candidate.WebURL)
		if !ok || seen[base] {
			continue
		}
		seen[base] = true
		bases = append(bases, base)
	}
	if len(bases) == 0 {
		return serveProbeHit{}, false
	}
	probeCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	hits := make(chan serveProbeHit, 1)
	var wg sync.WaitGroup
	sem := make(chan struct{}, serveProbeConcurrency)
	for _, base := range bases {
		base := base
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-probeCtx.Done():
				return
			}
			reqCtx, reqCancel := context.WithTimeout(probeCtx, serveProbeTimeout)
			identity, err := probeServeIdentity(reqCtx, base)
			reqCancel()
			if err != nil {
				return
			}
			if identity.WebURL != "" {
				if identityBase, ok := loopbackBaseURL(identity.WebURL); ok {
					base = identityBase
				}
			}
			select {
			case hits <- serveProbeHit{base: base, identity: identity}:
				cancel()
			case <-probeCtx.Done():
			}
		}()
	}
	go func() {
		wg.Wait()
		close(hits)
	}()
	hit, ok := <-hits
	return hit, ok
}

func doRefreshServeDiscovery(ctx context.Context, a *App) bool {
	state := a.serveState()
	home, _ := os.UserHomeDir()
	candidates := serveRegistryCandidates(os.Getenv, home)
	foundBase := ""
	var found serveIdentity
	if hit, ok := probeServeCandidates(ctx, candidates); ok {
		foundBase = hit.base
		found = hit.identity
	}

	state.mu.Lock()
	state.checkedAt = time.Now()
	if foundBase != "" {
		state.baseURL = foundBase
		state.identity = found
		state.online = true
		state.lastErr = ""
	} else {
		state.baseURL = ""
		state.online = false
		state.lastErr = "zeta server not found"
	}
	state.mu.Unlock()
	a.bumpServeRevision()
	return foundBase != ""
}

func (a *App) ensureServeDiscovery(force bool) {
	if a == nil {
		return
	}
	state := a.serveState()
	state.mu.Lock()
	if state.refreshing {
		state.mu.Unlock()
		return
	}
	ttl := serveDiscoveryTTL
	if !state.online {
		ttl = serveOfflineRetryTTL
	}
	if !force && !state.checkedAt.IsZero() && time.Since(state.checkedAt) < ttl {
		state.mu.Unlock()
		return
	}
	state.refreshing = true
	state.mu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		doRefreshServeDiscovery(ctx, a)
		state.mu.Lock()
		state.refreshing = false
		state.mu.Unlock()
	}()
}

func (a *App) serveOnline() bool {
	state := a.serveState()
	state.mu.Lock()
	defer state.mu.Unlock()
	return state.online && state.baseURL != ""
}

func (a *App) serveBaseURL() string {
	state := a.serveState()
	state.mu.Lock()
	defer state.mu.Unlock()
	return state.baseURL
}

func (a *App) serveAPIGet(ctx context.Context, path string, out any) error {
	return a.serveAPIRequest(ctx, http.MethodGet, path, nil, out)
}

func (a *App) serveAPIRequest(ctx context.Context, method, path string, payload any, out any) error {
	if a == nil {
		return errServeOffline
	}
	state := a.serveState()
	state.mu.Lock()
	base := state.baseURL
	online := state.online
	checked := state.checkedAt
	state.mu.Unlock()
	if !online || base == "" || time.Since(checked) > serveDiscoveryTTL {
		refreshServeDiscovery(ctx, a)
		state.mu.Lock()
		base = state.baseURL
		online = state.online
		state.mu.Unlock()
	}
	if !online || base == "" {
		return errServeOffline
	}
	base, ok := loopbackBaseURL(base)
	if !ok {
		return errServeOffline
	}
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	var bodyReader io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, bodyReader)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := loopbackHTTPClient(serveRequestTimeout).Do(req)
	if err != nil {
		state.mu.Lock()
		state.online = false
		state.lastErr = err.Error()
		state.mu.Unlock()
		a.bumpServeRevision()
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, serveMaxBodyBytes))
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var payload struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(body, &payload)
		if strings.TrimSpace(payload.Error) != "" {
			return errors.New(payload.Error)
		}
		return fmt.Errorf("zeta server returned %d", resp.StatusCode)
	}
	if out != nil && len(body) > 0 {
		if err := json.Unmarshal(body, out); err != nil {
			return err
		}
	}
	return nil
}
