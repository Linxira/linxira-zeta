package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestExampleConfigLoadsAndValidates(t *testing.T) {
	t.Setenv("ZETA_HUB_DATABASE_URL", "postgres://zeta_hub:s3cret@127.0.0.1:5432/zeta_hub?sslmode=disable")
	t.Setenv("ZETA_HUB_GATEWAY_URL", "http://127.0.0.1:4000")
	t.Setenv("ZETA_HUB_GATEWAY_TOKEN", "gateway-token")
	t.Setenv("ZETA_HUB_CONFIG", "")

	cfg, path, err := Load("../../deploy/zeta-hub.example.yml")
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if !strings.HasSuffix(path, "zeta-hub.example.yml") {
		t.Fatalf("path = %q", path)
	}
	if cfg.Server.Bind != "0.0.0.0:8080" || cfg.Server.AdminBind != "127.0.0.1:9090" {
		t.Fatalf("server binds = %q/%q", cfg.Server.Bind, cfg.Server.AdminBind)
	}
	if cfg.Server.ReadHeaderTimeout.Std() != 10*time.Second {
		t.Fatalf("read header timeout = %s", cfg.Server.ReadHeaderTimeout.Std())
	}
	if cfg.Upstream.GatewayToken != "gateway-token" {
		t.Fatalf("gateway token was not expanded from the environment")
	}
	if cfg.Database.URL != os.Getenv("ZETA_HUB_DATABASE_URL") {
		t.Fatalf("database URL = %q", RedactDSN(cfg.Database.URL))
	}
	if cfg.Auth.DefaultKeyTTL.Std() != 2160*time.Hour {
		t.Fatalf("key TTL = %s", cfg.Auth.DefaultKeyTTL.Std())
	}
	if cfg.Quota.Defaults.Org.Tokens == nil || *cfg.Quota.Defaults.Org.Tokens != 10_000_000 {
		t.Fatal("org quota default not loaded")
	}
	if cfg.Metering.StoreHostname {
		t.Fatal("store_hostname must default to false")
	}
	if err := cfg.ValidateServe(true); err != nil {
		t.Fatalf("example config failed ValidateServe(true): %v", err)
	}
}

func TestUnknownKeysAreRejected(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "bad.yml")
	body := `database:
  url: postgres://user:pass@127.0.0.1:5432/zeta_hub
providers:
  anthropic:
    api_key: sk-should-never-be-here
`
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	_, _, err := Load(path)
	if err == nil {
		t.Fatal("provider credentials in hub config were accepted")
	}
	if !strings.Contains(err.Error(), "providers") {
		t.Fatalf("error does not name the unknown field: %v", err)
	}
}

func TestDurationRequiresUnit(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "bad-duration.yml")
	if err := os.WriteFile(path, []byte("server:\n  read_header_timeout: 10\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := Load(path); err == nil {
		t.Fatal("bare duration was accepted")
	}
}

func TestEnvironmentOverridesFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.yml")
	if err := os.WriteFile(path, []byte("database:\n  url: postgres://file:pass@localhost/db\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ZETA_HUB_DATABASE_URL", "postgres://env:pass@localhost/db")
	t.Setenv("ZETA_HUB_LOG_LEVEL", "debug")

	cfg, _, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Database.URL != "postgres://env:pass@localhost/db" {
		t.Fatalf("env did not override file DSN")
	}
	if cfg.Logging.Level != "debug" {
		t.Fatalf("env log level = %q", cfg.Logging.Level)
	}
}

func TestSearchPathAndZetaHubConfig(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "zeta-hub.yml")
	if err := os.WriteFile(path, []byte("logging:\n  level: warn\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Chdir(dir)
	t.Setenv("ZETA_HUB_CONFIG", "")

	cfg, source, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	if source != "zeta-hub.yml" {
		t.Fatalf("source = %q, want zeta-hub.yml", source)
	}
	if cfg.Logging.Level != "warn" {
		t.Fatalf("level = %q", cfg.Logging.Level)
	}

	other := filepath.Join(dir, "other.yml")
	if err := os.WriteFile(other, []byte("logging:\n  level: error\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ZETA_HUB_CONFIG", other)
	cfg, source, err = Load("")
	if err != nil {
		t.Fatal(err)
	}
	if source != other || cfg.Logging.Level != "error" {
		t.Fatalf("ZETA_HUB_CONFIG not honored: source=%q level=%q", source, cfg.Logging.Level)
	}
}

func TestRedactDSN(t *testing.T) {
	urlForm := "postgres://user:s3cret@db.example:5432/zeta?sslmode=disable"
	redacted := RedactDSN(urlForm)
	if strings.Contains(redacted, "s3cret") {
		t.Fatalf("password survived redaction: %s", redacted)
	}
	if !strings.Contains(redacted, "xxxxx") || !strings.Contains(redacted, "user") {
		t.Fatalf("unexpected redacted form: %s", redacted)
	}

	keywordForm := "host=db user=hub password=s3cret dbname=zeta"
	redacted = RedactDSN(keywordForm)
	if strings.Contains(redacted, "s3cret") {
		t.Fatalf("keyword password survived redaction: %s", redacted)
	}

	if RedactDSN("") != "" {
		t.Fatal("empty DSN changed")
	}
}

func TestRedactedConfigHidesSecrets(t *testing.T) {
	cfg := Defaults()
	cfg.Database.URL = "postgres://user:s3cret@localhost/db"
	cfg.Upstream.GatewayToken = "gw-secret"
	cfg.Server.AdminToken = "admin-secret"

	out := cfg.Redacted()
	if strings.Contains(out.Database.URL, "s3cret") || out.Upstream.GatewayToken != "xxxxx" || out.Server.AdminToken != "xxxxx" {
		t.Fatalf("redaction failed: %+v", out)
	}
	if cfg.Upstream.GatewayToken != "gw-secret" {
		t.Fatal("Redacted mutated the receiver")
	}
}

func validServeConfig() *Config {
	cfg := Defaults()
	cfg.Server.Bind = "127.0.0.1:8080"
	cfg.Database.URL = "postgres://user:pass@127.0.0.1:5432/zeta_hub?sslmode=disable"
	cfg.Upstream.GatewayToken = "gateway-token"
	return cfg
}

func TestValidateServe(t *testing.T) {
	cfg := validServeConfig()
	if err := cfg.ValidateServe(false); err != nil {
		t.Fatalf("loopback config rejected: %v", err)
	}

	nonLoopback := validServeConfig()
	nonLoopback.Server.Bind = "0.0.0.0:8080"
	if err := nonLoopback.ValidateServe(false); err == nil {
		t.Fatal("plaintext non-loopback bind accepted without --insecure-http")
	}
	if err := nonLoopback.ValidateServe(true); err != nil {
		t.Fatalf("non-loopback bind rejected with --insecure-http: %v", err)
	}

	noToken := validServeConfig()
	noToken.Upstream.GatewayToken = ""
	if err := noToken.ValidateServe(false); err == nil {
		t.Fatal("missing gateway token accepted")
	}

	noAuth := validServeConfig()
	noAuth.Upstream.GatewayToken = ""
	noAuth.Upstream.AllowNoAuth = true
	noAuth.Upstream.GatewayURL = "http://127.0.0.1:4000"
	if err := noAuth.ValidateServe(false); err != nil {
		t.Fatalf("loopback allow_no_auth rejected: %v", err)
	}
	noAuth.Upstream.GatewayURL = "http://gateway.internal:4000"
	if err := noAuth.ValidateServe(false); err == nil {
		t.Fatal("non-loopback allow_no_auth accepted")
	}

	halfTLS := validServeConfig()
	halfTLS.Server.TLS.CertFile = "/tmp/cert.pem"
	if err := halfTLS.ValidateServe(false); err == nil {
		t.Fatal("half-configured TLS accepted")
	}

	badURL := validServeConfig()
	badURL.Upstream.GatewayURL = "not-a-url"
	if err := badURL.ValidateServe(false); err == nil {
		t.Fatal("invalid gateway URL accepted")
	}

	badConns := validServeConfig()
	badConns.Database.MinConns = badConns.Database.MaxConns + 1
	if err := badConns.ValidateServe(false); err == nil {
		t.Fatal("min_conns > max_conns accepted")
	}

	badInflight := validServeConfig()
	badInflight.Server.MaxInflightPerKey = badInflight.Server.MaxInflight + 1
	if err := badInflight.ValidateServe(false); err == nil {
		t.Fatal("per-key inflight above global inflight accepted")
	}
}

func TestValidateDatabase(t *testing.T) {
	cfg := Defaults()
	if err := cfg.ValidateDatabase(); err == nil {
		t.Fatal("missing database URL accepted")
	}
	cfg.Database.URL = "postgres://user:pass@localhost/db"
	if err := cfg.ValidateDatabase(); err != nil {
		t.Fatalf("valid database config rejected: %v", err)
	}
}

func TestIsLoopbackHost(t *testing.T) {
	for _, host := range []string{"localhost", "127.0.0.1", "::1", "127.5.5.5"} {
		if !IsLoopbackHost(host) {
			t.Fatalf("IsLoopbackHost(%q) = false", host)
		}
	}
	for _, host := range []string{"", "0.0.0.0", "10.0.0.1", "gateway.internal"} {
		if IsLoopbackHost(host) {
			t.Fatalf("IsLoopbackHost(%q) = true", host)
		}
	}
}
