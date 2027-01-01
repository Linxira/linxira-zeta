package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// Serving-path persistence: entitlement lookup, quota admission counters,
// durable request intent, and idempotent usage settlement.
//
// Every value written here is metadata. No prompt, transcript, model output,
// body, header bag, or URL is ever stored; the schema's column allowlist test
// is the backstop.

// Grants returns the org caps and team grants of one route kind. An empty kind
// loads every kind, which the catalog filter needs because one listing carries
// chat and non-chat rows.
func (s *Store) Grants(ctx context.Context, orgID, teamID uuid.UUID, kind string) (orgGrants, teamGrants []policy.Grant, err error) {
	orgWhere := `org_id = $1`
	orgArgs := []any{orgID}
	if kind != "" {
		orgWhere += ` AND model_kind = $2`
		orgArgs = append(orgArgs, kind)
	}
	orgRows, err := listGrants(ctx, s.pool, `org_entitlements`, orgWhere, orgArgs...)
	if err != nil {
		return nil, nil, err
	}

	teamWhere := `team_id = $1`
	teamArgs := []any{teamID}
	if kind != "" {
		teamWhere += ` AND model_kind = $2`
		teamArgs = append(teamArgs, kind)
	}
	teamRows, err := listGrants(ctx, s.pool, `team_entitlements`, teamWhere, teamArgs...)
	if err != nil {
		return nil, nil, err
	}
	return toPolicyGrants(orgRows), toPolicyGrants(teamRows), nil
}

// PeriodUsage is one configured quota period with the limits of both scopes
// and the settled counters admission compares against.
type PeriodUsage struct {
	Period    policy.Period
	OrgLimit  policy.Limit
	TeamLimit policy.Limit
	OrgUsed   policy.UsageTotal
	TeamUsed  policy.UsageTotal
}

// AdmissionState loads every quota period configured for the org or the team,
// together with its settled counters as of the period containing now. A scope
// with no row for a period contributes an unlimited limit for it.
func (s *Store) AdmissionState(ctx context.Context, orgID, teamID uuid.UUID, now time.Time) ([]PeriodUsage, error) {
	monthStart := policy.PeriodStart(now, policy.PeriodMonth)
	dayStart := policy.PeriodStart(now, policy.PeriodDay)

	const orgQuery = `
		SELECT q.period, q.token_limit, q.request_limit,
		       COALESCE(c.requests, 0), COALESCE(c.input_tokens, 0), COALESCE(c.output_tokens, 0),
		       COALESCE(c.cache_read_tokens, 0), COALESCE(c.cache_write_tokens, 0)
		  FROM org_quotas q
		  LEFT JOIN org_usage_counters c
		         ON c.org_id = q.org_id
		        AND c.period = q.period
		        AND c.period_start = CASE q.period WHEN 'month' THEN $2::timestamptz ELSE $3::timestamptz END
		 WHERE q.org_id = $1
		 ORDER BY q.period`
	const teamQuery = `
		SELECT q.period, q.token_limit, q.request_limit,
		       COALESCE(c.requests, 0), COALESCE(c.input_tokens, 0), COALESCE(c.output_tokens, 0),
		       COALESCE(c.cache_read_tokens, 0), COALESCE(c.cache_write_tokens, 0)
		  FROM team_quotas q
		  LEFT JOIN team_usage_counters c
		         ON c.team_id = q.team_id
		        AND c.period = q.period
		        AND c.period_start = CASE q.period WHEN 'month' THEN $2::timestamptz ELSE $3::timestamptz END
		 WHERE q.team_id = $1 AND q.org_id = $4
		 ORDER BY q.period`

	periods := map[policy.Period]*PeriodUsage{}
	order := make([]policy.Period, 0, 2)

	orgRows, err := s.pool.Query(ctx, orgQuery, orgID, monthStart, dayStart)
	if err != nil {
		return nil, mapErr(err)
	}
	defer orgRows.Close()
	for orgRows.Next() {
		var (
			raw   string
			use   PeriodUsage
			limit policy.Limit
		)
		if err := orgRows.Scan(&raw, &limit.TokenLimit, &limit.RequestLimit,
			&use.OrgUsed.Requests, &use.OrgUsed.InputTokens, &use.OrgUsed.OutputTokens,
			&use.OrgUsed.CacheReadTokens, &use.OrgUsed.CacheWriteTokens); err != nil {
			return nil, mapErr(err)
		}
		period, err := policy.ParsePeriod(raw)
		if err != nil {
			return nil, fmt.Errorf("%w: stored quota period %q", ErrInvalid, raw)
		}
		use.Period = period
		use.OrgLimit = limit
		periods[period] = &use
		order = append(order, period)
	}
	if err := orgRows.Err(); err != nil {
		return nil, mapErr(err)
	}

	teamRows, err := s.pool.Query(ctx, teamQuery, teamID, monthStart, dayStart, orgID)
	if err != nil {
		return nil, mapErr(err)
	}
	defer teamRows.Close()
	for teamRows.Next() {
		var (
			raw   string
			use   PeriodUsage
			limit policy.Limit
		)
		if err := teamRows.Scan(&raw, &limit.TokenLimit, &limit.RequestLimit,
			&use.TeamUsed.Requests, &use.TeamUsed.InputTokens, &use.TeamUsed.OutputTokens,
			&use.TeamUsed.CacheReadTokens, &use.TeamUsed.CacheWriteTokens); err != nil {
			return nil, mapErr(err)
		}
		period, err := policy.ParsePeriod(raw)
		if err != nil {
			return nil, fmt.Errorf("%w: stored quota period %q", ErrInvalid, raw)
		}
		entry, ok := periods[period]
		if !ok {
			entry = &PeriodUsage{Period: period}
			periods[period] = entry
			order = append(order, period)
		}
		entry.TeamLimit = limit
		entry.TeamUsed = use.TeamUsed
	}
	if err := teamRows.Err(); err != nil {
		return nil, mapErr(err)
	}

	out := make([]PeriodUsage, 0, len(order))
	for _, period := range order {
		out = append(out, *periods[period])
	}
	return out, nil
}

// LedgerEntry is the durable intent recorded before the hub contacts the
// gateway. It carries no request data.
type LedgerEntry struct {
	RequestID   uuid.UUID
	StartedAt   time.Time
	OrgID       uuid.UUID
	TeamID      uuid.UUID
	PrincipalID *uuid.UUID
	KeyID       string
	Provider    string
	Model       string
	Kind        string
	Protocol    string
	Stream      bool
	Client      ClientAttribution
}

// ClientAttribution is the optional caller identity copied from the
// attribution headers. Hostname is stored only when the operator enables it.
type ClientAttribution struct {
	InstallID string
	App       string
	Hostname  string
}

func (c ClientAttribution) installID() *string { return nullable(c.InstallID) }
func (c ClientAttribution) app() *string       { return nullable(c.App) }
func (c ClientAttribution) hostname() *string  { return nullable(c.Hostname) }

func nullable(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

// OpenRequest inserts the open ledger row. If this fails the hub must not
// serve the request: unmetered traffic is worse than a 503.
func (s *Store) OpenRequest(ctx context.Context, entry LedgerEntry) error {
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO request_ledger (request_id, started_at, org_id, team_id, principal_id, key_id,
		                            provider, model, kind, protocol, stream, status,
		                            client_install_id, client_app, client_hostname)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'open', $12, $13, $14)`,
		entry.RequestID, entry.StartedAt.UTC(), entry.OrgID, entry.TeamID, entry.PrincipalID,
		entry.KeyID, entry.Provider, entry.Model, entry.Kind, entry.Protocol, entry.Stream,
		entry.Client.installID(), entry.Client.app(), entry.Client.hostname()); err != nil {
		return mapErr(err)
	}
	return nil
}

// Ledger statuses. They mirror the request_ledger CHECK constraint.
const (
	LedgerSettled       = "settled"
	LedgerUpstreamError = "upstream_error"
	LedgerClientAbort   = "client_abort"
	LedgerAbandoned     = "abandoned"
)

// SettleRecord closes one request: the usage event, the admission counters,
// the ledger status, and the key's last-used timestamp, in one transaction.
type SettleRecord struct {
	RequestID   uuid.UUID
	OccurredAt  time.Time // request start
	FinishedAt  time.Time
	OrgID       uuid.UUID
	TeamID      uuid.UUID
	PrincipalID *uuid.UUID
	KeyID       string
	OwnerType   string
	Provider    string
	Model       string
	Kind        string
	Protocol    string
	Stream      bool
	StatusCode  int // 0 when the request never produced a response
	Status      string
	ErrorClass  string
	Billable    bool
	Usage       UsageRecord
	DurationMs  int64
	Client      ClientAttribution
}

// UsageRecord is the body-free usage sample attached to a settle.
type UsageRecord struct {
	Requests         int
	InputTokens      int64
	OutputTokens     int64
	CacheReadTokens  int64
	CacheWriteTokens int64
	CostMicrousd     int64
	CostSource       string
	UsageStatus      string
}

// SettleRequest is idempotent: a second call for the same request id inserts
// no event and updates no counter.
func (s *Store) SettleRequest(ctx context.Context, rec SettleRecord) error {
	switch rec.Status {
	case LedgerSettled, LedgerUpstreamError, LedgerClientAbort, LedgerAbandoned:
	default:
		return fmt.Errorf("%w: unknown ledger status %q", ErrInvalid, rec.Status)
	}
	if rec.Usage.UsageStatus != "reported" {
		// The schema rejects synthesized usage; enforce it here too so a bug
		// surfaces as a hub error rather than a constraint violation.
		u := rec.Usage
		if u.InputTokens != 0 || u.OutputTokens != 0 || u.CacheReadTokens != 0 ||
			u.CacheWriteTokens != 0 || u.CostMicrousd != 0 || u.CostSource != "unknown" {
			return fmt.Errorf("%w: non-reported usage must be zero with cost_source unknown", ErrInvalid)
		}
	}

	// Typed pointers, not `any(nil)`: pgx encodes a nil pointer as SQL NULL
	// with the column's own type, which is what the insert needs.
	var statusCode *int
	if rec.StatusCode != 0 {
		statusCode = &rec.StatusCode
	}

	return s.inTx(ctx, func(tx dbTX) error {
		var eventID int64
		err := tx.QueryRow(ctx, `
			INSERT INTO usage_events (request_id, occurred_at, finished_at, org_id, team_id, principal_id,
			                          key_id, owner_type, provider, model, kind, protocol, stream,
			                          status_code, billable, requests, input_tokens, output_tokens,
			                          cache_read_tokens, cache_write_tokens, cost_microusd, cost_source,
			                          usage_status, duration_ms, client_install_id, client_app,
			                          client_hostname, error_class)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
			        $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
			ON CONFLICT (request_id) DO NOTHING
			RETURNING id`,
			rec.RequestID, rec.OccurredAt.UTC(), rec.FinishedAt.UTC(), rec.OrgID, rec.TeamID,
			rec.PrincipalID, rec.KeyID, rec.OwnerType, rec.Provider, rec.Model, rec.Kind,
			rec.Protocol, rec.Stream, statusCode, rec.Billable, rec.Usage.Requests,
			rec.Usage.InputTokens, rec.Usage.OutputTokens, rec.Usage.CacheReadTokens,
			rec.Usage.CacheWriteTokens, rec.Usage.CostMicrousd, rec.Usage.CostSource,
			rec.Usage.UsageStatus, rec.DurationMs, rec.Client.installID(), rec.Client.app(),
			rec.Client.hostname(), nullable(rec.ErrorClass)).Scan(&eventID)
		inserted := true
		if errors.Is(err, pgx.ErrNoRows) {
			inserted = false
		} else if err != nil {
			return mapErr(err)
		}

		if inserted && rec.Billable {
			for _, period := range []policy.Period{policy.PeriodDay, policy.PeriodMonth} {
				start := policy.PeriodStart(rec.OccurredAt, period)
				if err := bumpOrgCounters(ctx, tx, rec, period, start); err != nil {
					return err
				}
				if err := bumpTeamCounters(ctx, tx, rec, period, start); err != nil {
					return err
				}
			}
		}

		var eventRef *int64
		if inserted {
			eventRef = &eventID
		}
		tag, err := tx.Exec(ctx, `
			UPDATE request_ledger
			   SET status = $2, finished_at = $3, error_class = $4,
			       usage_event_id = COALESCE(usage_event_id, $5)
			 WHERE request_id = $1`,
			rec.RequestID, rec.Status, rec.FinishedAt.UTC(), nullable(rec.ErrorClass), eventRef)
		if err != nil {
			return mapErr(err)
		}
		if tag.RowsAffected() == 0 {
			return fmt.Errorf("%w: request ledger row %s", ErrNotFound, rec.RequestID)
		}

		if _, err := tx.Exec(ctx, `UPDATE api_keys SET last_used_at = now() WHERE public_id = $1`, rec.KeyID); err != nil {
			return mapErr(err)
		}
		return nil
	})
}

func bumpOrgCounters(ctx context.Context, q dbTX, rec SettleRecord, period policy.Period, start time.Time) error {
	_, err := q.Exec(ctx, `
		INSERT INTO org_usage_counters (org_id, period, period_start, requests, input_tokens,
		                                output_tokens, cache_read_tokens, cache_write_tokens, cost_microusd)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		ON CONFLICT (org_id, period, period_start) DO UPDATE
		   SET requests = org_usage_counters.requests + EXCLUDED.requests,
		       input_tokens = org_usage_counters.input_tokens + EXCLUDED.input_tokens,
		       output_tokens = org_usage_counters.output_tokens + EXCLUDED.output_tokens,
		       cache_read_tokens = org_usage_counters.cache_read_tokens + EXCLUDED.cache_read_tokens,
		       cache_write_tokens = org_usage_counters.cache_write_tokens + EXCLUDED.cache_write_tokens,
		       cost_microusd = org_usage_counters.cost_microusd + EXCLUDED.cost_microusd,
		       updated_at = now()`,
		rec.OrgID, string(period), start.UTC(), rec.Usage.Requests, rec.Usage.InputTokens,
		rec.Usage.OutputTokens, rec.Usage.CacheReadTokens, rec.Usage.CacheWriteTokens,
		rec.Usage.CostMicrousd)
	return mapErr(err)
}

func bumpTeamCounters(ctx context.Context, q dbTX, rec SettleRecord, period policy.Period, start time.Time) error {
	_, err := q.Exec(ctx, `
		INSERT INTO team_usage_counters (team_id, org_id, period, period_start, requests, input_tokens,
		                                 output_tokens, cache_read_tokens, cache_write_tokens, cost_microusd)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (team_id, period, period_start) DO UPDATE
		   SET requests = team_usage_counters.requests + EXCLUDED.requests,
		       input_tokens = team_usage_counters.input_tokens + EXCLUDED.input_tokens,
		       output_tokens = team_usage_counters.output_tokens + EXCLUDED.output_tokens,
		       cache_read_tokens = team_usage_counters.cache_read_tokens + EXCLUDED.cache_read_tokens,
		       cache_write_tokens = team_usage_counters.cache_write_tokens + EXCLUDED.cache_write_tokens,
		       cost_microusd = team_usage_counters.cost_microusd + EXCLUDED.cost_microusd,
		       updated_at = now()`,
		rec.TeamID, rec.OrgID, string(period), start.UTC(), rec.Usage.Requests, rec.Usage.InputTokens,
		rec.Usage.OutputTokens, rec.Usage.CacheReadTokens, rec.Usage.CacheWriteTokens,
		rec.Usage.CostMicrousd)
	return mapErr(err)
}

// LedgerRecord is one request_ledger row as an operator sees it. It carries no
// request data, only routing metadata and the settlement outcome.
type LedgerRecord struct {
	RequestID    uuid.UUID  `json:"requestId"`
	StartedAt    time.Time  `json:"startedAt"`
	FinishedAt   *time.Time `json:"finishedAt,omitempty"`
	Status       string     `json:"status"`
	Provider     string     `json:"provider"`
	Model        string     `json:"model"`
	Kind         string     `json:"kind"`
	Protocol     string     `json:"protocol"`
	Stream       bool       `json:"stream"`
	ErrorClass   *string    `json:"errorClass,omitempty"`
	UsageEventID *int64     `json:"usageEventId,omitempty"`
}

// LedgerFilter narrows a ledger listing.
type LedgerFilter struct {
	Status string    // empty means every status
	Since  time.Time // zero means no lower bound
	Limit  int
}

// ListRequests reads the request ledger, newest first. It is the operator view
// for reconciliation: a row that stays "open" is a request the hub admitted
// but never settled.
func (s *Store) ListRequests(ctx context.Context, orgID uuid.UUID, filter LedgerFilter) ([]LedgerRecord, error) {
	if filter.Limit <= 0 || filter.Limit > 1000 {
		filter.Limit = 100
	}
	where := `org_id = $1`
	args := []any{orgID}
	if filter.Status != "" {
		args = append(args, filter.Status)
		where += fmt.Sprintf(` AND status = $%d`, len(args))
	}
	if !filter.Since.IsZero() {
		args = append(args, filter.Since.UTC())
		where += fmt.Sprintf(` AND started_at >= $%d`, len(args))
	}
	args = append(args, filter.Limit)
	rows, err := s.pool.Query(ctx, `
		SELECT request_id, started_at, finished_at, status, provider, model, kind, protocol,
		       stream, error_class, usage_event_id
		  FROM request_ledger
		 WHERE `+where+fmt.Sprintf(`
		 ORDER BY started_at DESC, request_id
		 LIMIT $%d`, len(args)), args...)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	out := make([]LedgerRecord, 0, filter.Limit)
	for rows.Next() {
		var record LedgerRecord
		if err := rows.Scan(&record.RequestID, &record.StartedAt, &record.FinishedAt, &record.Status,
			&record.Provider, &record.Model, &record.Kind, &record.Protocol, &record.Stream,
			&record.ErrorClass, &record.UsageEventID); err != nil {
			return nil, mapErr(err)
		}
		out = append(out, record)
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}
	return out, nil
}
