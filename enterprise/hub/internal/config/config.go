// Package config loads and validates zeta-hub configuration.
//
// Configuration never contains provider credentials. The only secret it may
// reference is the private gateway token, preferably through the environment
// or a 0600 file. Errors and diagnostics must always print redacted values.
package config

import (
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Duration is a time.Duration decoded from a YAML string such as "30s".
type Duration time.Duration

// UnmarshalYAML implements yaml.Unmarshaler. Durations require an explicit
// unit so a bare number can never be misread as nanoseconds.
func (d *Duration) UnmarshalYAML(node *yaml.Node) error {
	var raw string
	if err := node.Decode(&raw); err != nil {
		return fmt.Errorf("duration must be a string such as \"30s\"")
	}
	parsed, err := time.ParseDuration(raw)
	if err != nil {
		return fmt.Errorf("invalid duration %q: %w", raw, err)
	}
	*d = Duration(parsed)
	return nil
}

// Std returns the standard library duration.
func (d Duration) Std() time.Duration { return time.Duration(d) }

// Config is the complete hub configuration surface.
type Config struct {
	Server    Server    `yaml:"server"`
	Database  Database  `yaml:"database"`
	Upstream  Upstream  `yaml:"upstream"`
	Auth      Auth      `yaml:"auth"`
	Quota     Quota     `yaml:"quota"`
	Metering  Metering  `yaml:"metering"`
	Retention Retention `yaml:"retention"`
	Logging   Logging   `yaml:"logging"`
}

type Server struct {
	Bind              string   `yaml:"bind"`
	AdminBind         string   `yaml:"admin_bind"`
	PublicURL         string   `yaml:"public_url"`
	ReadHeaderTimeout Duration `yaml:"read_header_timeout"`
	IdleTimeout       Duration `yaml:"idle_timeout"`
	ShutdownTimeout   Duration `yaml:"shutdown_timeout"`
	MaxHeaderBytes    int      `yaml:"max_header_bytes"`
	MaxInflight       int      `yaml:"max_inflight"`
	MaxInflightPerKey int      `yaml:"max_inflight_per_key"`
	TrustProxyHeaders bool     `yaml:"trust_proxy_headers"`
	TLS               TLS      `yaml:"tls"`
	// AdminToken is reserved for the Stage 2 admin API. Foundations expose no
	// admin HTTP routes beyond health, readiness, and metrics.
	AdminToken string `yaml:"admin_token,omitempty"`
}

type TLS struct {
	CertFile string `yaml:"cert_file"`
	KeyFile  string `yaml:"key_file"`
}

type Database struct {
	URL              string   `yaml:"url"`
	MaxConns         int32    `yaml:"max_conns"`
	MinConns         int32    `yaml:"min_conns"`
	ConnectTimeout   Duration `yaml:"connect_timeout"`
	StatementTimeout Duration `yaml:"statement_timeout"`
}

type Upstream struct {
	GatewayURL            string   `yaml:"gateway_url"`
	GatewayToken          string   `yaml:"gateway_token"`
	GatewayTokenFile      string   `yaml:"gateway_token_file"`
	AllowNoAuth           bool     `yaml:"allow_no_auth"`
	CatalogTTL            Duration `yaml:"catalog_ttl"`
	CatalogStaleAfter     Duration `yaml:"catalog_stale_after"`
	ResponseHeaderTimeout Duration `yaml:"response_header_timeout"`
	IdleConnTimeout       Duration `yaml:"idle_conn_timeout"`
	MaxIdleConnsPerHost   int      `yaml:"max_idle_conns_per_host"`
}

type Auth struct {
	DefaultKeyTTL Duration `yaml:"default_key_ttl"`
}

type Quota struct {
	Defaults QuotaDefaults `yaml:"defaults"`
}

type QuotaDefaults struct {
	Org  QuotaDefault `yaml:"org"`
	Team QuotaDefault `yaml:"team"`
}

type QuotaDefault struct {
	Period   string `yaml:"period"`
	Tokens   *int64 `yaml:"tokens"`
	Requests *int64 `yaml:"requests"`
}

type Metering struct {
	Enabled              bool  `yaml:"enabled"`
	StoreClientInstallID bool  `yaml:"store_client_install_id"`
	StoreHostname        bool  `yaml:"store_hostname"`
	MaxBodyBytes         int64 `yaml:"max_body_bytes"`
	MaxResponseScanBytes int64 `yaml:"max_response_scan_bytes"`
}

type Retention struct {
	UsageEventsDays   int `yaml:"usage_events_days"`
	AuditEventsDays   int `yaml:"audit_events_days"`
	RequestLedgerDays int `yaml:"request_ledger_days"`
}

type Logging struct {
	Level  string `yaml:"level"`
	Format string `yaml:"format"`
}

// Defaults returns the documented defaults from the design, matching
// deploy/zeta-hub.example.yml.
func Defaults() *Config {
	return &Config{
		Server: Server{
			Bind:              "0.0.0.0:8080",
			AdminBind:         "127.0.0.1:9090",
			ReadHeaderTimeout: Duration(10 * time.Second),
			IdleTimeout:       Duration(255 * time.Second),
			ShutdownTimeout:   Duration(125 * time.Second),
			MaxHeaderBytes:    65536,
			MaxInflight:       256,
			MaxInflightPerKey: 4,
		},
		Database: Database{
			MaxConns:         20,
			MinConns:         2,
			ConnectTimeout:   Duration(5 * time.Second),
			StatementTimeout: Duration(30 * time.Second),
		},
		Upstream: Upstream{
			GatewayURL:            "http://127.0.0.1:4000",
			CatalogTTL:            Duration(5 * time.Minute),
			CatalogStaleAfter:     Duration(15 * time.Minute),
			ResponseHeaderTimeout: Duration(120 * time.Second),
			IdleConnTimeout:       Duration(90 * time.Second),
			MaxIdleConnsPerHost:   100,
		},
		Auth: Auth{DefaultKeyTTL: Duration(2160 * time.Hour)},
		Quota: Quota{Defaults: QuotaDefaults{
			Org:  QuotaDefault{Period: "month", Tokens: new(int64(10_000_000)), Requests: new(int64(100_000))},
			Team: QuotaDefault{Period: "month", Tokens: new(int64(1_000_000)), Requests: new(int64(10_000))},
		}},
		Metering: Metering{
			Enabled:              true,
			StoreClientInstallID: true,
			StoreHostname:        false,
			MaxBodyBytes:         16 << 20,
			MaxResponseScanBytes: 8 << 20,
		},
		Retention: Retention{UsageEventsDays: 400, AuditEventsDays: 730, RequestLedgerDays: 30},
		Logging:   Logging{Level: "info", Format: "json"},
	}
}

// SearchPaths lists the default config search order.
func SearchPaths() []string {
	paths := []string{"zeta-hub.yml"}
	if xdg := os.Getenv("XDG_CONFIG_HOME"); xdg != "" {
		paths = append(paths, filepath.Join(xdg, "zeta-hub", "config.yml"))
	} else if home, err := os.UserHomeDir(); err == nil {
		paths = append(paths, filepath.Join(home, ".config", "zeta-hub", "config.yml"))
	}
	paths = append(paths, filepath.Join(string(filepath.Separator), "etc", "zeta-hub", "config.yml"))
	return paths
}

// Load reads configuration. An empty explicitPath enables the documented
// search order. The returned string is the file actually used ("" for pure
// defaults). Unknown YAML keys are rejected so provider credentials can never
// be pasted into hub config.
func Load(explicitPath string) (*Config, string, error) {
	cfg := Defaults()

	resolved := explicitPath
	if resolved == "" {
		resolved = os.Getenv("ZETA_HUB_CONFIG")
	}
	if resolved == "" {
		for _, candidate := range SearchPaths() {
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				resolved = candidate
				break
			}
		}
	}

	if resolved != "" {
		if err := decodeFile(resolved, cfg); err != nil {
			return nil, "", err
		}
	}

	applyEnv(cfg)
	return cfg, resolved, nil
}

func decodeFile(path string, cfg *Config) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("read config %s: %w", path, err)
	}
	defer f.Close()

	dec := yaml.NewDecoder(f)
	dec.KnownFields(true)
	if err := dec.Decode(cfg); err != nil {
		return fmt.Errorf("parse config %s: %w", path, err)
	}
	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		return fmt.Errorf("parse config %s: expected a single YAML document", path)
	}
	return nil
}

var envRef = regexp.MustCompile(`\$\{([A-Za-z_][A-Za-z0-9_]*)\}`)

func expandEnv(s string) string {
	return envRef.ReplaceAllStringFunc(s, func(match string) string {
		name := strings.TrimSuffix(strings.TrimPrefix(match, "${"), "}")
		return os.Getenv(name)
	})
}

func applyEnv(cfg *Config) {
	cfg.Database.URL = expandEnv(cfg.Database.URL)
	cfg.Upstream.GatewayURL = expandEnv(cfg.Upstream.GatewayURL)
	cfg.Upstream.GatewayToken = expandEnv(cfg.Upstream.GatewayToken)
	cfg.Upstream.GatewayTokenFile = expandEnv(cfg.Upstream.GatewayTokenFile)
	cfg.Server.AdminToken = expandEnv(cfg.Server.AdminToken)

	if v := os.Getenv("ZETA_HUB_DATABASE_URL"); v != "" {
		cfg.Database.URL = v
	}
	if v := os.Getenv("ZETA_HUB_GATEWAY_URL"); v != "" {
		cfg.Upstream.GatewayURL = v
	}
	if v := os.Getenv("ZETA_HUB_GATEWAY_TOKEN"); v != "" {
		cfg.Upstream.GatewayToken = v
	}
	if v := os.Getenv("ZETA_HUB_ADMIN_TOKEN"); v != "" {
		cfg.Server.AdminToken = v
	}
	if v := os.Getenv("ZETA_HUB_LOG_LEVEL"); v != "" {
		cfg.Logging.Level = v
	}
}

// GatewayTokenValue resolves the gateway token from config or a 0600 file.
// The plaintext is never logged. On Unix, a file readable by group or other
// is rejected.
func (c *Config) GatewayTokenValue() (string, error) {
	if c.Upstream.GatewayToken != "" {
		return c.Upstream.GatewayToken, nil
	}
	if c.Upstream.GatewayTokenFile == "" {
		return "", nil
	}
	info, err := os.Stat(c.Upstream.GatewayTokenFile)
	if err != nil {
		return "", fmt.Errorf("gateway token file: %w", err)
	}
	if info.IsDir() {
		return "", fmt.Errorf("gateway token file %s is a directory", c.Upstream.GatewayTokenFile)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0 {
		return "", fmt.Errorf("gateway token file %s must not be readable by group or other (chmod 600)", c.Upstream.GatewayTokenFile)
	}
	raw, err := os.ReadFile(c.Upstream.GatewayTokenFile)
	if err != nil {
		return "", fmt.Errorf("read gateway token file: %w", err)
	}
	return strings.TrimSpace(string(raw)), nil
}

var dsnPassword = regexp.MustCompile(`(?i)(password|sslpassword)\s*=\s*\S+`)

// RedactDSN removes the password from a connection string in either URL or
// keyword form. It is safe to call on empty or malformed input.
func RedactDSN(dsn string) string {
	if dsn == "" {
		return ""
	}
	if u, err := url.Parse(dsn); err == nil && u.Scheme != "" {
		if u.User != nil {
			if _, hasPassword := u.User.Password(); hasPassword {
				u.User = url.UserPassword(u.User.Username(), "xxxxx")
			}
		}
		return u.String()
	}
	return dsnPassword.ReplaceAllString(dsn, "$1=xxxxx")
}

// Redacted returns a copy safe to print in diagnostics.
func (c *Config) Redacted() *Config {
	out := *c
	out.Database.URL = RedactDSN(c.Database.URL)
	if c.Upstream.GatewayToken != "" {
		out.Upstream.GatewayToken = "xxxxx"
	}
	if c.Server.AdminToken != "" {
		out.Server.AdminToken = "xxxxx"
	}
	return &out
}

// ValidateDatabase checks what every admin command needs.
func (c *Config) ValidateDatabase() error {
	if strings.TrimSpace(c.Database.URL) == "" {
		return fmt.Errorf("database.url is required (set ZETA_HUB_DATABASE_URL or configure database.url)")
	}
	if c.Database.MaxConns < 1 {
		return fmt.Errorf("database.max_conns must be >= 1")
	}
	if c.Database.MinConns < 0 || c.Database.MinConns > c.Database.MaxConns {
		return fmt.Errorf("database.min_conns must be between 0 and max_conns")
	}
	if c.Database.ConnectTimeout.Std() <= 0 || c.Database.StatementTimeout.Std() <= 0 {
		return fmt.Errorf("database connect and statement timeouts must be positive")
	}
	return nil
}

// ValidateServe checks the full serve configuration. allowInsecureHTTP is the
// explicit operator opt-out for plaintext on a non-loopback bind; it exists
// only because compose puts a TLS proxy in front of the hub.
func (c *Config) ValidateServe(allowInsecureHTTP bool) error {
	if err := c.ValidateDatabase(); err != nil {
		return err
	}
	if err := c.validateServer(allowInsecureHTTP); err != nil {
		return err
	}
	if err := c.validateUpstream(); err != nil {
		return err
	}
	if c.Auth.DefaultKeyTTL.Std() <= 0 {
		return fmt.Errorf("auth.default_key_ttl must be positive")
	}
	if err := validateQuotaDefault("org", c.Quota.Defaults.Org); err != nil {
		return err
	}
	if err := validateQuotaDefault("team", c.Quota.Defaults.Team); err != nil {
		return err
	}
	if c.Metering.MaxBodyBytes <= 0 || c.Metering.MaxResponseScanBytes <= 0 {
		return fmt.Errorf("metering byte limits must be positive")
	}
	if !c.Metering.Enabled {
		// The hub is a metering edge: it refuses to run a mode where traffic
		// would be served without a usage record.
		return fmt.Errorf("metering.enabled must stay true; the hub never serves traffic it does not record")
	}
	if c.Retention.UsageEventsDays < 0 || c.Retention.AuditEventsDays < 0 || c.Retention.RequestLedgerDays < 0 {
		return fmt.Errorf("retention days must not be negative")
	}
	if err := c.validateLogging(); err != nil {
		return err
	}
	return nil
}

func (c *Config) validateServer(allowInsecureHTTP bool) error {
	if c.Server.Bind == "" {
		return fmt.Errorf("server.bind is required")
	}
	publicHost, _, err := net.SplitHostPort(c.Server.Bind)
	if err != nil {
		return fmt.Errorf("server.bind %q: %w", c.Server.Bind, err)
	}
	if c.Server.AdminBind == "" {
		return fmt.Errorf("server.admin_bind is required")
	}
	if _, _, err := net.SplitHostPort(c.Server.AdminBind); err != nil {
		return fmt.Errorf("server.admin_bind %q: %w", c.Server.AdminBind, err)
	}
	hasTLS := c.Server.TLS.CertFile != "" || c.Server.TLS.KeyFile != ""
	if (c.Server.TLS.CertFile == "") != (c.Server.TLS.KeyFile == "") {
		return fmt.Errorf("server.tls requires both cert_file and key_file")
	}
	if !IsLoopbackHost(publicHost) && !hasTLS && !allowInsecureHTTP {
		return fmt.Errorf("server.bind %q is not loopback and has no TLS; terminate TLS at a proxy and pass --insecure-http, or configure server.tls", c.Server.Bind)
	}
	if c.Server.PublicURL != "" {
		u, err := url.Parse(c.Server.PublicURL)
		if err != nil || u.Scheme == "" || u.Host == "" {
			return fmt.Errorf("server.public_url must be an absolute URL")
		}
	}
	if c.Server.ReadHeaderTimeout.Std() <= 0 || c.Server.IdleTimeout.Std() <= 0 || c.Server.ShutdownTimeout.Std() <= 0 {
		return fmt.Errorf("server timeouts must be positive")
	}
	if c.Server.MaxHeaderBytes <= 0 || c.Server.MaxInflight < 1 || c.Server.MaxInflightPerKey < 1 {
		return fmt.Errorf("server max_header_bytes and inflight limits must be positive")
	}
	if c.Server.MaxInflightPerKey > c.Server.MaxInflight {
		return fmt.Errorf("server.max_inflight_per_key must not exceed server.max_inflight")
	}
	return nil
}

func (c *Config) validateUpstream() error {
	if c.Upstream.GatewayURL == "" {
		return fmt.Errorf("upstream.gateway_url is required")
	}
	u, err := url.Parse(c.Upstream.GatewayURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("upstream.gateway_url must be an absolute http(s) URL")
	}
	if c.Upstream.AllowNoAuth {
		if !IsLoopbackHost(u.Hostname()) {
			return fmt.Errorf("upstream.allow_no_auth is only permitted for a loopback gateway")
		}
	} else if c.Upstream.GatewayToken == "" && c.Upstream.GatewayTokenFile == "" {
		return fmt.Errorf("upstream.gateway_token or gateway_token_file is required unless allow_no_auth is set")
	}
	if c.Upstream.CatalogTTL.Std() <= 0 || c.Upstream.CatalogStaleAfter.Std() < c.Upstream.CatalogTTL.Std() {
		return fmt.Errorf("upstream catalog TTLs must be positive and catalog_stale_after must not be shorter than catalog_ttl")
	}
	if c.Upstream.ResponseHeaderTimeout.Std() <= 0 || c.Upstream.IdleConnTimeout.Std() <= 0 {
		return fmt.Errorf("upstream timeouts must be positive")
	}
	if c.Upstream.MaxIdleConnsPerHost < 1 {
		return fmt.Errorf("upstream.max_idle_conns_per_host must be >= 1")
	}
	return nil
}

func validateQuotaDefault(scope string, d QuotaDefault) error {
	switch d.Period {
	case "day", "month":
	default:
		return fmt.Errorf("quota.defaults.%s.period must be day or month", scope)
	}
	if d.Tokens != nil && *d.Tokens < 0 {
		return fmt.Errorf("quota.defaults.%s.tokens must be >= 0", scope)
	}
	if d.Requests != nil && *d.Requests < 0 {
		return fmt.Errorf("quota.defaults.%s.requests must be >= 0", scope)
	}
	return nil
}

func (c *Config) validateLogging() error {
	switch strings.ToLower(c.Logging.Level) {
	case "debug", "info", "warn", "error":
	default:
		return fmt.Errorf("logging.level must be debug, info, warn, or error")
	}
	switch c.Logging.Format {
	case "json", "text":
	default:
		return fmt.Errorf("logging.format must be json or text")
	}
	return nil
}

// IsLoopbackHost reports whether host is localhost or a loopback IP. An empty
// host (all interfaces) is not loopback.
func IsLoopbackHost(host string) bool {
	if host == "" {
		return false
	}
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
