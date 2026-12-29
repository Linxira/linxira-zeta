// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"math"
	"net"
	"reflect"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// Direct SSH connections use the existing Wave backend mechanism: profiles
// are keywords under connections.json (ssh:hostname, ssh:user, ssh:port,
// ssh:identityfile, display:order) and terminal blocks point at the canonical
// Wave connection name through their `connection` meta. MyGo never implements
// a second SSH stack, never stores passwords or key contents, and never reads
// an identity file; it only passes the path string through connections.json.
const (
	sshConnMutationTimeout = 10 * time.Second
	sshConnConnectTimeout  = 75 * time.Second
	sshConnLoadTimeout     = 8 * time.Second
	sshConnListTimeout     = 5 * time.Second
)

// sshConnProfile is one direct SSH connection shown in the manager and the
// Ctrl+G connection selector. Configured profiles come from connections.json;
// OpenSSH profiles are host aliases reported by the backend's connlist RPC and
// stay read-only because MyGo never rewrites the user's ssh config.
type sshConnProfile struct {
	Name          string
	Host          string
	User          string
	Port          string
	IdentityFile  string
	IdentityFiles []string
	Order         string
	Hidden        bool
	OpenSSH       bool
	Status        string
	StatusError   string
	Raw           map[string]any
}

// sshConnFormState drives the add/edit dialog. The zero value is closed;
// Editing names the profile being changed and is empty when adding one.
type sshConnFormState struct {
	Open    bool
	Editing string
}

// sshConnDraft is the editable form content before validation.
type sshConnDraft struct {
	Name         string
	Host         string
	User         string
	Port         string
	IdentityFile string
	Order        string
}

func sshConnProfileEqual(a, b sshConnProfile) bool {
	return a.Name == b.Name &&
		a.Host == b.Host &&
		a.User == b.User &&
		a.Port == b.Port &&
		a.IdentityFile == b.IdentityFile &&
		slices.Equal(a.IdentityFiles, b.IdentityFiles) &&
		a.Order == b.Order &&
		a.Hidden == b.Hidden &&
		a.OpenSSH == b.OpenSSH &&
		a.Status == b.Status &&
		a.StatusError == b.StatusError &&
		reflect.DeepEqual(a.Raw, b.Raw)
}

func sshConnProfilesEqual(a, b []sshConnProfile) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !sshConnProfileEqual(a[i], b[i]) {
			return false
		}
	}
	return true
}

func sshConnStringsEqual(a, b []string) bool {
	return slices.Equal(a, b)
}

func connStatusListEqual(a, b []wavesrv.ConnStatus) bool {
	return slices.Equal(a, b)
}

// validSSHConnName mirrors Wave's remote.ParseOpts host portion so every
// profile name the UI writes can be resolved by the backend's SSH stack. The
// host part starts with an alphanumeric and uses letters, numbers, dot and
// dash; ports and users live in their own keyword fields.
func validSSHConnName(name string) bool {
	if name == "" || len(name) > 100 || name == "local" {
		return false
	}
	for i, r := range name {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case (r == '.' || r == '-') && i > 0:
		default:
			return false
		}
	}
	return true
}

// validSSHConnHost accepts a host name or IP address for ssh:hostname. It is
// dialed by the backend, never passed through a shell, but whitespace,
// control characters and option-looking leading dashes are still rejected.
func validSSHConnHost(host string) bool {
	if host == "" || len(host) > 255 || strings.HasPrefix(host, "-") {
		return false
	}
	for _, r := range host {
		if r <= 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

// sshConnOrderValue parses display:order leniently; missing or malformed
// values sort with the default (0) group.
func sshConnOrderValue(raw map[string]any) float64 {
	if raw == nil {
		return 0
	}
	switch v := raw["display:order"].(type) {
	case float64:
		if !math.IsNaN(v) && !math.IsInf(v, 0) {
			return v
		}
	case float32:
		f := float64(v)
		if !math.IsNaN(f) && !math.IsInf(f, 0) {
			return f
		}
	case int:
		return float64(v)
	case int64:
		return float64(v)
	case json.Number:
		if f, err := v.Float64(); err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) {
			return f
		}
	case string:
		if f, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) {
			return f
		}
	}
	return 0
}

// normalizeSSHConnDraft trims and validates one direct SSH profile. When
// requireName is true (add) the connection name must be a backend-safe alias;
// edit keeps an existing connections.json key fixed even if the key predates
// the stricter validation. The returned key is empty on success, otherwise it
// names the field error for the form.
func normalizeSSHConnDraft(d sshConnDraft, requireName bool) (sshConnDraft, i18n.Key) {
	d.Name = strings.TrimSpace(d.Name)
	d.Host = strings.TrimSpace(d.Host)
	d.User = strings.TrimSpace(d.User)
	d.Port = strings.TrimSpace(d.Port)
	d.IdentityFile = strings.TrimSpace(d.IdentityFile)
	d.Order = strings.TrimSpace(d.Order)
	if requireName && !validSSHConnName(d.Name) {
		return d, i18n.SSHConnInvalidName
	}
	if d.Name == "" {
		return d, i18n.SSHConnInvalidName
	}
	if !validSSHConnHost(d.Host) {
		return d, i18n.SSHConnInvalidHost
	}
	if d.User != "" && !validRemoteHostToken(d.User, 100) {
		return d, i18n.SSHConnInvalidUser
	}
	if d.Port != "" {
		port, err := strconv.Atoi(d.Port)
		if err != nil || port < 1 || port > 65535 {
			return d, i18n.SSHConnInvalidPort
		}
		d.Port = strconv.Itoa(port)
	}
	if !validRemoteHostPath(d.IdentityFile) {
		return d, i18n.SSHConnInvalidPath
	}
	if d.Order != "" {
		order, err := strconv.ParseFloat(d.Order, 64)
		if err != nil || math.IsNaN(order) || math.IsInf(order, 0) || math.Abs(order) > 1e6 {
			return d, i18n.SSHConnInvalidOrder
		}
		d.Order = strconv.FormatFloat(order, 'f', -1, 64)
	}
	return d, ""
}

// sshConnConfigPayload builds the exact `setconnectionsconfig` metamaptype
// for one profile. Non-empty fields are set; a field that existed in raw and
// is now empty is sent as nil so the backend deletes that keyword. Unrelated
// keywords in raw (themes, wsh settings) are left untouched. Passwords and
// secret fields are never read or written.
func sshConnConfigPayload(d sshConnDraft, raw map[string]any) map[string]any {
	meta := map[string]any{}
	setOrDelete := func(key, value string) {
		if value != "" {
			meta[key] = value
			return
		}
		if _, existed := raw[key]; existed {
			meta[key] = nil
		}
	}
	meta["ssh:hostname"] = d.Host
	setOrDelete("ssh:user", d.User)
	setOrDelete("ssh:port", d.Port)

	existingIDs := sshConnConfigStringList(raw, "ssh:identityfile")
	if d.IdentityFile != "" {
		// Keep a legacy multi-key list untouched when the first path did not
		// change; otherwise the form owns one identity path.
		if len(existingIDs) <= 1 || existingIDs[0] != d.IdentityFile {
			meta["ssh:identityfile"] = []string{d.IdentityFile}
		}
	} else if len(existingIDs) > 0 {
		meta["ssh:identityfile"] = nil
	}

	if d.Order != "" {
		if order, err := strconv.ParseFloat(d.Order, 64); err == nil && !math.IsNaN(order) && !math.IsInf(order, 0) {
			meta["display:order"] = order
		}
	} else if _, existed := raw["display:order"]; existed {
		meta["display:order"] = nil
	}
	return meta
}

// sshConnRemovePayload clears every known connections.json keyword for the
// profile. The backend removes the connection entry once it becomes empty, so
// the profile disappears from getfullconfig/connlist without touching ssh
// config or key files.
func sshConnRemovePayload(raw map[string]any) map[string]any {
	meta := map[string]any{}
	for key := range raw {
		if strings.TrimSpace(key) == "" {
			continue
		}
		meta[key] = nil
	}
	for _, key := range []string{"ssh:hostname", "ssh:user", "ssh:port", "ssh:identityfile", "display:order"} {
		if _, ok := meta[key]; !ok {
			meta[key] = nil
		}
	}
	return meta
}

func sshConnConfigString(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	switch v := m[key].(type) {
	case string:
		return strings.TrimSpace(v)
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case float32:
		return strconv.FormatFloat(float64(v), 'f', -1, 64)
	case int:
		return strconv.Itoa(v)
	case int64:
		return strconv.FormatInt(v, 10)
	case json.Number:
		return strings.TrimSpace(v.String())
	}
	return ""
}

func sshConnConfigStringList(m map[string]any, key string) []string {
	if m == nil {
		return nil
	}
	switch v := m[key].(type) {
	case []string:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if trimmed := strings.TrimSpace(item); trimmed != "" {
				out = append(out, trimmed)
			}
		}
		return out
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if text, ok := item.(string); ok {
				if trimmed := strings.TrimSpace(text); trimmed != "" {
					out = append(out, trimmed)
				}
			}
		}
		return out
	case string:
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return []string{trimmed}
		}
	}
	return nil
}

func sshConnConfigBool(m map[string]any, key string) bool {
	if m == nil {
		return false
	}
	v, ok := m[key].(bool)
	return ok && v
}

func cloneStringAnyMap(m map[string]any) map[string]any {
	if m == nil {
		return nil
	}
	out := make(map[string]any, len(m))
	for key, val := range m {
		out[key] = val
	}
	return out
}

func sshConnIsExcludedName(name string) bool {
	name = strings.TrimSpace(name)
	return name == "" || name == "local" || strings.HasPrefix(name, "local:") || strings.HasPrefix(name, "wsl://")
}

func sshConnFirstNonEmpty(values ...string) string {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

// buildSSHConnProfiles merges configured connections.json profiles with the
// backend's connlist names (OpenSSH config hosts and known SSH connections)
// and connstatus results. Configured profiles sort by display:order then name;
// OpenSSH-only hosts follow sorted by name.
func buildSSHConnProfiles(connections map[string]map[string]any, discovered []string, statuses []wavesrv.ConnStatus) []sshConnProfile {
	statusByName := make(map[string]wavesrv.ConnStatus, len(statuses))
	for _, status := range statuses {
		if name := strings.TrimSpace(status.Connection); name != "" {
			statusByName[name] = status
		}
	}
	seen := make(map[string]bool, len(connections))
	configured := make([]sshConnProfile, 0, len(connections))
	for rawName, cfg := range connections {
		name := strings.TrimSpace(rawName)
		if sshConnIsExcludedName(name) {
			continue
		}
		seen[name] = true
		profile := sshConnProfile{
			Name:   name,
			Raw:    cloneStringAnyMap(cfg),
			Hidden: sshConnConfigBool(cfg, "display:hidden"),
			Host:   sshConnConfigString(cfg, "ssh:hostname"),
			User:   sshConnConfigString(cfg, "ssh:user"),
			Port:   sshConnConfigString(cfg, "ssh:port"),
			Order:  sshConnConfigString(cfg, "display:order"),
		}
		profile.IdentityFiles = sshConnConfigStringList(cfg, "ssh:identityfile")
		if len(profile.IdentityFiles) > 0 {
			profile.IdentityFile = profile.IdentityFiles[0]
		}
		if status, ok := statusByName[name]; ok {
			profile.Status = strings.TrimSpace(status.Status)
			profile.StatusError = sshConnFirstNonEmpty(status.Error, status.WshError)
		}
		configured = append(configured, profile)
	}
	sort.SliceStable(configured, func(i, j int) bool {
		oi := sshConnOrderValue(configured[i].Raw)
		oj := sshConnOrderValue(configured[j].Raw)
		if oi != oj {
			return oi < oj
		}
		return configured[i].Name < configured[j].Name
	})
	out := configured
	seenDiscovered := make(map[string]bool)
	var extra []sshConnProfile
	for _, rawName := range discovered {
		name := strings.TrimSpace(rawName)
		if sshConnIsExcludedName(name) || seen[name] || seenDiscovered[name] {
			continue
		}
		seenDiscovered[name] = true
		profile := sshConnProfile{Name: name, OpenSSH: true}
		if status, ok := statusByName[name]; ok {
			profile.Status = strings.TrimSpace(status.Status)
			profile.StatusError = sshConnFirstNonEmpty(status.Error, status.WshError)
		}
		extra = append(extra, profile)
	}
	sort.SliceStable(extra, func(i, j int) bool { return extra[i].Name < extra[j].Name })
	out = append(out, extra...)
	return out
}

func (a *App) sshConnProfileMetaText(profile sshConnProfile) string {
	if profile.OpenSSH {
		return a.t(i18n.SSHConnOpenSSHConfig)
	}
	summary := sshConnTargetSummary(profile)
	if summary == "" {
		return a.t(i18n.SSHConnAliasOnly)
	}
	if profile.Hidden {
		return summary + " · " + a.t(i18n.SSHConnHidden)
	}
	return summary
}

func sshConnTargetSummary(profile sshConnProfile) string {
	target := strings.TrimSpace(profile.Host)
	if target == "" {
		return ""
	}
	if profile.Port != "" {
		if strings.Contains(target, ":") && !strings.HasPrefix(target, "[") {
			target = net.JoinHostPort(target, profile.Port)
		} else {
			target = target + ":" + profile.Port
		}
	}
	if profile.User != "" {
		target = profile.User + "@" + target
	}
	return target
}

func (a *App) sshConnStatusText(profile sshConnProfile) (string, theme.Tone) {
	if profile.StatusError != "" {
		return a.tf(i18n.SSHConnStatusErrorFormat, profile.StatusError), theme.ToneError
	}
	switch strings.ToLower(profile.Status) {
	case "connected":
		return a.t(i18n.SSHConnStatusConnected), theme.ToneSuccess
	case "connecting":
		return a.t(i18n.SSHConnStatusConnecting), theme.ToneWarning
	case "disconnected":
		return a.t(i18n.SSHConnStatusDisconnected), theme.ToneMuted
	case "error":
		return a.t(i18n.SSHConnStatusError), theme.ToneError
	}
	return "", theme.ToneMuted
}

// storeSSHConnectionsCache replaces the cached connections map with the fresh
// getfullconfig reply so terminal options and the selector see the same data.
func (a *App) storeSSHConnectionsCache(rpc *wavesrv.RPC, settings map[string]any, connections map[string]map[string]any) {
	state := a.termConfigState()
	state.mu.Lock()
	state.loaded = true
	state.attemptedRPC = rpc
	state.lastRPC = rpc
	state.lastFetch = time.Now()
	if settings != nil {
		state.settings = settings
	}
	state.connections = connections
	state.mu.Unlock()
}

// mergeCachedConnections applies one saved payload to the cached connections
// map immediately (so the selector and manager reflect the save before the
// config watcher's next event arrives).
func (a *App) mergeCachedConnections(name string, meta map[string]any) {
	name = strings.TrimSpace(name)
	if name == "" {
		return
	}
	state := a.termConfigState()
	state.mu.Lock()
	if state.connections == nil {
		state.connections = make(map[string]map[string]any)
	}
	next := make(map[string]any, len(state.connections[name])+len(meta))
	for key, val := range state.connections[name] {
		next[key] = val
	}
	for key, val := range meta {
		if val == nil {
			delete(next, key)
		} else {
			next[key] = val
		}
	}
	if len(next) == 0 {
		delete(state.connections, name)
	} else {
		state.connections[name] = next
	}
	state.mu.Unlock()
}

func (a *App) rebuildSSHConnProfiles() {
	if a.sshConnProfiles == nil {
		return
	}
	_, connections := a.termConfigSnapshot()
	var discovered []string
	if a.sshConnDiscovered != nil {
		discovered = a.sshConnDiscovered.Peek()
	}
	var statuses []wavesrv.ConnStatus
	if a.sshConnStatusList != nil {
		statuses = a.sshConnStatusList.Peek()
	}
	a.sshConnProfiles.Set(buildSSHConnProfiles(connections, discovered, statuses))
}

// loadSSHConnections fetches connections.json, connlist and connstatus for the
// manager. The profile list error is fatal to the dialog; connlist/connstatus
// failures are shown as a non-fatal hint so configured profiles stay usable.
func (a *App) loadSSHConnections() {
	if a.sshConnLoading == nil || a.sshConnProfiles == nil || a.sshConnError == nil {
		return
	}
	if a.sshConnLoading.Get() {
		return
	}
	a.sshConnLoading.Set(true)
	a.sshConnError.Set("")
	rpc := a.rpcClient()
	if rpc == nil {
		a.sshConnLoading.Set(false)
		a.sshConnError.Set(a.tf(i18n.SSHConnUnavailable, a.t(i18n.SSHConnBackendUnavailable)))
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), sshConnLoadTimeout)
		defer cancel()
		var reply termConfigReply
		configErr := rpc.Call(ctx, "getfullconfig", nil, &reply)
		discovered, listErr := rpc.ConnList(ctx)
		statuses, statusErr := rpc.ConnStatus(ctx)
		if statusErr != nil {
			statuses = nil
		}
		a.post(func() {
			if a.sshConnLoading == nil {
				return
			}
			a.sshConnLoading.Set(false)
			if configErr != nil {
				a.sshConnError.Set(a.tf(i18n.SSHConnUnavailable, configErr.Error()))
				return
			}
			connections := reply.Connections
			if connections == nil {
				connections = map[string]map[string]any{}
			}
			if listErr != nil {
				if a.sshConnListErr != nil {
					a.sshConnListErr.Set(a.tf(i18n.SSHConnListUnavailable, listErr.Error()))
				}
				if a.sshConnDiscovered != nil {
					discovered = a.sshConnDiscovered.Peek()
				}
			} else if a.sshConnListErr != nil {
				a.sshConnListErr.Set("")
			}
			a.storeSSHConnectionsCache(rpc, reply.Settings, connections)
			if a.sshConnDiscovered != nil {
				a.sshConnDiscovered.Set(discovered)
			}
			if a.sshConnStatusList != nil {
				a.sshConnStatusList.Set(statuses)
			}
			a.sshConnError.Set("")
			a.rebuildSSHConnProfiles()
			a.applyTermConfig()
		})
	}()
}

// loadSSHConnList refreshes OpenSSH config hosts and statuses for the Ctrl+G
// selector without blocking on connections.json (the selector already reads
// its configured choices from the term config cache).
func (a *App) loadSSHConnList() {
	if a.sshConnProfiles == nil {
		return
	}
	rpc := a.rpcClient()
	if rpc == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), sshConnListTimeout)
		defer cancel()
		discovered, listErr := rpc.ConnList(ctx)
		statuses, statusErr := rpc.ConnStatus(ctx)
		if statusErr != nil {
			statuses = nil
		}
		a.post(func() {
			if a.sshConnProfiles == nil {
				return
			}
			if listErr != nil {
				if a.sshConnListErr != nil {
					a.sshConnListErr.Set(a.tf(i18n.SSHConnListUnavailable, listErr.Error()))
				}
				return
			}
			if a.sshConnListErr != nil {
				a.sshConnListErr.Set("")
			}
			if a.sshConnDiscovered != nil {
				a.sshConnDiscovered.Set(discovered)
			}
			if a.sshConnStatusList != nil && statuses != nil {
				a.sshConnStatusList.Set(statuses)
			}
			a.rebuildSSHConnProfiles()
		})
	}()
}

// openSSHConnectionsManager opens the direct SSH profile manager.
func (a *App) openSSHConnectionsManager() {
	if a.sshConnOpen == nil {
		return
	}
	if a.sshConnActionErr != nil {
		a.sshConnActionErr.Set("")
	}
	if a.sshConnForm != nil {
		a.sshConnForm.Set(sshConnFormState{})
	}
	a.sshConnEditRaw = nil
	a.sshConnOpen.Set(true)
	a.loadSSHConnections()
}

func (a *App) openSSHConnAddForm() {
	if a.sshConnForm == nil {
		return
	}
	a.sshConnName.Set("")
	a.sshConnHost.Set("")
	a.sshConnUser.Set("")
	a.sshConnPort.Set("")
	a.sshConnIdentity.Set("")
	a.sshConnOrder.Set("")
	a.sshConnFormError.Set("")
	a.sshConnEditRaw = nil
	a.sshConnForm.Set(sshConnFormState{Open: true})
}

func (a *App) openSSHConnEditForm(profile sshConnProfile) {
	if a.sshConnForm == nil {
		return
	}
	a.sshConnName.Set(profile.Name)
	a.sshConnHost.Set(profile.Host)
	a.sshConnUser.Set(profile.User)
	a.sshConnPort.Set(profile.Port)
	a.sshConnIdentity.Set(profile.IdentityFile)
	a.sshConnOrder.Set(profile.Order)
	a.sshConnFormError.Set("")
	a.sshConnEditRaw = cloneStringAnyMap(profile.Raw)
	a.sshConnForm.Set(sshConnFormState{Open: true, Editing: profile.Name})
}

func (a *App) submitSSHConnForm() {
	if a.sshConnForm == nil || a.sshConnMutating == nil {
		return
	}
	form := a.sshConnForm.Peek()
	if !form.Open || a.sshConnMutating.Get() {
		return
	}
	editing := strings.TrimSpace(form.Editing)
	draft, fieldErr := normalizeSSHConnDraft(sshConnDraft{
		Name:         a.sshConnName.Get(),
		Host:         a.sshConnHost.Get(),
		User:         a.sshConnUser.Get(),
		Port:         a.sshConnPort.Get(),
		IdentityFile: a.sshConnIdentity.Get(),
		Order:        a.sshConnOrder.Get(),
	}, editing == "")
	if editing != "" {
		draft.Name = editing
	}
	if fieldErr != "" {
		a.sshConnFormError.Set(a.t(fieldErr))
		return
	}
	if editing == "" {
		for _, profile := range a.sshConnProfiles.Peek() {
			if !profile.OpenSSH && profile.Name == draft.Name {
				a.sshConnFormError.Set(a.tf(i18n.SSHConnDuplicateName, draft.Name))
				return
			}
		}
		if _, connections := a.termConfigSnapshot(); connections != nil {
			if _, exists := connections[draft.Name]; exists {
				a.sshConnFormError.Set(a.tf(i18n.SSHConnDuplicateName, draft.Name))
				return
			}
		}
	}
	raw := a.sshConnEditRaw
	if editing == "" {
		raw = nil
	}
	payload := sshConnConfigPayload(draft, raw)
	rpc := a.rpcClient()
	if rpc == nil {
		a.sshConnFormError.Set(a.tf(i18n.SSHConnMutationFailed, a.t(i18n.SSHConnBackendUnavailable)))
		return
	}
	host := draft.Name
	connectAfter := editing == ""
	a.sshConnFormError.Set("")
	a.sshConnMutating.Set(true)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), sshConnMutationTimeout)
		defer cancel()
		err := rpc.SetConnectionsConfig(ctx, host, payload)
		a.post(func() {
			if a.sshConnMutating == nil {
				return
			}
			a.sshConnMutating.Set(false)
			if err != nil {
				if a.sshConnFormError != nil {
					a.sshConnFormError.Set(a.tf(i18n.SSHConnMutationFailed, err.Error()))
				}
				return
			}
			a.mergeCachedConnections(host, payload)
			a.sshConnForm.Set(sshConnFormState{})
			a.sshConnEditRaw = nil
			a.rebuildSSHConnProfiles()
			if connectAfter {
				a.connectSSHProfile(sshConnProfile{Name: host})
			}
		})
	}()
}

func (a *App) removeSSHConnProfile(profile sshConnProfile) {
	name := strings.TrimSpace(profile.Name)
	if name == "" || a.sshConnRemoveErr == nil || a.sshConnMutating == nil || a.sshConnMutating.Get() {
		return
	}
	rpc := a.rpcClient()
	if rpc == nil {
		a.sshConnRemoveErr.Set(a.tf(i18n.SSHConnMutationFailed, a.t(i18n.SSHConnBackendUnavailable)))
		return
	}
	payload := sshConnRemovePayload(profile.Raw)
	a.sshConnRemoveErr.Set("")
	a.sshConnMutating.Set(true)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), sshConnMutationTimeout)
		defer cancel()
		err := rpc.SetConnectionsConfig(ctx, name, payload)
		a.post(func() {
			if a.sshConnMutating == nil {
				return
			}
			a.sshConnMutating.Set(false)
			if err != nil {
				if a.sshConnRemoveErr != nil {
					a.sshConnRemoveErr.Set(a.tf(i18n.SSHConnMutationFailed, err.Error()))
				}
				return
			}
			a.mergeCachedConnections(name, payload)
			if a.sshConnRemove != nil {
				a.sshConnRemove.Set("")
			}
			a.sshConnPendingRemove = sshConnProfile{}
			a.rebuildSSHConnProfiles()
		})
	}()
}

// sshConnTerminalBlockMeta opens a plain interactive shell block on a direct
// SSH connection. Wavesrv starts the remote shell for controller "shell" once
// ConnEnsure has established the connection; unlike Zetacode Remote SSH this
// is a normal SSH terminal, not a managed local tunnel running the CLI.
func (a *App) sshConnTerminalBlockMeta(name string) map[string]any {
	return map[string]any{
		"view":       "term",
		"controller": "shell",
		"connection": name,
		"title":      a.tf(i18n.SSHConnBlockTitleFormat, name),
	}
}

// connectSSHProfile ensures the SSH connection is live and opens a terminal
// block on it. Errors stay visible in the manager dialog (or the error banner
// when the dialog was dismissed while connecting).
func (a *App) connectSSHProfile(profile sshConnProfile) {
	name := strings.TrimSpace(profile.Name)
	if name == "" || a.sshConnBusy == nil || a.sshConnMutating == nil {
		return
	}
	if a.sshConnMutating.Get() || a.sshConnBusy.Get() != "" {
		return
	}
	snap := a.currentSnapshot()
	if snap == nil || snap.TabID == "" {
		if a.sshConnActionErr != nil {
			a.sshConnActionErr.Set(a.tf(i18n.SSHConnConnectFailed, a.t(i18n.SSHConnWorkspaceUnavailable)))
		}
		return
	}
	rpc := a.rpcClient()
	if rpc == nil {
		if a.sshConnActionErr != nil {
			a.sshConnActionErr.Set(a.tf(i18n.SSHConnConnectFailed, a.t(i18n.SSHConnBackendUnavailable)))
		}
		return
	}
	tabID := snap.TabID
	meta := a.sshConnTerminalBlockMeta(name)
	if a.sshConnActionErr != nil {
		a.sshConnActionErr.Set("")
	}
	a.sshConnBusy.Set(name)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), sshConnConnectTimeout)
		defer cancel()
		err := rpc.ConnEnsure(ctx, name, "")
		if err == nil {
			_, err = rpc.CreateBlock(ctx, tabID, map[string]any{"meta": meta}, "", "")
		}
		a.post(func() {
			if a.sshConnBusy != nil {
				a.sshConnBusy.Set("")
			}
			if err != nil {
				msg := a.tf(i18n.SSHConnConnectFailed, err.Error())
				if a.sshConnActionErr != nil {
					a.sshConnActionErr.Set(msg)
				}
				if a.sshConnOpen == nil || !a.sshConnOpen.Peek() {
					if a.Error != nil {
						a.Error.Set(msg)
					}
				}
				return
			}
			if a.sshConnOpen != nil {
				a.sshConnOpen.Set(false)
			}
			a.requestRefresh()
		})
	}()
}

func (a *App) renderSSHConnectionsDialog() {
	if a.sshConnOpen == nil {
		return
	}
	ui.Dialog(a.sshConnOpen, func(panel ui.Element) {
		panel.Style(
			s.Width(s.Px(620)), s.MaxWidth(s.Percent(92)), s.MaxHeight(s.Px(620)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.SSHConnTitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Icon(widgets.Icons.Terminal).Style(s.Width(theme.IconMD), s.Height(theme.IconMD))
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
				ui.Text(a.t(i18n.SSHConnTitle)).Style(
					s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
				)
				ui.Text(a.t(i18n.SSHConnHint)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			})
			ui.Button(a.t(i18n.CommonClose)).OnClick(func() { a.sshConnOpen.Set(false) })
		})
		ui.Dynamic(func() {
			if a.sshConnLoading != nil && a.sshConnLoading.Get() {
				ui.Text(a.t(i18n.SSHConnLoading)).Style(s.FontSize(theme.FontSM), muted)
				return
			}
			if errText := strings.TrimSpace(a.sshConnError.Get()); errText != "" {
				ui.Text(errText).Style(s.FontSize(theme.FontSM), s.TextColor(s.Palette.Danger))
				ui.Button(a.t(i18n.SSHConnRetry)).OnClick(a.loadSSHConnections)
				return
			}
			if len(a.sshConnProfiles.Get()) == 0 {
				ui.Text(a.t(i18n.SSHConnEmpty)).Style(s.FontSize(theme.FontSM), muted)
			}
		})
		ui.ScrollView().Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
			ui.Dynamic(func() {
				if a.sshConnLoading != nil && a.sshConnLoading.Get() {
					return
				}
				if strings.TrimSpace(a.sshConnError.Get()) != "" {
					return
				}
				_ = a.sshConnBusy.Get()
				profiles := a.sshConnProfiles.Get()
				if len(profiles) == 0 {
					return
				}
				ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch)).Children(func() {
					for _, entry := range profiles {
						profile := entry
						busy := a.sshConnBusy != nil && a.sshConnBusy.Get() == profile.Name
						ui.Row().Style(
							s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
							s.Gap(theme.SpaceSM), s.Padding(theme.SpaceXS, 0),
						).Children(func() {
							label := profile.Name
							if busy {
								label = a.tf(i18n.SSHConnConnectingFormat, profile.Name)
							}
							ui.ButtonBase().Label(label).Disabled(busy).
								OnClick(func() { a.connectSSHProfile(profile) }).
								Children(func() { ui.Text(label) })
							ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
								ui.Text(a.sshConnProfileMetaText(profile)).Style(
									s.FontSize(theme.FontSM), muted, s.SingleLine(true),
								)
								if statusText, tone := a.sshConnStatusText(profile); statusText != "" {
									ui.Text(statusText).Style(
										s.FontSize(theme.FontXS), s.TextColor(theme.ToneText(tone)), s.SingleLine(true),
									)
								}
							})
							if !profile.OpenSSH {
								ui.Button(a.t(i18n.SSHConnEdit)).Label(a.tf(i18n.SSHConnEditProfileFormat, profile.Name)).
									OnClick(func() { a.openSSHConnEditForm(profile) })
								ui.Button(a.t(i18n.SSHConnRemove)).Label(a.tf(i18n.SSHConnRemoveProfileFormat, profile.Name)).
									OnClick(func() {
										if a.sshConnRemoveErr != nil {
											a.sshConnRemoveErr.Set("")
										}
										a.sshConnPendingRemove = profile
										if a.sshConnRemove != nil {
											a.sshConnRemove.Set(profile.Name)
										}
									})
							}
						})
					}
				})
			})
		})
		ui.Dynamic(func() {
			if errText := strings.TrimSpace(a.sshConnActionErr.Get()); errText != "" {
				ui.Text(errText).Style(s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true))
			}
			if hint := strings.TrimSpace(a.sshConnListErr.Get()); hint != "" {
				ui.Text(hint).Style(s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true))
			}
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Justify(s.End), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(a.t(i18n.SSHConnStoredHint)).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.Grow(1),
			)
			widgets.PrimaryButton(a.t(i18n.SSHConnAddProfile), a.openSSHConnAddForm)
		})
	})
	a.renderSSHConnForm()
	a.renderSSHConnRemoveDialog()
}

func (a *App) renderSSHConnForm() {
	if a.sshConnForm == nil {
		return
	}
	ui.DialogFor(a.sshConnForm, func(form sshConnFormState, panel ui.Element) {
		panel.Style(
			s.Width(s.Px(500)), s.MaxWidth(s.Percent(92)), s.MaxHeight(s.Percent(92)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.SSHConnTitle))
		title := a.t(i18n.SSHConnFormAddTitle)
		if form.Editing != "" {
			title = a.tf(i18n.SSHConnFormEditTitleFormat, form.Editing)
		}
		ui.Text(title).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true))
		ui.Text(a.t(i18n.SSHConnFormHint)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		mutating := func() bool {
			return a.sshConnMutating != nil && a.sshConnMutating.Get()
		}
		cancel := func() {
			if mutating() {
				return
			}
			a.sshConnForm.Set(sshConnFormState{})
			a.sshConnEditRaw = nil
		}
		submit := func() { a.submitSSHConnForm() }
		escape := func(k ui.TextKey) bool {
			if k.Key == ui.KeyEscape && k.Mods == 0 {
				if mutating() {
					return true
				}
				cancel()
				return true
			}
			return false
		}
		nameInput := ui.TextInput(a.sshConnName).MaxLength(100).OnSubmit(submit).OnTextKey(escape)
		nameInput.ReadOnly(form.Editing != "")
		nameInput.Label(a.t(i18n.SSHConnNameLabel)).AutoFocus()
		remoteSSHField(a.t(i18n.SSHConnNameLabel), nameInput.Element)
		remoteSSHField(a.t(i18n.SSHConnHostLabel),
			ui.TextInput(a.sshConnHost).MaxLength(255).OnSubmit(submit).OnTextKey(escape).
				Label(a.t(i18n.SSHConnHostLabel)).Placeholder(a.t(i18n.SSHConnHostPlaceholder)))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.End), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				remoteSSHField(a.t(i18n.SSHConnUserLabel),
					ui.TextInput(a.sshConnUser).MaxLength(100).OnSubmit(submit).OnTextKey(escape).
						Label(a.t(i18n.SSHConnUserLabel)))
			})
			ui.Column().Style(s.Width(s.Px(120))).Children(func() {
				remoteSSHField(a.t(i18n.SSHConnPortLabel),
					ui.TextInput(a.sshConnPort).MaxLength(5).OnSubmit(submit).OnTextKey(escape).
						Label(a.t(i18n.SSHConnPortLabel)))
			})
		})
		remoteSSHField(a.t(i18n.SSHConnIdentityLabel),
			ui.TextInput(a.sshConnIdentity).MaxLength(4096).OnSubmit(submit).OnTextKey(escape).
				Label(a.t(i18n.SSHConnIdentityLabel)).Placeholder(a.t(i18n.SSHConnIdentityPlaceholder)))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.End), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Column().Style(s.Width(s.Px(180))).Children(func() {
				remoteSSHField(a.t(i18n.SSHConnOrderLabel),
					ui.TextInput(a.sshConnOrder).MaxLength(12).OnSubmit(submit).OnTextKey(escape).
						Label(a.t(i18n.SSHConnOrderLabel)).Placeholder(a.t(i18n.SSHConnOrderPlaceholder)))
			})
		})
		ui.Text(func() string { return a.sshConnFormError.Get() }).Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Justify(s.End),
			s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.ButtonBase().Label(a.t(i18n.CommonCancel)).OnClick(cancel).Disabled(mutating()).
				Children(func() { ui.Text(a.t(i18n.CommonCancel)) })
			ui.Dynamic(func() {
				label := a.t(i18n.CommonSave)
				if mutating() {
					label = a.t(i18n.CommonSaving)
				}
				widgets.PrimaryButton(label, submit).Disabled(mutating())
			})
		})
	})
}

func (a *App) renderSSHConnRemoveDialog() {
	if a.sshConnRemove == nil {
		return
	}
	ui.DialogFor(a.sshConnRemove, func(name string, panel ui.Element) {
		panel.Style(
			s.Width(s.Px(440)), s.MaxWidth(s.Percent(92)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.SSHConnRemoveTitle))
		ui.Text(a.t(i18n.SSHConnRemoveTitle)).Style(
			s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
		)
		ui.Text(a.tf(i18n.SSHConnRemoveConfirmFormat, name)).Style(
			s.FontSize(theme.FontSM), s.Wrap(true),
		)
		ui.Dynamic(func() {
			errText := strings.TrimSpace(a.sshConnRemoveErr.Get())
			if errText == "" {
				return
			}
			ui.Text(errText).Style(s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true))
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Justify(s.End),
			s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.ButtonBase().Label(a.t(i18n.CommonCancel)).Disabled(a.sshConnMutating.Get).
				OnClick(func() {
					if a.sshConnRemoveErr != nil {
						a.sshConnRemoveErr.Set("")
					}
					a.sshConnPendingRemove = sshConnProfile{}
					a.sshConnRemove.Set("")
				}).
				Children(func() { ui.Text(a.t(i18n.CommonCancel)) })
			ui.ButtonBase().Label(a.t(i18n.SSHConnRemoveAction)).Disabled(a.sshConnMutating.Get).
				OnClick(func() { a.removeSSHConnProfile(a.sshConnPendingRemove) }).
				Children(func() { ui.Text(a.t(i18n.SSHConnRemoveAction)) })
		})
	})
}
