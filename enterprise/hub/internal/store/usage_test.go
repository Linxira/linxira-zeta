package store

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

func TestUsageSummaryJSONShape(t *testing.T) {
	orgID := uuid.MustParse("018f4b7c-0000-7000-8000-000000000001")
	summary := UsageSummary{
		GeneratedAt: 1767225600000,
		Period:      UsagePeriod{Kind: "month", StartMs: 1767225600000, EndMs: 1769817600000},
		Scope:       UsageScope{Kind: "team", ID: "018f4b7c-0000-7000-8000-000000000002"},
		Totals: UsageTotals{
			Requests: 10, InputTokens: 1234, OutputTokens: 5678,
			CostUsd: 0.12, CostKnownRequests: 8,
			TokenKnownRequests: 9, NotReportedRequests: 1,
		},
		ByModel: []ModelUsage{{
			Provider: "anthropic", Model: "claude-sonnet-4-5",
			UsageTotals: UsageTotals{Requests: 10, InputTokens: 1234},
		}},
		ByPrincipal: []PrincipalUsage{{
			PrincipalID: orgID.String(), DisplayName: "Alice",
			UsageTotals: UsageTotals{Requests: 4},
		}},
	}
	raw, err := json.Marshal(summary)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	for _, key := range []string{"generatedAt", "period", "scope", "totals", "byModel", "byPrincipal"} {
		if _, ok := decoded[key]; !ok {
			t.Fatalf("summary missing key %q", key)
		}
	}
	period := decoded["period"].(map[string]any)
	if period["kind"] != "month" || period["startMs"].(float64) != 1767225600000 {
		t.Fatalf("period = %v", period)
	}
	totals := decoded["totals"].(map[string]any)
	if totals["costKnownRequests"].(float64) != 8 {
		t.Fatalf("costKnownRequests = %v", totals["costKnownRequests"])
	}
	if totals["tokenKnownRequests"].(float64) != 9 || totals["notReportedRequests"].(float64) != 1 {
		t.Fatalf("coverage = %v/%v", totals["tokenKnownRequests"], totals["notReportedRequests"])
	}
	if _, ok := totals["costUsd"]; !ok {
		t.Fatal("totals missing costUsd")
	}
	model := decoded["byModel"].([]any)[0].(map[string]any)
	if model["provider"] != "anthropic" || model["model"] != "claude-sonnet-4-5" {
		t.Fatalf("byModel = %v", model)
	}
	principal := decoded["byPrincipal"].([]any)[0].(map[string]any)
	if principal["displayName"] != "Alice" || principal["principalId"] != orgID.String() {
		t.Fatalf("byPrincipal = %v", principal)
	}
}

func TestUsageSummaryRejectsEmptyWindow(t *testing.T) {
	now := time.Now()
	_, err := (&Store{}).UsageSummary(t.Context(), uuid.New(), nil, policy.PeriodDay, now, now)
	if err == nil || !strings.Contains(err.Error(), "before") {
		t.Fatalf("error = %v, want a from<to validation error", err)
	}
}

func TestUsageWhere(t *testing.T) {
	orgID := uuid.New()
	teamID := uuid.New()
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)

	where, args := usageWhere("", orgID, nil, from, to)
	if len(args) != 3 {
		t.Fatalf("args = %v", args)
	}
	for _, fragment := range []string{"org_id = $1", "occurred_at >= $2", "occurred_at < $3", "billable"} {
		if !strings.Contains(where, fragment) {
			t.Fatalf("where %q missing %q", where, fragment)
		}
	}

	where, args = usageWhere("e", orgID, &teamID, from, to)
	if len(args) != 4 {
		t.Fatalf("args = %v", args)
	}
	if !strings.Contains(where, "e.team_id = $4") {
		t.Fatalf("where = %q", where)
	}
}
