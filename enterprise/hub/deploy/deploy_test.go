package deploy

import (
	"os"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

type composeService struct {
	Image       string            `yaml:"image"`
	Command     []string          `yaml:"command"`
	ReadOnly    bool              `yaml:"read_only"`
	SecurityOpt []string          `yaml:"security_opt"`
	Ports       []string          `yaml:"ports"`
	Networks    []string          `yaml:"networks"`
	Environment map[string]string `yaml:"environment"`
	DependsOn   map[string]struct {
		Condition string `yaml:"condition"`
	} `yaml:"depends_on"`
	StopGracePeriod string `yaml:"stop_grace_period"`
}

type composeDoc struct {
	Services map[string]composeService `yaml:"services"`
	Networks map[string]struct {
		Internal bool `yaml:"internal"`
	} `yaml:"networks"`
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return string(raw)
}

func TestComposeDefinition(t *testing.T) {
	var doc composeDoc
	if err := yaml.Unmarshal([]byte(readFile(t, "compose.yml")), &doc); err != nil {
		t.Fatalf("parse compose.yml: %v", err)
	}
	for _, name := range []string{"postgres", "migrate", "hub"} {
		if _, ok := doc.Services[name]; !ok {
			t.Fatalf("compose has no %s service", name)
		}
	}

	pg := doc.Services["postgres"]
	if pg.Image != "postgres:17-alpine" {
		t.Fatalf("postgres image = %q", pg.Image)
	}

	migrate := doc.Services["migrate"]
	if strings.Join(migrate.Command, " ") != "migrate up" {
		t.Fatalf("migrate command = %v", migrate.Command)
	}
	if migrate.DependsOn["postgres"].Condition != "service_healthy" {
		t.Fatalf("migrate does not wait for a healthy postgres: %+v", migrate.DependsOn)
	}

	hub := doc.Services["hub"]
	if !hub.ReadOnly {
		t.Fatal("hub container is not read-only")
	}
	if !contains(hub.SecurityOpt, "no-new-privileges:true") {
		t.Fatalf("hub security_opt = %v", hub.SecurityOpt)
	}
	if !contains(hub.Ports, "8080:8080") || !contains(hub.Ports, "127.0.0.1:9090:9090") {
		t.Fatalf("hub ports = %v", hub.Ports)
	}
	if !contains(hub.Command, "serve") || !contains(hub.Command, "--insecure-http") {
		t.Fatalf("hub command = %v", hub.Command)
	}
	if !contains(hub.Networks, "edge") || !contains(hub.Networks, "data") {
		t.Fatalf("hub networks = %v", hub.Networks)
	}
	if hub.DependsOn["migrate"].Condition != "service_completed_successfully" {
		t.Fatalf("hub does not wait for migrations: %+v", hub.DependsOn)
	}
	if hub.StopGracePeriod != "130s" {
		t.Fatalf("hub stop_grace_period = %q", hub.StopGracePeriod)
	}
	if !doc.Networks["data"].Internal {
		t.Fatal("data network must be internal")
	}
	for _, key := range []string{"ZETA_HUB_GATEWAY_URL", "ZETA_HUB_GATEWAY_TOKEN"} {
		if _, ok := hub.Environment[key]; !ok {
			t.Fatalf("hub environment is missing %s", key)
		}
	}
}

func TestDockerfile(t *testing.T) {
	dockerfile := readFile(t, "Dockerfile")
	for _, fragment := range []string{
		"FROM golang:1.26.8-alpine AS build",
		"COPY enterprise/hub/go.mod enterprise/hub/go.sum ./",
		"CGO_ENABLED=0 go build -trimpath",
		"-o /out/zeta-hub ./cmd/zeta-hub",
		"FROM gcr.io/distroless/static-debian12:nonroot",
		"USER nonroot:nonroot",
		`ENTRYPOINT ["/usr/local/bin/zeta-hub"]`,
		`CMD ["serve", "--config", "/etc/zeta-hub/config.yml"]`,
		"COPY enterprise/hub/LICENSE THIRD-PARTY-NOTICES.txt /usr/share/doc/zeta-hub/",
	} {
		if !strings.Contains(dockerfile, fragment) {
			t.Fatalf("Dockerfile missing %q", fragment)
		}
	}
	if strings.Contains(dockerfile, "apk add") || strings.Contains(dockerfile, "sh -c") {
		t.Fatal("runtime image must not add a shell")
	}
}

func TestHubDockerignoreReincludesSource(t *testing.T) {
	ignore := readFile(t, "Dockerfile.dockerignore")
	for _, fragment := range []string{"*", "!LICENSE", "!THIRD-PARTY-NOTICES.txt", "!enterprise", "!enterprise/hub/**"} {
		if !strings.Contains(ignore, fragment) {
			t.Fatalf("Dockerfile.dockerignore missing %q", fragment)
		}
	}
}

func TestMainImageExcludesEnterprise(t *testing.T) {
	for _, path := range []string{"../../../.dockerignore", "../../../Dockerfile.dockerignore", "../../../Dockerfile.robzeta.dockerignore"} {
		content := readFile(t, path)
		if !hasIgnoreEntry(content, "enterprise/") {
			t.Fatalf("%s does not exclude enterprise/", path)
		}
	}
	gitignore := readFile(t, "../../../.gitignore")
	if !strings.Contains(gitignore, "/enterprise/hub/bin/") {
		t.Fatal(".gitignore does not exclude the hub binary directory")
	}
}

func TestCaddyfilePreservesStreaming(t *testing.T) {
	caddy := readFile(t, "Caddyfile.example")
	for _, fragment := range []string{"reverse_proxy hub:8080", "flush_interval -1", "max_size 16MB"} {
		if !strings.Contains(caddy, fragment) {
			t.Fatalf("Caddyfile.example missing %q", fragment)
		}
	}
}

func TestExampleConfigIsPresent(t *testing.T) {
	content := readFile(t, "zeta-hub.example.yml")
	for _, fragment := range []string{
		"admin_bind: \"127.0.0.1:9090\"",
		"${ZETA_HUB_DATABASE_URL}",
		"store_hostname: false",
		"usage_events_days: 400",
	} {
		if !strings.Contains(content, fragment) {
			t.Fatalf("example config missing %q", fragment)
		}
	}
	if strings.Contains(strings.ToLower(content), "api_key") || strings.Contains(strings.ToLower(content), "provider_secret") {
		t.Fatal("example config must not contain provider credentials")
	}
}

func contains(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func hasIgnoreEntry(content, entry string) bool {
	for _, line := range strings.Split(content, "\n") {
		if strings.TrimSpace(line) == entry {
			return true
		}
	}
	return false
}
