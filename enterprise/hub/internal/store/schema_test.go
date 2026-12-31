package store

import (
	"io/fs"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/migrations"
)

func readMigration(t *testing.T, name string) string {
	t.Helper()
	raw, err := fs.ReadFile(migrations.FS, name)
	if err != nil {
		t.Fatalf("read migration %s: %v", name, err)
	}
	return string(raw)
}

// createTables extracts each CREATE TABLE body and its column names. It tracks
// parenthesis depth, so CHECK constraints and nested commas are ignored.
func createTables(t *testing.T, sqlText string) map[string][]string {
	t.Helper()
	sqlText = stripLineComments(sqlText)
	tables := map[string][]string{}
	offset := 0
	for {
		idx := strings.Index(sqlText[offset:], "CREATE TABLE ")
		if idx < 0 {
			break
		}
		start := offset + idx + len("CREATE TABLE ")
		nameEnd := start
		for nameEnd < len(sqlText) && isIdentByte(sqlText[nameEnd]) {
			nameEnd++
		}
		name := sqlText[start:nameEnd]
		if name == "" {
			t.Fatalf("CREATE TABLE without a name near offset %d", start)
		}
		openRel := strings.IndexByte(sqlText[nameEnd:], '(')
		if openRel < 0 {
			t.Fatalf("CREATE TABLE %s has no body", name)
		}
		open := nameEnd + openRel
		depth := 0
		end := -1
	scan:
		for i := open; i < len(sqlText); i++ {
			switch sqlText[i] {
			case '(':
				depth++
			case ')':
				depth--
				if depth == 0 {
					end = i
					break scan
				}
			}
		}
		if end < 0 {
			t.Fatalf("CREATE TABLE %s has an unterminated body", name)
		}
		tables[name] = columnNames(sqlText[open+1 : end])
		offset = end + 1
	}
	return tables
}

func columnNames(body string) []string {
	var cols []string
	depth := 0
	start := 0
	flush := func(part string) {
		part = strings.TrimSpace(part)
		if part == "" {
			return
		}
		upper := strings.ToUpper(part)
		for _, prefix := range []string{"CONSTRAINT", "PRIMARY KEY", "UNIQUE", "FOREIGN KEY", "CHECK"} {
			if strings.HasPrefix(upper, prefix) {
				return
			}
		}
		fields := strings.Fields(part)
		if len(fields) > 0 {
			cols = append(cols, fields[0])
		}
	}
	for i := 0; i < len(body); i++ {
		switch body[i] {
		case '(':
			depth++
		case ')':
			depth--
		case ',':
			if depth == 0 {
				flush(body[start:i])
				start = i + 1
			}
		}
	}
	flush(body[start:])
	return cols
}

func stripLineComments(sqlText string) string {
	lines := strings.Split(sqlText, "\n")
	for i, line := range lines {
		if idx := strings.Index(line, "--"); idx >= 0 {
			lines[i] = line[:idx]
		}
	}
	return strings.Join(lines, "\n")
}

func isIdentByte(b byte) bool {
	return b == '_' || (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9')
}

func TestUsageEventsColumnAllowlist(t *testing.T) {
	tables := createTables(t, readMigration(t, "0001_core.up.sql")+"\n"+readMigration(t, "0002_reporting.up.sql"))
	want := []string{
		"id", "request_id", "occurred_at", "finished_at", "org_id", "team_id",
		"principal_id", "key_id", "owner_type", "provider", "model", "kind",
		"protocol", "stream", "status_code", "billable", "requests",
		"input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens",
		"cost_microusd", "cost_source", "usage_status", "duration_ms", "client_install_id",
		"client_app", "client_hostname", "error_class", "created_at",
	}
	assertColumns(t, "usage_events", tables["usage_events"], want)
	assertBodyFree(t, "usage_events", tables["usage_events"])
}

func TestRequestLedgerColumnAllowlist(t *testing.T) {
	tables := createTables(t, readMigration(t, "0001_core.up.sql"))
	want := []string{
		"request_id", "started_at", "finished_at", "org_id", "team_id",
		"principal_id", "key_id", "provider", "model", "kind", "protocol",
		"stream", "status", "usage_event_id", "error_class",
		"client_install_id", "client_app", "client_hostname",
	}
	assertColumns(t, "request_ledger", tables["request_ledger"], want)
	assertBodyFree(t, "request_ledger", tables["request_ledger"])
}

func TestAPIKeysColumnAllowlist(t *testing.T) {
	tables := createTables(t, readMigration(t, "0001_core.up.sql"))
	want := []string{
		"id", "org_id", "team_id", "principal_id", "owner_type", "public_id",
		"secret_hash", "hash_algo", "label", "created_at", "created_by",
		"expires_at", "revoked_at", "revoked_by", "revoke_reason",
		"rotated_from", "last_used_at",
	}
	assertColumns(t, "api_keys", tables["api_keys"], want)
	for _, col := range tables["api_keys"] {
		if col == "secret" || col == "token" || col == "plaintext" {
			t.Fatalf("api_keys stores plaintext material in column %q", col)
		}
	}
}

func assertColumns(t *testing.T, table string, got, want []string) {
	t.Helper()
	if got == nil {
		t.Fatalf("table %s not found", table)
	}
	if len(got) != len(want) {
		t.Fatalf("%s columns = %v, want %v", table, got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("%s column %d = %q, want %q (all: %v)", table, i, got[i], want[i], got)
		}
	}
}

func assertBodyFree(t *testing.T, table string, columns []string) {
	t.Helper()
	forbidden := []string{
		"body", "prompt", "transcript", "payload", "content", "header",
		"url", "cookie", "authorization", "message", "completion", "secret", "hash",
		// "hostname" is intentionally allowed but gated by store_hostname.
	}
	for _, col := range columns {
		lower := strings.ToLower(col)
		for _, bad := range forbidden {
			if strings.Contains(lower, bad) {
				t.Fatalf("%s.%s contains forbidden content marker %q", table, col, bad)
			}
		}
	}
}

func TestDownDropsEveryTable(t *testing.T) {
	up := createTables(t, readMigration(t, "0001_core.up.sql")+"\n"+readMigration(t, "0002_reporting.up.sql"))

	down := readMigration(t, "0001_core.down.sql") + "\n" + readMigration(t, "0002_reporting.down.sql")
	dropRe := regexp.MustCompile(`(?i)DROP TABLE IF EXISTS\s+([a-z_]+)`)
	dropped := map[string]bool{}
	for _, match := range dropRe.FindAllStringSubmatch(down, -1) {
		dropped[match[1]] = true
	}

	created := make([]string, 0, len(up))
	for table := range up {
		created = append(created, table)
	}
	sort.Strings(created)
	for _, table := range created {
		if !dropped[table] {
			t.Fatalf("down migration does not drop %s", table)
		}
	}
	if len(dropped) != len(created) {
		t.Fatalf("down drops %d tables, up creates %d", len(dropped), len(created))
	}
}

func TestSchemaSafetyConstraints(t *testing.T) {
	up := readMigration(t, "0001_core.up.sql") + "\n" + readMigration(t, "0002_reporting.up.sql")
	required := []string{
		"octet_length(secret_hash) = 32",
		"api_keys_owner_check",
		"api_keys_revocation_check",
		"api_keys_public_id_format",
		"REFERENCES api_keys (public_id)",
		"usage_events_request_id_key UNIQUE (request_id)",
		"pg_column_size(metadata) <= 8192",
		"CREATE TRIGGER audit_events_append_only",
		"BEFORE UPDATE OR DELETE ON audit_events",
		"CREATE TRIGGER team_entitlements_covered",
		"CREATE TRIGGER org_entitlements_removable",
		"CREATE TRIGGER team_quotas_within_org",
		"CREATE TRIGGER org_quotas_cover_teams",
		"PRIMARY KEY (org_id, period, period_start)",
		"PRIMARY KEY (team_id, period, period_start)",
		"usage_events_no_synthetic_usage_check",
		"usage_events_not_reported_cost_source_check",
		"usage_status IN ('reported', 'not_reported', 'not_applicable')",
		"worker_status_token_reporting_check",
		"worker_kind IN ('codex', 'claude-code', 'antigravity', 'omp', 'pi', 'deepseek-harness', 'other')",
		"report_snapshots_generator_check",
		"report_snapshots_scope_period_key",
		"pg_column_size(board) <= 16384",
	}
	for _, fragment := range required {
		if !strings.Contains(up, fragment) {
			t.Fatalf("schema is missing %q", fragment)
		}
	}
	if strings.Contains(up, "CREATE TYPE") {
		t.Fatal("schema uses PostgreSQL enum types; use text + CHECK instead")
	}
	if strings.Contains(up, "CREATE TABLE schema_migrations") {
		t.Fatal("schema_migrations must be owned by the migration runner")
	}
}

func TestUsageCountersAreRebuildable(t *testing.T) {
	tables := createTables(t, readMigration(t, "0001_core.up.sql"))
	required := []string{"requests", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost_microusd"}
	for _, table := range []string{"org_usage_counters", "team_usage_counters"} {
		columns := tables[table]
		if columns == nil {
			t.Fatalf("missing counter table %s", table)
		}
		present := make(map[string]bool, len(columns))
		for _, col := range columns {
			present[col] = true
		}
		for _, field := range required {
			if !present[field] {
				t.Fatalf("%s is missing counter field %q", table, field)
			}
		}
		if present["period_start"] != true || present["period"] != true {
			t.Fatalf("%s is missing period keys", table)
		}
	}
}

func TestReportingColumnAllowlists(t *testing.T) {
	tables := createTables(t, readMigration(t, "0002_reporting.up.sql"))

	board := []string{
		"id", "occurred_at", "org_id", "team_id", "principal_id", "board_id",
		"item_id", "item_kind", "status", "progress_bp", "node_id", "worker_id", "source",
	}
	assertColumns(t, "board_progress_events", tables["board_progress_events"], board)
	assertBodyFree(t, "board_progress_events", board)

	workers := []string{
		"id", "observed_at", "org_id", "team_id", "worker_id", "worker_kind",
		"node_id", "transport", "status", "token_reporting", "active_tasks",
		"capacity", "error_class",
	}
	assertColumns(t, "worker_status_events", tables["worker_status_events"], workers)
	assertBodyFree(t, "worker_status_events", workers)

	snapshots := []string{
		"id", "org_id", "team_id", "period_kind", "period_start", "period_end",
		"generated_at", "generator", "totals", "board", "workers",
	}
	assertColumns(t, "report_snapshots", tables["report_snapshots"], snapshots)
	for _, column := range snapshots {
		if column == "board" || column == "workers" || column == "totals" {
			continue
		}
		lower := strings.ToLower(column)
		for _, bad := range []string{"body", "prompt", "transcript", "content", "payload", "header", "url"} {
			if strings.Contains(lower, bad) {
				t.Fatalf("report_snapshots.%s contains %q", column, bad)
			}
		}
	}
}
