package store

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// UsagePeriod describes the queried window.
type UsagePeriod struct {
	Kind    string `json:"kind"`
	StartMs int64  `json:"startMs"`
	EndMs   int64  `json:"endMs"`
}

// UsageScope is the org or team the summary is scoped to.
type UsageScope struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

// UsageTotals is the metadata aggregate. No content or body is ever included.
type UsageTotals struct {
	Requests            int64   `json:"requests"`
	InputTokens         int64   `json:"inputTokens"`
	OutputTokens        int64   `json:"outputTokens"`
	CacheReadTokens     int64   `json:"cacheReadTokens"`
	CacheWriteTokens    int64   `json:"cacheWriteTokens"`
	CostUsd             float64 `json:"costUsd"`
	CostKnownRequests   int64   `json:"costKnownRequests"`
	TokenKnownRequests  int64   `json:"tokenKnownRequests"`
	NotReportedRequests int64   `json:"notReportedRequests"`
}

// ModelUsage is one provider/model row.
type ModelUsage struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	UsageTotals
}

// PrincipalUsage is one seat row. Team-owned keys report an empty id and a
// display name of "team-owned".
type PrincipalUsage struct {
	PrincipalID string `json:"principalId"`
	DisplayName string `json:"displayName"`
	UsageTotals
}

// UsageSummary is the enterprise usage read model. It deliberately copies the
// field names of the existing client-usage shape instead of reusing the
// provider-quota /v1/usage envelope.
type UsageSummary struct {
	GeneratedAt int64            `json:"generatedAt"`
	Period      UsagePeriod      `json:"period"`
	Scope       UsageScope       `json:"scope"`
	Totals      UsageTotals      `json:"totals"`
	ByModel     []ModelUsage     `json:"byModel"`
	ByPrincipal []PrincipalUsage `json:"byPrincipal"`
}

// UsageSummary aggregates billable usage events in [from, to) for a quota
// period. Callers are responsible for passing the period window they intend;
// the CLI derives it from policy.PeriodStart/NextBoundary.
func (s *Store) UsageSummary(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID, period policy.Period, from, to time.Time) (*UsageSummary, error) {
	return s.UsageSummaryWindow(ctx, orgID, teamID, string(period), from, to)
}

// UsageSummaryWindow is the period-agnostic form used by reporting snapshots,
// which also support weekly windows.
func (s *Store) UsageSummaryWindow(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID, kind string, from, to time.Time) (*UsageSummary, error) {
	if !from.Before(to) {
		return nil, fmt.Errorf("%w: from must be before to", ErrInvalid)
	}
	where, args := usageWhere("", orgID, teamID, from, to)
	principalWhere, _ := usageWhere("e", orgID, teamID, from, to)

	summary := &UsageSummary{
		GeneratedAt: time.Now().UnixMilli(),
		Period: UsagePeriod{
			Kind:    kind,
			StartMs: from.UTC().UnixMilli(),
			EndMs:   to.UTC().UnixMilli(),
		},
		Scope: UsageScope{Kind: "org", ID: orgID.String()},
	}
	if teamID != nil {
		summary.Scope = UsageScope{Kind: "team", ID: teamID.String()}
	}

	totalsQuery := `
		SELECT COALESCE(sum(requests), 0), COALESCE(sum(input_tokens), 0),
		       COALESCE(sum(output_tokens), 0), COALESCE(sum(cache_read_tokens), 0),
		       COALESCE(sum(cache_write_tokens), 0), COALESCE(sum(cost_microusd), 0),
		       count(*) FILTER (WHERE cost_source <> 'unknown'),
		       count(*) FILTER (WHERE usage_status = 'reported'),
		       count(*) FILTER (WHERE usage_status <> 'reported')
		  FROM usage_events
		 WHERE ` + where
	var costMicro int64
	if err := s.pool.QueryRow(ctx, totalsQuery, args...).Scan(
		&summary.Totals.Requests, &summary.Totals.InputTokens, &summary.Totals.OutputTokens,
		&summary.Totals.CacheReadTokens, &summary.Totals.CacheWriteTokens, &costMicro,
		&summary.Totals.CostKnownRequests, &summary.Totals.TokenKnownRequests,
		&summary.Totals.NotReportedRequests); err != nil {
		return nil, mapErr(err)
	}
	summary.Totals.CostUsd = float64(costMicro) / 1_000_000

	modelQuery := `
		SELECT provider, model, COALESCE(sum(requests), 0), COALESCE(sum(input_tokens), 0),
		       COALESCE(sum(output_tokens), 0), COALESCE(sum(cache_read_tokens), 0),
		       COALESCE(sum(cache_write_tokens), 0), COALESCE(sum(cost_microusd), 0),
		       count(*) FILTER (WHERE cost_source <> 'unknown'),
		       count(*) FILTER (WHERE usage_status = 'reported'),
		       count(*) FILTER (WHERE usage_status <> 'reported')
		  FROM usage_events
		 WHERE ` + where + `
		 GROUP BY provider, model
		 ORDER BY COALESCE(sum(requests), 0) DESC, provider, model`
	modelRows, err := s.pool.Query(ctx, modelQuery, args...)
	if err != nil {
		return nil, mapErr(err)
	}
	defer modelRows.Close()
	summary.ByModel = []ModelUsage{}
	for modelRows.Next() {
		var row ModelUsage
		var rowCostMicro int64
		if err := modelRows.Scan(&row.Provider, &row.Model, &row.Requests, &row.InputTokens,
			&row.OutputTokens, &row.CacheReadTokens, &row.CacheWriteTokens, &rowCostMicro,
			&row.CostKnownRequests, &row.TokenKnownRequests, &row.NotReportedRequests); err != nil {
			return nil, mapErr(err)
		}
		row.CostUsd = float64(rowCostMicro) / 1_000_000
		summary.ByModel = append(summary.ByModel, row)
	}
	if err := modelRows.Err(); err != nil {
		return nil, mapErr(err)
	}

	principalQuery := `
		SELECT COALESCE(e.principal_id::text, ''), COALESCE(p.name, 'team-owned'),
		       COALESCE(sum(e.requests), 0), COALESCE(sum(e.input_tokens), 0),
		       COALESCE(sum(e.output_tokens), 0), COALESCE(sum(e.cache_read_tokens), 0),
		       COALESCE(sum(e.cache_write_tokens), 0), COALESCE(sum(e.cost_microusd), 0),
		       count(*) FILTER (WHERE e.cost_source <> 'unknown'),
		       count(*) FILTER (WHERE e.usage_status = 'reported'),
		       count(*) FILTER (WHERE e.usage_status <> 'reported')
		  FROM usage_events e
		  LEFT JOIN principals p ON p.id = e.principal_id
		 WHERE ` + principalWhere + `
		 GROUP BY e.principal_id, p.name
		 ORDER BY COALESCE(sum(e.requests), 0) DESC, COALESCE(p.name, 'team-owned')`
	principalRows, err := s.pool.Query(ctx, principalQuery, args...)
	if err != nil {
		return nil, mapErr(err)
	}
	defer principalRows.Close()
	summary.ByPrincipal = []PrincipalUsage{}
	for principalRows.Next() {
		var row PrincipalUsage
		var rowCostMicro int64
		if err := principalRows.Scan(&row.PrincipalID, &row.DisplayName, &row.Requests, &row.InputTokens,
			&row.OutputTokens, &row.CacheReadTokens, &row.CacheWriteTokens, &rowCostMicro,
			&row.CostKnownRequests, &row.TokenKnownRequests, &row.NotReportedRequests); err != nil {
			return nil, mapErr(err)
		}
		row.CostUsd = float64(rowCostMicro) / 1_000_000
		summary.ByPrincipal = append(summary.ByPrincipal, row)
	}
	if err := principalRows.Err(); err != nil {
		return nil, mapErr(err)
	}
	return summary, nil
}

// usageWhere builds the shared predicate. The optional alias qualifies
// columns for queries that join principals.
func usageWhere(alias string, orgID uuid.UUID, teamID *uuid.UUID, from, to time.Time) (string, []any) {
	prefix := ""
	if alias != "" {
		prefix = alias + "."
	}
	where := prefix + `org_id = $1 AND ` + prefix + `occurred_at >= $2 AND ` + prefix + `occurred_at < $3 AND ` + prefix + `billable`
	args := []any{orgID, from.UTC(), to.UTC()}
	if teamID != nil {
		args = append(args, *teamID)
		where += fmt.Sprintf(` AND %steam_id = $%d`, prefix, len(args))
	}
	return where, args
}
