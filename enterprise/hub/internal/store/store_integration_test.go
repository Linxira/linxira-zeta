//go:build integration

package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/keys"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/reporting"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/migrations"
)

// These tests require a real PostgreSQL database. They are skipped unless
// ZETA_HUB_TEST_DATABASE_URL is set:
//
//	ZETA_HUB_TEST_DATABASE_URL=postgres://... go test -race -tags=integration ./internal/store/...

func integrationDSN(t *testing.T) string {
	t.Helper()
	dsn := os.Getenv("ZETA_HUB_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("ZETA_HUB_TEST_DATABASE_URL is not set")
	}
	return dsn
}

func testStore(t *testing.T) *Store {
	t.Helper()
	dsn := integrationDSN(t)
	ctx := context.Background()
	if err := MigrateUp(ctx, dsn); err != nil {
		t.Fatalf("MigrateUp: %v", err)
	}
	st, err := Open(ctx, Options{
		DSN:              dsn,
		MaxConns:         4,
		MinConns:         0,
		ConnectTimeout:   5 * time.Second,
		StatementTimeout: 10 * time.Second,
	})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(st.Close)
	return st
}

func testSQL(t *testing.T) *sql.DB {
	t.Helper()
	db, err := sql.Open("pgx", integrationDSN(t))
	if err != nil {
		t.Fatalf("open sql: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func uniqueSlug(prefix string) string {
	return prefix + "-" + strings.ToLower(uuid.NewString()[:8])
}

func monthLimits(tokens, requests int64) QuotaLimits {
	return QuotaLimits{TokenLimit: new(tokens), RequestLimit: new(requests)}
}

type fixture struct {
	Org       *Org
	Team      *Team
	Principal *Principal
}

func setupFixture(t *testing.T, st *Store) fixture {
	t.Helper()
	ctx := t.Context()
	org, err := st.CreateOrg(ctx, "test", uniqueSlug("org"), "Test Org", policy.PeriodMonth, monthLimits(10_000_000, 100_000))
	if err != nil {
		t.Fatalf("CreateOrg: %v", err)
	}
	team, err := st.CreateTeam(ctx, "test", org.ID, uniqueSlug("team"), "Test Team", policy.PeriodMonth, monthLimits(1_000_000, 10_000))
	if err != nil {
		t.Fatalf("CreateTeam: %v", err)
	}
	principal, err := st.CreatePrincipal(ctx, "test", org.ID, team.ID, uniqueSlug("user"), "Test User", new("user@example.test"), "person")
	if err != nil {
		t.Fatalf("CreatePrincipal: %v", err)
	}
	return fixture{Org: org, Team: team, Principal: principal}
}

func TestIntegrationMigrationStatus(t *testing.T) {
	dsn := integrationDSN(t)
	ctx := t.Context()
	if err := MigrateUp(ctx, dsn); err != nil {
		t.Fatalf("MigrateUp: %v", err)
	}
	status, err := MigrationStatus(ctx, dsn)
	if err != nil {
		t.Fatalf("MigrationStatus: %v", err)
	}
	if status.Current != migrations.LatestVersion() || !status.UpToDate || status.Dirty {
		t.Fatalf("status = %+v", status)
	}
	if len(status.Pending) != 0 {
		t.Fatalf("pending = %v", status.Pending)
	}
	// Re-running is a no-op.
	if err := MigrateUp(ctx, dsn); err != nil {
		t.Fatalf("second MigrateUp: %v", err)
	}
}

func TestIntegrationEntitlementIntersection(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()

	created, err := st.AddOrgGrant(ctx, "test", f.Org.ID, "anthropic/*", "chat")
	if err != nil || !created {
		t.Fatalf("AddOrgGrant = %t, %v", created, err)
	}
	created, err = st.AddOrgGrant(ctx, "test", f.Org.ID, "anthropic/*", "chat")
	if err != nil || created {
		t.Fatalf("duplicate AddOrgGrant = %t, %v", created, err)
	}
	created, err = st.AddTeamGrant(ctx, "test", f.Org.ID, f.Team.ID, "anthropic/claude-sonnet-4-5", "chat")
	if err != nil || !created {
		t.Fatalf("AddTeamGrant = %t, %v", created, err)
	}
	if _, err := st.AddTeamGrant(ctx, "test", f.Org.ID, f.Team.ID, "openai/gpt-5.2", "chat"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("uncovered team grant error = %v, want ErrInvalid", err)
	}

	orgGrants, err := st.ListGrants(ctx, f.Org.ID, nil)
	if err != nil || len(orgGrants) != 1 {
		t.Fatalf("org grants = %v, %v", orgGrants, err)
	}
	allGrants, err := st.ListGrants(ctx, f.Org.ID, &f.Team.ID)
	if err != nil || len(allGrants) != 2 {
		t.Fatalf("all grants = %v, %v", allGrants, err)
	}

	// The org cap cannot be removed while a team grant depends on it.
	if err := st.RemoveOrgGrant(ctx, "test", f.Org.ID, "anthropic/*", "chat"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("RemoveOrgGrant error = %v, want ErrInvalid", err)
	}
	if err := st.RemoveTeamGrant(ctx, "test", f.Org.ID, f.Team.ID, "anthropic/claude-sonnet-4-5", "chat"); err != nil {
		t.Fatalf("RemoveTeamGrant: %v", err)
	}
	if err := st.RemoveOrgGrant(ctx, "test", f.Org.ID, "anthropic/*", "chat"); err != nil {
		t.Fatalf("RemoveOrgGrant after team removal: %v", err)
	}
}

func TestIntegrationQuotaBounds(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()

	if _, err := st.SetTeamQuota(ctx, "test", f.Org.ID, f.Team.ID, policy.PeriodMonth, monthLimits(500, 5)); err != nil {
		t.Fatalf("SetTeamQuota 500/5: %v", err)
	}
	if _, err := st.SetOrgQuota(ctx, "test", f.Org.ID, policy.PeriodMonth, monthLimits(400, 10)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("org quota below team error = %v, want ErrInvalid", err)
	}
	if _, err := st.SetOrgQuota(ctx, "test", f.Org.ID, policy.PeriodMonth, monthLimits(1000, 10)); err != nil {
		t.Fatalf("SetOrgQuota 1000/10: %v", err)
	}
	if _, err := st.SetTeamQuota(ctx, "test", f.Org.ID, f.Team.ID, policy.PeriodMonth, monthLimits(2000, 20)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("team quota above org error = %v, want ErrInvalid", err)
	}
	quotas, err := st.GetQuotas(ctx, f.Org.ID, &f.Team.ID)
	if err != nil {
		t.Fatalf("GetQuotas: %v", err)
	}
	if len(quotas) != 2 {
		t.Fatalf("quotas = %+v", quotas)
	}
}

func TestIntegrationKeyLifecycle(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()
	db := testSQL(t)

	expires := time.Now().UTC().Add(time.Hour)
	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID:       f.Org.ID,
		TeamID:      f.Team.ID,
		PrincipalID: &f.Principal.ID,
		Label:       "laptop",
		ExpiresAt:   &expires,
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}
	if _, _, err := keys.Parse(issued.Token); err != nil {
		t.Fatalf("issued token does not parse: %v", err)
	}
	if issued.Key.Status != "active" || issued.OwnerType != "principal" {
		t.Fatalf("issued key = %+v", issued.Key)
	}

	var hash []byte
	var hashLen int
	if err := db.QueryRow(`SELECT octet_length(secret_hash), secret_hash FROM api_keys WHERE public_id = $1`, issued.PublicID).
		Scan(&hashLen, &hash); err != nil {
		t.Fatalf("read stored hash: %v", err)
	}
	if hashLen != 32 {
		t.Fatalf("stored hash length = %d", hashLen)
	}
	if !keys.Verify(issued.Token, hash) {
		t.Fatal("stored hash does not verify the issued token")
	}

	listed, err := st.ListKeys(ctx, KeyFilter{OrgID: f.Org.ID})
	if err != nil || len(listed) != 1 {
		t.Fatalf("ListKeys = %v, %v", listed, err)
	}
	if listed[0].PublicID != issued.PublicID || listed[0].Status != "active" {
		t.Fatalf("listed = %+v", listed[0])
	}

	auth, err := st.AuthenticateKey(ctx, issued.Token)
	if err != nil {
		t.Fatalf("AuthenticateKey: %v", err)
	}
	if auth.Org.ID != f.Org.ID || auth.Team.ID != f.Team.ID || auth.Principal == nil || auth.Principal.ID != f.Principal.ID {
		t.Fatalf("auth context = %+v", auth)
	}

	if err := st.RevokeKey(ctx, "test", issued.PublicID, "test revoke"); err != nil {
		t.Fatalf("RevokeKey: %v", err)
	}
	if _, err := st.AuthenticateKey(ctx, issued.Token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("revoked key auth error = %v, want ErrUnauthorized", err)
	}
	if err := st.RevokeKey(ctx, "test", issued.PublicID, "again"); !errors.Is(err, ErrConflict) {
		t.Fatalf("second RevokeKey error = %v, want ErrConflict", err)
	}

	events, err := st.ListAudit(ctx, f.Org.ID, "key", issued.PublicID, nil, 50)
	if err != nil {
		t.Fatalf("ListAudit: %v", err)
	}
	if len(events) != 2 {
		t.Fatalf("audit events = %d, want issue + revoke", len(events))
	}

	// Audit is append-only.
	_, err = db.Exec(`UPDATE audit_events SET action = 'tampered' WHERE org_id = $1`, f.Org.ID)
	if err == nil || !strings.Contains(err.Error(), "append-only") {
		t.Fatalf("audit UPDATE error = %v, want append-only rejection", err)
	}

	// Cross-org isolation: another org cannot see these keys or audit rows.
	other, err := st.CreateOrg(ctx, "test", uniqueSlug("other"), "Other", policy.PeriodMonth, monthLimits(1000, 10))
	if err != nil {
		t.Fatalf("CreateOrg other: %v", err)
	}
	otherKeys, err := st.ListKeys(ctx, KeyFilter{OrgID: other.ID})
	if err != nil || len(otherKeys) != 0 {
		t.Fatalf("cross-org keys = %v, %v", otherKeys, err)
	}
	otherAudit, err := st.ListAudit(ctx, other.ID, "key", issued.PublicID, nil, 50)
	if err != nil || len(otherAudit) != 0 {
		t.Fatalf("cross-org audit = %v, %v", otherAudit, err)
	}
}

func TestIntegrationTeamOwnedKey(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()

	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID:  f.Org.ID,
		TeamID: f.Team.ID,
		Label:  "ci",
	})
	if err != nil {
		t.Fatalf("IssueKey team: %v", err)
	}
	if issued.OwnerType != "team" || issued.PrincipalID != nil {
		t.Fatalf("team key = %+v", issued.Key)
	}
	auth, err := st.AuthenticateKey(ctx, issued.Token)
	if err != nil {
		t.Fatalf("AuthenticateKey: %v", err)
	}
	if auth.Principal != nil || auth.Key.OwnerType != "team" {
		t.Fatalf("team auth = %+v", auth)
	}
}

func TestIntegrationTeamMoveRevokesAndPreservesHistory(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()

	otherTeam, err := st.CreateTeam(ctx, "test", f.Org.ID, uniqueSlug("team"), "Other Team", policy.PeriodMonth, monthLimits(1_000_000, 10_000))
	if err != nil {
		t.Fatalf("CreateTeam other: %v", err)
	}
	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID:       f.Org.ID,
		TeamID:      f.Team.ID,
		PrincipalID: &f.Principal.ID,
		Label:       "laptop",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}

	// Record a usage event under the old team before the move.
	requestID := uuid.New()
	now := time.Now().UTC()
	db := testSQL(t)
	if _, err := db.Exec(`
		INSERT INTO usage_events (
			request_id, occurred_at, finished_at, org_id, team_id, principal_id, key_id,
			owner_type, provider, model, kind, protocol, stream, status_code, billable,
			requests, input_tokens, output_tokens, cost_microusd, cost_source,
			usage_status, duration_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,'principal','anthropic','claude-sonnet-4-5','chat',
		          'pi-native',true,200,true,1,10,20,12345,'gateway','reported',500)`,
		requestID, now, now, f.Org.ID, f.Team.ID, f.Principal.ID, issued.PublicID); err != nil {
		t.Fatalf("insert usage event: %v", err)
	}

	revoked, err := st.MovePrincipal(ctx, "test", f.Org.ID, f.Principal.Slug, otherTeam.Slug)
	if err != nil {
		t.Fatalf("MovePrincipal: %v", err)
	}
	if revoked != 1 {
		t.Fatalf("revoked = %d, want 1", revoked)
	}
	if _, err := st.AuthenticateKey(ctx, issued.Token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("old key after move error = %v", err)
	}

	moved, err := st.PrincipalBySlug(ctx, f.Org.ID, f.Principal.Slug)
	if err != nil || moved.TeamID != otherTeam.ID {
		t.Fatalf("principal after move = %+v, %v", moved, err)
	}

	newKey, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID:       f.Org.ID,
		TeamID:      otherTeam.ID,
		PrincipalID: &f.Principal.ID,
		Label:       "laptop-2",
	})
	if err != nil {
		t.Fatalf("IssueKey after move: %v", err)
	}
	if _, err := st.AuthenticateKey(ctx, newKey.Token); err != nil {
		t.Fatalf("new key auth: %v", err)
	}

	from := now.Add(-time.Minute)
	to := now.Add(time.Minute)
	oldSummary, err := st.UsageSummary(ctx, f.Org.ID, &f.Team.ID, policy.PeriodMonth, from, to)
	if err != nil {
		t.Fatalf("old team summary: %v", err)
	}
	if oldSummary.Totals.Requests != 1 || oldSummary.Totals.InputTokens != 10 || oldSummary.Totals.CostKnownRequests != 1 {
		t.Fatalf("old team summary = %+v", oldSummary.Totals)
	}
	newSummary, err := st.UsageSummary(ctx, f.Org.ID, &otherTeam.ID, policy.PeriodMonth, from, to)
	if err != nil {
		t.Fatalf("new team summary: %v", err)
	}
	if newSummary.Totals.Requests != 0 {
		t.Fatalf("new team summary requests = %d, want 0", newSummary.Totals.Requests)
	}
}

func TestIntegrationAuthRechecksTeamMismatch(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()
	db := testSQL(t)

	otherTeam, err := st.CreateTeam(ctx, "test", f.Org.ID, uniqueSlug("team"), "Other Team", policy.PeriodMonth, monthLimits(1_000_000, 10_000))
	if err != nil {
		t.Fatalf("CreateTeam: %v", err)
	}
	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID:       f.Org.ID,
		TeamID:      f.Team.ID,
		PrincipalID: &f.Principal.ID,
		Label:       "laptop",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}

	// Simulate a missed revocation: move the principal without revoking keys.
	if _, err := db.Exec(`UPDATE principals SET team_id = $1 WHERE id = $2`, otherTeam.ID, f.Principal.ID); err != nil {
		t.Fatalf("raw team move: %v", err)
	}
	if _, err := st.AuthenticateKey(ctx, issued.Token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("authenticate after missed revocation = %v, want ErrUnauthorized", err)
	}
}

func TestIntegrationUsageSummaryMatchesEvents(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()
	db := testSQL(t)

	now := time.Now().UTC()
	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID:       f.Org.ID,
		TeamID:      f.Team.ID,
		PrincipalID: &f.Principal.ID,
		Label:       "metering",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}
	insert := `
		INSERT INTO usage_events (
			request_id, occurred_at, finished_at, org_id, team_id, principal_id, key_id,
			owner_type, provider, model, kind, protocol, stream, status_code, billable,
			requests, input_tokens, output_tokens, cost_microusd, cost_source,
			usage_status, duration_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,'principal',$8,$9,'chat','pi-native',$10,200,true,
		          1,$11,$12,$13,$14,'reported',250)`
	rows := []struct {
		provider, model     string
		stream              bool
		input, output, cost int64
		costSource          string
	}{
		{"anthropic", "claude-sonnet-4-5", true, 100, 200, 150_000, "gateway"},
		{"anthropic", "claude-sonnet-4-5", false, 50, 25, 0, "unknown"},
		{"openai", "gpt-5.2", true, 10, 5, 5_000, "gateway"},
	}
	for _, row := range rows {
		if _, err := db.Exec(insert, uuid.New(), now, now, f.Org.ID, f.Team.ID, f.Principal.ID, issued.PublicID,
			row.provider, row.model, row.stream, row.input, row.output, row.cost, row.costSource); err != nil {
			t.Fatalf("insert usage event: %v", err)
		}
	}
	// A non-billable event must not affect totals.
	if _, err := db.Exec(insert, uuid.New(), now, now, f.Org.ID, f.Team.ID, f.Principal.ID, issued.PublicID,
		"anthropic", "claude-sonnet-4-5", true, 999, 999, 999_000, "gateway"); err != nil {
		t.Fatalf("insert non-billable event: %v", err)
	}
	if _, err := db.Exec(`UPDATE usage_events SET billable = false WHERE input_tokens = 999`); err != nil {
		t.Fatalf("mark non-billable: %v", err)
	}

	summary, err := st.UsageSummary(ctx, f.Org.ID, &f.Team.ID, policy.PeriodMonth, now.Add(-time.Minute), now.Add(time.Minute))
	if err != nil {
		t.Fatalf("UsageSummary: %v", err)
	}
	if summary.Totals.Requests != 3 || summary.Totals.InputTokens != 160 || summary.Totals.OutputTokens != 230 {
		t.Fatalf("totals = %+v", summary.Totals)
	}
	if summary.Totals.CostKnownRequests != 2 {
		t.Fatalf("costKnownRequests = %d, want 2", summary.Totals.CostKnownRequests)
	}
	if summary.Totals.TokenKnownRequests != 3 || summary.Totals.NotReportedRequests != 0 {
		t.Fatalf("token coverage = %d/%d, want 3/0",
			summary.Totals.TokenKnownRequests, summary.Totals.NotReportedRequests)
	}
	if summary.Totals.CostUsd != 0.155 {
		t.Fatalf("costUsd = %v, want 0.155", summary.Totals.CostUsd)
	}
	if len(summary.ByModel) != 2 {
		t.Fatalf("byModel = %+v", summary.ByModel)
	}
	if len(summary.ByPrincipal) != 1 || summary.ByPrincipal[0].PrincipalID != f.Principal.ID.String() {
		t.Fatalf("byPrincipal = %+v", summary.ByPrincipal)
	}
}

func TestIntegrationDisablePrincipal(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()

	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID:       f.Org.ID,
		TeamID:      f.Team.ID,
		PrincipalID: &f.Principal.ID,
		Label:       "laptop",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}
	revoked, err := st.DisablePrincipal(ctx, "test", f.Org.ID, f.Principal.Slug)
	if err != nil || revoked != 1 {
		t.Fatalf("DisablePrincipal = %d, %v", revoked, err)
	}
	if _, err := st.AuthenticateKey(ctx, issued.Token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("disabled principal key error = %v", err)
	}
	principal, err := st.PrincipalBySlug(ctx, f.Org.ID, f.Principal.Slug)
	if err != nil || principal.Status != "disabled" {
		t.Fatalf("principal = %+v, %v", principal, err)
	}
	if _, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID: f.Org.ID, TeamID: f.Team.ID, PrincipalID: &f.Principal.ID, Label: "x",
	}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("issue to disabled principal = %v, want ErrInvalid", err)
	}
}

func TestIntegrationRotateKey(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()

	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID: f.Org.ID, TeamID: f.Team.ID, PrincipalID: &f.Principal.ID, Label: "laptop",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}
	rotated, err := st.RotateKey(ctx, "test", issued.PublicID, time.Hour, time.Hour)
	if err != nil {
		t.Fatalf("RotateKey: %v", err)
	}
	if rotated.PublicID == issued.PublicID || rotated.Token == issued.Token {
		t.Fatal("rotation reused the old key")
	}
	if rotated.RotatedFrom == nil || *rotated.RotatedFrom != issued.PublicID {
		t.Fatalf("rotatedFrom = %v", rotated.RotatedFrom)
	}
	if _, err := st.AuthenticateKey(ctx, rotated.Token); err != nil {
		t.Fatalf("new key auth: %v", err)
	}
	// The old key remains valid during the grace window.
	if _, err := st.AuthenticateKey(ctx, issued.Token); err != nil {
		t.Fatalf("old key during grace: %v", err)
	}
	if _, err := st.RotateKey(ctx, "test", issued.PublicID, time.Hour, time.Hour); !errors.Is(err, ErrConflict) {
		t.Fatalf("second rotation error = %v, want ErrConflict", err)
	}
}

func TestIntegrationDoctorInventory(t *testing.T) {
	st := testStore(t)
	_ = setupFixture(t, st)
	ctx := t.Context()

	inventory, err := st.Inventory(ctx)
	if err != nil {
		t.Fatalf("Inventory: %v", err)
	}
	if inventory.Orgs < 1 || inventory.Teams < 1 || inventory.Principals < 1 {
		t.Fatalf("inventory = %+v", inventory)
	}
	if _, err := st.DoctorWarnings(ctx); err != nil {
		t.Fatalf("DoctorWarnings: %v", err)
	}
}

func TestIntegrationNotReportedUsageIsNeverSynthesized(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()
	db := testSQL(t)

	now := time.Now().UTC()
	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID: f.Org.ID, TeamID: f.Team.ID, PrincipalID: &f.Principal.ID, Label: "acp-worker",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}
	insert := `
		INSERT INTO usage_events (
			request_id, occurred_at, finished_at, org_id, team_id, principal_id, key_id,
			owner_type, provider, model, kind, protocol, stream, status_code, billable,
			requests, input_tokens, output_tokens, cost_microusd, cost_source,
			usage_status, duration_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,'principal','external','acp-worker','chat',
		          'openai-chat',false,200,true,1,$8,$9,$10,'unknown',$11,100)`
	if _, err := db.Exec(insert, uuid.New(), now, now, f.Org.ID, f.Team.ID, f.Principal.ID,
		issued.PublicID, 0, 0, 0, "not_reported"); err != nil {
		t.Fatalf("insert not-reported event: %v", err)
	}

	// The database refuses to record a non-reported event with invented usage.
	if _, err := db.Exec(insert, uuid.New(), now, now, f.Org.ID, f.Team.ID, f.Principal.ID,
		issued.PublicID, 10, 20, 0, "not_reported"); err == nil {
		t.Fatal("database accepted synthesized usage for a not-reported event")
	}

	summary, err := st.UsageSummary(ctx, f.Org.ID, &f.Team.ID, policy.PeriodDay, now.Add(-time.Minute), now.Add(time.Minute))
	if err != nil {
		t.Fatalf("UsageSummary: %v", err)
	}
	if summary.Totals.Requests != 1 {
		t.Fatalf("requests = %d, want 1", summary.Totals.Requests)
	}
	if summary.Totals.InputTokens != 0 || summary.Totals.OutputTokens != 0 {
		t.Fatalf("not-reported tokens = %d/%d, want 0/0", summary.Totals.InputTokens, summary.Totals.OutputTokens)
	}
	if summary.Totals.TokenKnownRequests != 0 || summary.Totals.NotReportedRequests != 1 {
		t.Fatalf("coverage = %d/%d, want 0/1", summary.Totals.TokenKnownRequests, summary.Totals.NotReportedRequests)
	}
}

func TestIntegrationReportingSnapshot(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()
	db := testSQL(t)

	now := time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	issued, err := st.IssueKey(ctx, "test", KeyIssueRequest{
		OrgID: f.Org.ID, TeamID: f.Team.ID, PrincipalID: &f.Principal.ID, Label: "snapshot",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}
	if _, err := db.Exec(`
		INSERT INTO usage_events (
			request_id, occurred_at, finished_at, org_id, team_id, principal_id, key_id,
			owner_type, provider, model, kind, protocol, stream, status_code, billable,
			requests, input_tokens, output_tokens, cost_microusd, cost_source,
			usage_status, duration_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,'principal','anthropic','claude-sonnet-4-5','chat',
		          'pi-native',true,200,true,1,10,20,12345,'gateway','reported',500)`,
		uuid.New(), now, now, f.Org.ID, f.Team.ID, f.Principal.ID, issued.PublicID); err != nil {
		t.Fatalf("insert usage: %v", err)
	}

	board := []reporting.BoardProgressEvent{
		{
			OccurredAt: now.Add(-2 * time.Hour), OrgID: f.Org.ID, TeamID: f.Team.ID,
			PrincipalID: &f.Principal.ID, BoardID: "board-1", ItemID: "item-1",
			ItemKind: reporting.BoardTask, Status: reporting.BoardQueued, ProgressBP: 0, Source: "work",
		},
		{
			OccurredAt: now.Add(-time.Hour), OrgID: f.Org.ID, TeamID: f.Team.ID,
			PrincipalID: &f.Principal.ID, BoardID: "board-1", ItemID: "item-1",
			ItemKind: reporting.BoardTask, Status: reporting.BoardDone, ProgressBP: 10000, Source: "work",
		},
		{
			OccurredAt: now.Add(-90 * time.Minute), OrgID: f.Org.ID, TeamID: f.Team.ID,
			PrincipalID: &f.Principal.ID, BoardID: "board-1", ItemID: "item-2",
			ItemKind: reporting.BoardIssue, Status: reporting.BoardBlocked, ProgressBP: 5000, Source: "work",
		},
	}
	for _, event := range board {
		if err := st.AppendBoardProgress(ctx, event); err != nil {
			t.Fatalf("AppendBoardProgress: %v", err)
		}
	}
	workers := []reporting.WorkerStatusEvent{
		{
			ObservedAt: now.Add(-time.Hour), OrgID: f.Org.ID, TeamID: f.Team.ID,
			WorkerID: "worker-codex", WorkerKind: reporting.WorkerCodex, Transport: reporting.TransportACP,
			Status: reporting.WorkerBusy, TokenReporting: reporting.TokenReported, ActiveTasks: 2,
		},
		{
			ObservedAt: now.Add(-50 * time.Minute), OrgID: f.Org.ID, TeamID: f.Team.ID,
			WorkerID: "worker-claude", WorkerKind: reporting.WorkerClaudeCode, Transport: reporting.TransportACP,
			Status: reporting.WorkerIdle, TokenReporting: reporting.TokenNotReported,
		},
	}
	for _, event := range workers {
		if err := st.AppendWorkerStatus(ctx, event); err != nil {
			t.Fatalf("AppendWorkerStatus: %v", err)
		}
	}

	snapshot, err := st.GenerateSnapshot(ctx, f.Org.ID, &f.Team.ID, reporting.PeriodDay, now)
	if err != nil {
		t.Fatalf("GenerateSnapshot: %v", err)
	}
	if snapshot.Generator != reporting.GeneratorZeroToken || snapshot.ID == "" {
		t.Fatalf("snapshot = %+v", snapshot)
	}
	if snapshot.Totals.Requests != 1 || snapshot.Totals.InputTokens != 10 || snapshot.Totals.OutputTokens != 20 {
		t.Fatalf("snapshot totals = %+v", snapshot.Totals)
	}
	if snapshot.Totals.TokenKnownRequests != 1 || snapshot.Totals.NotReportedRequests != 0 {
		t.Fatalf("snapshot coverage = %+v", snapshot.Totals)
	}
	if snapshot.Board.Events != 3 {
		t.Fatalf("board events = %d, want 3", snapshot.Board.Events)
	}
	if snapshot.Board.ItemsByStatus["done"] != 1 || snapshot.Board.ItemsByStatus["blocked"] != 1 {
		t.Fatalf("board items = %+v", snapshot.Board.ItemsByStatus)
	}
	if snapshot.Workers.Workers != 2 {
		t.Fatalf("workers = %d, want 2", snapshot.Workers.Workers)
	}
	if snapshot.Workers.ByKind["codex"] != 1 || snapshot.Workers.ByKind["claude-code"] != 1 {
		t.Fatalf("workers by kind = %+v", snapshot.Workers.ByKind)
	}
	if snapshot.Workers.TokenReporting["reported"] != 1 || snapshot.Workers.TokenReporting["not_reported"] != 1 {
		t.Fatalf("token reporting = %+v", snapshot.Workers.TokenReporting)
	}

	again, err := st.GenerateSnapshot(ctx, f.Org.ID, &f.Team.ID, reporting.PeriodDay, now)
	if err != nil {
		t.Fatalf("second GenerateSnapshot: %v", err)
	}
	if again.ID != snapshot.ID {
		t.Fatalf("snapshot generation is not idempotent: %s != %s", again.ID, snapshot.ID)
	}
	listed, err := st.ListSnapshots(ctx, f.Org.ID, &f.Team.ID, nil, 10)
	if err != nil {
		t.Fatalf("ListSnapshots: %v", err)
	}
	if len(listed) != 1 || listed[0].ID != snapshot.ID {
		t.Fatalf("listed = %+v", listed)
	}
}
