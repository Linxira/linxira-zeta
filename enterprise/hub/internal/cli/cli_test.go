package cli

import (
	"bytes"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/migrations"
)

func runCLI(args ...string) (code int, stdout, stderr string) {
	var out, errOut bytes.Buffer
	code = Execute(args, &out, &errOut)
	return code, out.String(), errOut.String()
}

func TestHelpListsEveryCommand(t *testing.T) {
	code, stdout, stderr := runCLI("--help")
	if code != ExitOK {
		t.Fatalf("exit = %d, stderr = %s", code, stderr)
	}
	for _, command := range []string{
		"org", "team", "principal", "grant", "quota", "key", "usage",
		"audit", "snapshot", "migrate", "doctor", "serve", "version",
	} {
		if !strings.Contains(stdout, command) {
			t.Fatalf("help output does not mention %q", command)
		}
	}
	if !strings.Contains(stdout, "not used by") {
		t.Fatal("help does not state the isolation boundary")
	}
}

func TestVersionJSON(t *testing.T) {
	code, stdout, stderr := runCLI("version", "--json")
	if code != ExitOK {
		t.Fatalf("exit = %d, stderr = %s", code, stderr)
	}
	var info versionInfo
	if err := json.Unmarshal([]byte(stdout), &info); err != nil {
		t.Fatalf("decode version JSON: %v\n%s", err, stdout)
	}
	if info.Version != Version {
		t.Fatalf("version = %q, want %q", info.Version, Version)
	}
	if info.SchemaVersion != migrations.LatestVersion() {
		t.Fatalf("schema version = %d, want %d", info.SchemaVersion, migrations.LatestVersion())
	}
	if info.GoVersion == "" {
		t.Fatal("go version is empty")
	}
}

func TestVersionMatchesVERSIONFile(t *testing.T) {
	raw, err := os.ReadFile("../../VERSION")
	if err != nil {
		t.Fatalf("read VERSION: %v", err)
	}
	if got := strings.TrimSpace(string(raw)); got != Version {
		t.Fatalf("VERSION = %q, binary default = %q; update cli.Version or the Makefile", got, Version)
	}
}

func TestUnknownCommandIsUsageError(t *testing.T) {
	code, _, _ := runCLI("bogus")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d", code, ExitUsage)
	}
}

func TestUnknownFlagIsUsageError(t *testing.T) {
	code, _, _ := runCLI("version", "--nope")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d", code, ExitUsage)
	}
}

func TestKeyIssueRequiresOwner(t *testing.T) {
	code, _, stderr := runCLI("key", "issue", "--org", "acme", "--label", "laptop")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d (stderr: %s)", code, ExitUsage, stderr)
	}
}

func TestKeyIssueTeamRequiresTeamOwned(t *testing.T) {
	code, _, _ := runCLI("key", "issue", "--org", "acme", "--team", "platform", "--label", "ci")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d", code, ExitUsage)
	}
}

func TestKeyRevokeRejectsMalformedPublicID(t *testing.T) {
	code, _, _ := runCLI("key", "revoke", "not-a-public-id", "--reason", "test")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d", code, ExitUsage)
	}
}

func TestMigrateDownRequiresYes(t *testing.T) {
	code, _, _ := runCLI("migrate", "down")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d", code, ExitUsage)
	}
}

func issuedTestView() *issuedKeyView {
	id := uuid.MustParse("018f4b7c-0000-7000-8000-000000000001")
	team := uuid.MustParse("018f4b7c-0000-7000-8000-000000000002")
	expires := time.Date(2027, 3, 1, 0, 0, 0, 0, time.UTC)
	token := "zhk_00000000000000000000000000_" + strings.Repeat("A", 43)
	return &issuedKeyView{
		ID:          id,
		PublicID:    "00000000000000000000000000",
		Token:       token,
		Label:       "laptop",
		OwnerType:   "principal",
		PrincipalID: &id,
		TeamID:      team,
		ExpiresAt:   &expires,
	}
}

func TestIssuedKeyNonJSONRoutesSecretToStdout(t *testing.T) {
	view := issuedTestView()
	var out, errOut bytes.Buffer
	if err := printIssuedKey(&out, &errOut, false, view); err != nil {
		t.Fatal(err)
	}
	if out.String() != view.Token+"\n" {
		t.Fatalf("stdout = %q, want exactly the token", out.String())
	}
	if strings.Contains(errOut.String(), view.Token) {
		t.Fatal("secret leaked to stderr")
	}
	for _, want := range []string{view.PublicID, "laptop", "principal", view.PrincipalID.String(), "shown once"} {
		if !strings.Contains(errOut.String(), want) {
			t.Fatalf("stderr missing %q:\n%s", want, errOut.String())
		}
	}
}

func TestIssuedKeyJSONIsSingleObject(t *testing.T) {
	view := issuedTestView()
	var out, errOut bytes.Buffer
	if err := printIssuedKey(&out, &errOut, true, view); err != nil {
		t.Fatal(err)
	}
	if errOut.Len() != 0 {
		t.Fatalf("JSON mode wrote to stderr: %s", errOut.String())
	}
	var decoded struct {
		ID        string `json:"id"`
		Token     string `json:"token"`
		PublicID  string `json:"publicId"`
		OwnerType string `json:"ownerType"`
		Warning   string `json:"warning"`
	}
	if err := json.Unmarshal(out.Bytes(), &decoded); err != nil {
		t.Fatalf("decode: %v\n%s", err, out.String())
	}
	if decoded.Token != view.Token || decoded.PublicID != view.PublicID || decoded.Warning == "" {
		t.Fatalf("decoded = %+v", decoded)
	}
	if strings.Contains(strings.ToLower(out.String()), "hash") {
		t.Fatal("JSON output mentions a hash")
	}
}

func TestUsageRequestsRejectsUnknownStatus(t *testing.T) {
	code, _, stderr := runCLI("usage", "requests", "--org", "acme", "--status", "bogus")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d (stderr: %s)", code, ExitUsage, stderr)
	}
}

func TestUsageRequestsRejectsBadSince(t *testing.T) {
	code, _, _ := runCLI("usage", "requests", "--org", "acme", "--since", "yesterday")
	if code != ExitUsage {
		t.Fatalf("exit = %d, want %d", code, ExitUsage)
	}
}
