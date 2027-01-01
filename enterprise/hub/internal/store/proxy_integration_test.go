//go:build integration

package store

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// Serving-path integration tests: entitlement lookup, quota admission over
// settled counters, durable request intent, and idempotent settlement. They
// need a real PostgreSQL; see store_integration_test.go.

// servingFixture is one org/team/principal plus an issued hub key.
type servingFixture struct {
	fixture
	Key *IssuedKey
}

func setupServingFixture(t *testing.T, st *Store) servingFixture {
	t.Helper()
	base := setupFixture(t, st)
	key, err := st.IssueKey(t.Context(), "test", KeyIssueRequest{
		OrgID:       base.Org.ID,
		TeamID:      base.Team.ID,
		PrincipalID: &base.Principal.ID,
		Label:       "serving",
	})
	if err != nil {
		t.Fatalf("IssueKey: %v", err)
	}
	return servingFixture{fixture: base, Key: key}
}

func (f servingFixture) settleRecord(t *testing.T, usage UsageRecord, billable bool) SettleRecord {
	t.Helper()
	now := time.Now().UTC()
	return SettleRecord{
		RequestID:   uuid.Must(uuid.NewV7()),
		OccurredAt:  now,
		FinishedAt:  now.Add(120 * time.Millisecond),
		OrgID:       f.Org.ID,
		TeamID:      f.Team.ID,
		PrincipalID: &f.Principal.ID,
		KeyID:       f.Key.PublicID,
		OwnerType:   "principal",
		Provider:    "anthropic",
		Model:       "claude-sonnet-4-5",
		Kind:        "chat",
		Protocol:    "pi-native",
		Stream:      true,
		StatusCode:  200,
		Status:      LedgerSettled,
		Billable:    billable,
		Usage:       usage,
		DurationMs:  120,
	}
}

func reportedUsage(tokens int64) UsageRecord {
	return UsageRecord{
		Requests:     1,
		InputTokens:  tokens,
		OutputTokens: 0,
		CostMicrousd: 1000,
		CostSource:   "gateway",
		UsageStatus:  "reported",
	}
}

func TestIntegrationGrantsFiltersByKind(t *testing.T) {
	st := testStore(t)
	f := setupFixture(t, st)
	ctx := t.Context()

	if _, err := st.AddOrgGrant(ctx, "test", f.Org.ID, "anthropic/*", "chat"); err != nil {
		t.Fatalf("AddOrgGrant chat: %v", err)
	}
	if _, err := st.AddOrgGrant(ctx, "test", f.Org.ID, "typesafe/*", "judge"); err != nil {
		t.Fatalf("AddOrgGrant judge: %v", err)
	}
	if _, err := st.AddTeamGrant(ctx, "test", f.Org.ID, f.Team.ID, "anthropic/*", "chat"); err != nil {
		t.Fatalf("AddTeamGrant: %v", err)
	}

	org, team, err := st.Grants(ctx, f.Org.ID, f.Team.ID, "chat")
	if err != nil {
		t.Fatalf("Grants(chat): %v", err)
	}
	if len(org) != 1 || org[0].ModelPattern != "anthropic/*" || len(team) != 1 {
		t.Fatalf("chat grants = %+v %+v", org, team)
	}
	if !policy.Allowed(org, team, "anthropic/claude-sonnet-4-5", "chat") {
		t.Fatal("the served model is not allowed by the loaded grants")
	}
	if policy.Allowed(org, team, "anthropic/claude-sonnet-4-5", "judge") {
		t.Fatal("a chat grant authorized a judge route")
	}

	allOrg, allTeam, err := st.Grants(ctx, f.Org.ID, f.Team.ID, "")
	if err != nil {
		t.Fatalf("Grants(all): %v", err)
	}
	if len(allOrg) != 2 || len(allTeam) != 1 {
		t.Fatalf("all grants = %d org, %d team", len(allOrg), len(allTeam))
	}
}

func TestIntegrationAdmissionStateReadsSettledCounters(t *testing.T) {
	st := testStore(t)
	f := setupServingFixture(t, st)
	ctx := t.Context()

	if _, err := st.SetOrgQuota(ctx, "test", f.Org.ID, policy.PeriodMonth, monthLimits(1000, 10)); err != nil {
		t.Fatalf("SetOrgQuota: %v", err)
	}
	if _, err := st.SetTeamQuota(ctx, "test", f.Org.ID, f.Team.ID, policy.PeriodMonth, monthLimits(800, 8)); err != nil {
		t.Fatalf("SetTeamQuota: %v", err)
	}

	state, err := st.AdmissionState(ctx, f.Org.ID, f.Team.ID, time.Now().UTC())
	if err != nil {
		t.Fatalf("AdmissionState: %v", err)
	}
	if len(state) != 1 || state[0].Period != policy.PeriodMonth {
		t.Fatalf("periods = %+v", state)
	}
	if state[0].OrgLimit.TokenLimit == nil || *state[0].OrgLimit.TokenLimit != 1000 {
		t.Fatalf("org limit = %+v", state[0].OrgLimit)
	}
	if state[0].TeamLimit.RequestLimit == nil || *state[0].TeamLimit.RequestLimit != 8 {
		t.Fatalf("team limit = %+v", state[0].TeamLimit)
	}
	if state[0].OrgUsed.Tokens() != 0 || state[0].TeamUsed.Tokens() != 0 {
		t.Fatalf("fresh counters = %+v", state[0])
	}

	if err := st.SettleRequest(ctx, f.settleRecord(t, reportedUsage(500), true)); err != nil {
		t.Fatalf("SettleRequest: %v", err)
	}

	state, err = st.AdmissionState(ctx, f.Org.ID, f.Team.ID, time.Now().UTC())
	if err != nil {
		t.Fatalf("AdmissionState after settle: %v", err)
	}
	if state[0].OrgUsed.Tokens() != 500 || state[0].OrgUsed.Requests != 1 {
		t.Fatalf("org counters = %+v", state[0].OrgUsed)
	}
	if state[0].TeamUsed.Tokens() != 500 || state[0].TeamUsed.Requests != 1 {
		t.Fatalf("team counters = %+v", state[0].TeamUsed)
	}
	if denial := policy.Admit(time.Now(), policy.PeriodMonth, state[0].OrgLimit, state[0].TeamLimit,
		state[0].OrgUsed, state[0].TeamUsed); denial != nil {
		t.Fatalf("admission denied at half the limit: %+v", denial)
	}

	// The team limit is the binding one at 900 tokens.
	if err := st.SettleRequest(ctx, f.settleRecord(t, reportedUsage(400), true)); err != nil {
		t.Fatalf("second SettleRequest: %v", err)
	}
	state, err = st.AdmissionState(ctx, f.Org.ID, f.Team.ID, time.Now().UTC())
	if err != nil {
		t.Fatalf("AdmissionState after two settles: %v", err)
	}
	denial := policy.Admit(time.Now(), policy.PeriodMonth, state[0].OrgLimit, state[0].TeamLimit,
		state[0].OrgUsed, state[0].TeamUsed)
	if denial == nil || denial.Scope != "team" {
		t.Fatalf("denial = %+v, want the team scope", denial)
	}
}

func TestIntegrationSettleIsIdempotent(t *testing.T) {
	st := testStore(t)
	f := setupServingFixture(t, st)
	ctx := t.Context()
	db := testSQL(t)

	record := f.settleRecord(t, reportedUsage(300), true)
	if err := st.OpenRequest(ctx, LedgerEntry{
		RequestID:   record.RequestID,
		StartedAt:   record.OccurredAt,
		OrgID:       record.OrgID,
		TeamID:      record.TeamID,
		PrincipalID: record.PrincipalID,
		KeyID:       record.KeyID,
		Provider:    record.Provider,
		Model:       record.Model,
		Kind:        record.Kind,
		Protocol:    record.Protocol,
		Stream:      record.Stream,
		Client:      ClientAttribution{InstallID: "install-1", App: "zeta"},
	}); err != nil {
		t.Fatalf("OpenRequest: %v", err)
	}

	var status string
	if err := db.QueryRow(`SELECT status FROM request_ledger WHERE request_id = $1`, record.RequestID).Scan(&status); err != nil {
		t.Fatalf("read ledger: %v", err)
	}
	if status != "open" {
		t.Fatalf("ledger status before settle = %q", status)
	}

	if err := st.SettleRequest(ctx, record); err != nil {
		t.Fatalf("SettleRequest: %v", err)
	}
	if err := st.SettleRequest(ctx, record); err != nil {
		t.Fatalf("repeated SettleRequest: %v", err)
	}

	var events, counters int
	if err := db.QueryRow(`SELECT count(*) FROM usage_events WHERE request_id = $1`, record.RequestID).Scan(&events); err != nil {
		t.Fatalf("count events: %v", err)
	}
	if events != 1 {
		t.Fatalf("usage events = %d, want 1", events)
	}
	if err := db.QueryRow(`
		SELECT count(*) FROM org_usage_counters
		 WHERE org_id = $1 AND requests = 1 AND input_tokens = 300`, f.Org.ID).Scan(&counters); err != nil {
		t.Fatalf("count counters: %v", err)
	}
	if counters != 1 {
		t.Fatalf("counter rows with exactly one request = %d, want 1 (double counting)", counters)
	}

	var ledgerStatus string
	var eventID *int64
	if err := db.QueryRow(`SELECT status, usage_event_id FROM request_ledger WHERE request_id = $1`,
		record.RequestID).Scan(&ledgerStatus, &eventID); err != nil {
		t.Fatalf("read settled ledger: %v", err)
	}
	if ledgerStatus != LedgerSettled || eventID == nil {
		t.Fatalf("ledger = %q, event %v", ledgerStatus, eventID)
	}

	var lastUsed *time.Time
	if err := db.QueryRow(`SELECT last_used_at FROM api_keys WHERE public_id = $1`, f.Key.PublicID).Scan(&lastUsed); err != nil {
		t.Fatalf("read last_used_at: %v", err)
	}
	if lastUsed == nil {
		t.Fatal("last_used_at was not recorded")
	}
}

func TestIntegrationNotReportedSettlementStoresZeroTokens(t *testing.T) {
	st := testStore(t)
	f := setupServingFixture(t, st)
	ctx := t.Context()
	db := testSQL(t)

	record := f.settleRecord(t, UsageRecord{
		Requests:    1,
		CostSource:  "unknown",
		UsageStatus: "not_reported",
	}, true)
	if err := st.SettleRequest(ctx, record); err != nil {
		t.Fatalf("SettleRequest: %v", err)
	}

	var tokens int64
	var usageStatus, costSource string
	if err := db.QueryRow(`
		SELECT input_tokens + output_tokens + cache_read_tokens + cache_write_tokens, usage_status, cost_source
		  FROM usage_events WHERE request_id = $1`, record.RequestID).
		Scan(&tokens, &usageStatus, &costSource); err != nil {
		t.Fatalf("read event: %v", err)
	}
	if tokens != 0 || usageStatus != "not_reported" || costSource != "unknown" {
		t.Fatalf("event = tokens %d, %s, %s", tokens, usageStatus, costSource)
	}

	// The store refuses to write tokens for an event that claims not to have
	// observed any.
	bad := f.settleRecord(t, reportedUsage(10), true)
	bad.Usage.UsageStatus = "not_reported"
	if err := st.SettleRequest(ctx, bad); !errors.Is(err, ErrInvalid) {
		t.Fatalf("synthesized usage error = %v, want ErrInvalid", err)
	}
}

func TestIntegrationUpstreamErrorIsRecordedWithoutUsage(t *testing.T) {
	st := testStore(t)
	f := setupServingFixture(t, st)
	ctx := t.Context()

	record := f.settleRecord(t, UsageRecord{CostSource: "unknown", UsageStatus: "not_applicable"}, false)
	record.Status = LedgerUpstreamError
	record.StatusCode = 0
	record.ErrorClass = "upstream_transport"
	if err := st.SettleRequest(ctx, record); err != nil {
		t.Fatalf("SettleRequest: %v", err)
	}

	state, err := st.AdmissionState(ctx, f.Org.ID, f.Team.ID, time.Now().UTC())
	if err != nil {
		t.Fatalf("AdmissionState: %v", err)
	}
	for _, period := range state {
		if period.OrgUsed.Requests != 0 || period.OrgUsed.Tokens() != 0 {
			t.Fatalf("a non-billable failure was counted: %+v", period.OrgUsed)
		}
	}

	summary, err := st.UsageSummary(ctx, f.Org.ID, nil, policy.PeriodMonth,
		policy.PeriodStart(time.Now(), policy.PeriodMonth), policy.NextBoundary(time.Now(), policy.PeriodMonth))
	if err != nil {
		t.Fatalf("UsageSummary: %v", err)
	}
	if summary.Totals.Requests != 0 {
		t.Fatalf("read model counted a failed request: %+v", summary.Totals)
	}
}

func TestIntegrationUsageSummaryReportsUnknownCoverage(t *testing.T) {
	st := testStore(t)
	f := setupServingFixture(t, st)
	ctx := t.Context()

	if err := st.SettleRequest(ctx, f.settleRecord(t, reportedUsage(120), true)); err != nil {
		t.Fatalf("SettleRequest reported: %v", err)
	}
	unknown := f.settleRecord(t, UsageRecord{Requests: 1, CostSource: "unknown", UsageStatus: "not_reported"}, true)
	if err := st.SettleRequest(ctx, unknown); err != nil {
		t.Fatalf("SettleRequest not reported: %v", err)
	}

	now := time.Now().UTC()
	summary, err := st.UsageSummary(ctx, f.Org.ID, nil, policy.PeriodMonth,
		policy.PeriodStart(now, policy.PeriodMonth), policy.NextBoundary(now, policy.PeriodMonth))
	if err != nil {
		t.Fatalf("UsageSummary: %v", err)
	}
	if summary.Totals.Requests != 2 {
		t.Fatalf("requests = %d, want 2", summary.Totals.Requests)
	}
	if summary.Totals.InputTokens != 120 {
		t.Fatalf("input tokens = %d", summary.Totals.InputTokens)
	}
	if summary.Totals.TokenKnownRequests != 1 || summary.Totals.NotReportedRequests != 1 {
		t.Fatalf("coverage = known %d, not reported %d",
			summary.Totals.TokenKnownRequests, summary.Totals.NotReportedRequests)
	}
	if len(summary.ByModel) != 1 || summary.ByModel[0].Model != "claude-sonnet-4-5" {
		t.Fatalf("by model = %+v", summary.ByModel)
	}
}

func TestIntegrationLedgerRequiresAnExistingKey(t *testing.T) {
	st := testStore(t)
	f := setupServingFixture(t, st)
	ctx := t.Context()

	entry := LedgerEntry{
		RequestID: uuid.Must(uuid.NewV7()),
		StartedAt: time.Now().UTC(),
		OrgID:     f.Org.ID,
		TeamID:    f.Team.ID,
		KeyID:     "01ARZ3NDEKTSV4RRFFQ69G5FAW", // not issued
		Provider:  "anthropic",
		Model:     "claude-sonnet-4-5",
		Kind:      "chat",
		Protocol:  "pi-native",
	}
	if err := st.OpenRequest(ctx, entry); err == nil {
		t.Fatal("the ledger accepted a request for an unknown key")
	}
}

func TestIntegrationListRequestsShowsSettlementState(t *testing.T) {
	st := testStore(t)
	f := setupServingFixture(t, st)
	ctx := t.Context()

	settledRecord := f.settleRecord(t, reportedUsage(10), true)
	openRecord := f.settleRecord(t, reportedUsage(5), true)
	openRecord.Status = LedgerSettled
	// Only the first request gets settled; the second stays open on purpose.
	if err := st.OpenRequest(ctx, LedgerEntry{
		RequestID: settledRecord.RequestID, StartedAt: settledRecord.OccurredAt,
		OrgID: settledRecord.OrgID, TeamID: settledRecord.TeamID, PrincipalID: settledRecord.PrincipalID,
		KeyID: settledRecord.KeyID, Provider: settledRecord.Provider, Model: settledRecord.Model,
		Kind: settledRecord.Kind, Protocol: settledRecord.Protocol, Stream: settledRecord.Stream,
	}); err != nil {
		t.Fatalf("OpenRequest settled: %v", err)
	}
	if err := st.OpenRequest(ctx, LedgerEntry{
		RequestID: openRecord.RequestID, StartedAt: openRecord.OccurredAt,
		OrgID: openRecord.OrgID, TeamID: openRecord.TeamID, PrincipalID: openRecord.PrincipalID,
		KeyID: openRecord.KeyID, Provider: openRecord.Provider, Model: openRecord.Model,
		Kind: openRecord.Kind, Protocol: openRecord.Protocol, Stream: openRecord.Stream,
	}); err != nil {
		t.Fatalf("OpenRequest open: %v", err)
	}
	if err := st.SettleRequest(ctx, settledRecord); err != nil {
		t.Fatalf("SettleRequest: %v", err)
	}

	all, err := st.ListRequests(ctx, f.Org.ID, LedgerFilter{Limit: 10})
	if err != nil {
		t.Fatalf("ListRequests: %v", err)
	}
	if len(all) != 2 {
		t.Fatalf("ledger rows = %d, want 2", len(all))
	}
	for _, record := range all {
		if record.Provider != "anthropic" || record.Model != "claude-sonnet-4-5" || !record.Stream {
			t.Fatalf("ledger row = %+v", record)
		}
	}

	open, err := st.ListRequests(ctx, f.Org.ID, LedgerFilter{Status: "open", Limit: 10})
	if err != nil {
		t.Fatalf("ListRequests(open): %v", err)
	}
	if len(open) != 1 || open[0].RequestID != openRecord.RequestID {
		t.Fatalf("open rows = %+v", open)
	}
	if open[0].FinishedAt != nil || open[0].UsageEventID != nil {
		t.Fatalf("an open row claims to be finished: %+v", open[0])
	}

	settled, err := st.ListRequests(ctx, f.Org.ID, LedgerFilter{Status: LedgerSettled, Limit: 10})
	if err != nil {
		t.Fatalf("ListRequests(settled): %v", err)
	}
	if len(settled) != 1 || settled[0].UsageEventID == nil || settled[0].FinishedAt == nil {
		t.Fatalf("settled rows = %+v", settled)
	}
}
