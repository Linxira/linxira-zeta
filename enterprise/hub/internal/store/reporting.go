package store

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/reporting"
)

// AppendBoardProgress records one opaque Work board observation. Board content
// never enters the hub; only ids, status, and counters do.
func (s *Store) AppendBoardProgress(ctx context.Context, ev reporting.BoardProgressEvent) error {
	if err := ev.Validate(); err != nil {
		return fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	source := ev.Source
	if source == "" {
		source = "work"
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO board_progress_events (
			occurred_at, org_id, team_id, principal_id, board_id, item_id,
			item_kind, status, progress_bp, node_id, worker_id, source
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		ev.OccurredAt.UTC(), ev.OrgID, ev.TeamID, ev.PrincipalID, ev.BoardID, ev.ItemID,
		string(ev.ItemKind), string(ev.Status), ev.ProgressBP,
		nullIfEmpty(ev.NodeID), nullIfEmpty(ev.WorkerID), source)
	return mapErr(err)
}

// AppendWorkerStatus records one heterogeneous worker observation.
func (s *Store) AppendWorkerStatus(ctx context.Context, ev reporting.WorkerStatusEvent) error {
	if err := ev.Validate(); err != nil {
		return fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO worker_status_events (
			observed_at, org_id, team_id, worker_id, worker_kind, node_id,
			transport, status, token_reporting, active_tasks, capacity, error_class
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		ev.ObservedAt.UTC(), ev.OrgID, ev.TeamID, ev.WorkerID, string(ev.WorkerKind),
		nullIfEmpty(ev.NodeID), string(ev.Transport), string(ev.Status), string(ev.TokenReporting),
		ev.ActiveTasks, ev.Capacity, nullIfEmpty(ev.ErrorClass))
	return mapErr(err)
}

// GenerateSnapshot builds a zero-token, body-free aggregate for one org/team
// reporting window from the usage/board/worker metadata tables. It is
// idempotent per scope and period; an existing snapshot is returned unchanged.
func (s *Store) GenerateSnapshot(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID, period reporting.Period, at time.Time) (*reporting.Snapshot, error) {
	if _, err := reporting.ParsePeriod(string(period)); err != nil {
		return nil, fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	start := reporting.PeriodStart(at, period)
	end := reporting.NextBoundary(at, period)

	usage, err := s.UsageSummaryWindow(ctx, orgID, teamID, string(period), start, end)
	if err != nil {
		return nil, err
	}
	board, err := s.boardSummary(ctx, orgID, teamID, start, end)
	if err != nil {
		return nil, err
	}
	workers, err := s.workerSummary(ctx, orgID, teamID, start, end)
	if err != nil {
		return nil, err
	}

	id, err := newID()
	if err != nil {
		return nil, err
	}
	generatedAt := time.Now().UTC()
	snapshot := &reporting.Snapshot{
		ID:            id.String(),
		OrgID:         orgID.String(),
		PeriodKind:    period,
		PeriodStartMs: start.UnixMilli(),
		PeriodEndMs:   end.UnixMilli(),
		GeneratedAtMs: generatedAt.UnixMilli(),
		Generator:     reporting.GeneratorZeroToken,
		Totals: reporting.SnapshotTotals{
			Requests:            usage.Totals.Requests,
			InputTokens:         usage.Totals.InputTokens,
			OutputTokens:        usage.Totals.OutputTokens,
			CacheReadTokens:     usage.Totals.CacheReadTokens,
			CacheWriteTokens:    usage.Totals.CacheWriteTokens,
			CostUsd:             usage.Totals.CostUsd,
			CostKnownRequests:   usage.Totals.CostKnownRequests,
			TokenKnownRequests:  usage.Totals.TokenKnownRequests,
			NotReportedRequests: usage.Totals.NotReportedRequests,
		},
		Board:   board,
		Workers: workers,
	}
	if teamID != nil {
		snapshot.TeamID = teamID.String()
	}

	totalsJSON, err := json.Marshal(snapshot.Totals)
	if err != nil {
		return nil, fmt.Errorf("encode snapshot totals: %w", err)
	}
	boardJSON, err := json.Marshal(snapshot.Board)
	if err != nil {
		return nil, fmt.Errorf("encode snapshot board: %w", err)
	}
	workersJSON, err := json.Marshal(snapshot.Workers)
	if err != nil {
		return nil, fmt.Errorf("encode snapshot workers: %w", err)
	}

	tag, err := s.pool.Exec(ctx, `
		INSERT INTO report_snapshots (
			id, org_id, team_id, period_kind, period_start, period_end,
			generated_at, generator, totals, board, workers
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		ON CONFLICT DO NOTHING`,
		id, orgID, teamID, string(period), start, end, generatedAt,
		reporting.GeneratorZeroToken, totalsJSON, boardJSON, workersJSON)
	if err != nil {
		return nil, mapErr(err)
	}
	if tag.RowsAffected() == 0 {
		existing, err := s.snapshotByScope(ctx, orgID, teamID, period, start)
		if err != nil {
			return nil, err
		}
		return existing, nil
	}
	return snapshot, nil
}

func (s *Store) boardSummary(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID, from, to time.Time) (reporting.BoardSummary, error) {
	where := `org_id = $1 AND occurred_at >= $2 AND occurred_at < $3`
	args := []any{orgID, from.UTC(), to.UTC()}
	if teamID != nil {
		args = append(args, *teamID)
		where += fmt.Sprintf(` AND team_id = $%d`, len(args))
	}

	summary := reporting.BoardSummary{ItemsByStatus: map[string]int64{}}
	if err := s.pool.QueryRow(ctx, `SELECT count(*) FROM board_progress_events WHERE `+where, args...).Scan(&summary.Events); err != nil {
		return reporting.BoardSummary{}, mapErr(err)
	}

	// The snapshot reports the latest observed status per item, not every
	// status transition, so an item moving queued -> done is counted once.
	rows, err := s.pool.Query(ctx, `
		SELECT status, count(*)
		  FROM (
			SELECT DISTINCT ON (board_id, item_id) status, occurred_at, id
			  FROM board_progress_events
			 WHERE `+where+`
			 ORDER BY board_id, item_id, occurred_at DESC, id DESC
		  ) latest
		 GROUP BY status`, args...)
	if err != nil {
		return reporting.BoardSummary{}, mapErr(err)
	}
	defer rows.Close()
	for rows.Next() {
		var status string
		var items int64
		if err := rows.Scan(&status, &items); err != nil {
			return reporting.BoardSummary{}, mapErr(err)
		}
		summary.ItemsByStatus[status] = items
	}
	if err := rows.Err(); err != nil {
		return reporting.BoardSummary{}, mapErr(err)
	}
	return summary, nil
}

func (s *Store) workerSummary(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID, from, to time.Time) (reporting.WorkerSummary, error) {
	query := `
		SELECT worker_kind, status, token_reporting
		  FROM (
			SELECT DISTINCT ON (worker_id)
			       worker_kind, status, token_reporting, observed_at, id
			  FROM worker_status_events
			 WHERE org_id = $1 AND observed_at >= $2 AND observed_at < $3`
	args := []any{orgID, from.UTC(), to.UTC()}
	if teamID != nil {
		args = append(args, *teamID)
		query += fmt.Sprintf(` AND team_id = $%d`, len(args))
	}
	query += `
			  ORDER BY worker_id, observed_at DESC, id DESC
		  ) latest`

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return reporting.WorkerSummary{}, mapErr(err)
	}
	defer rows.Close()

	summary := reporting.WorkerSummary{
		ByKind:         map[string]int64{},
		ByStatus:       map[string]int64{},
		TokenReporting: map[string]int64{},
	}
	for rows.Next() {
		var kind, status, tokenReporting string
		if err := rows.Scan(&kind, &status, &tokenReporting); err != nil {
			return reporting.WorkerSummary{}, mapErr(err)
		}
		summary.Workers++
		summary.ByKind[kind]++
		summary.ByStatus[status]++
		summary.TokenReporting[tokenReporting]++
	}
	if err := rows.Err(); err != nil {
		return reporting.WorkerSummary{}, mapErr(err)
	}
	return summary, nil
}

const snapshotColumns = `id, org_id, team_id, period_kind, period_start, period_end,
	generated_at, generator, totals, board, workers`

func scanSnapshot(row interface{ Scan(dest ...any) error }) (*reporting.Snapshot, error) {
	var (
		id, orgID                           uuid.UUID
		teamPtr                             *uuid.UUID
		periodKind                          string
		periodStart, periodEnd, generatedAt time.Time
		generator                           string
		totalsRaw, boardRaw, workersRaw     []byte
	)
	if err := row.Scan(&id, &orgID, &teamPtr, &periodKind, &periodStart, &periodEnd,
		&generatedAt, &generator, &totalsRaw, &boardRaw, &workersRaw); err != nil {
		return nil, mapErr(err)
	}
	snapshot := &reporting.Snapshot{
		ID:            id.String(),
		OrgID:         orgID.String(),
		PeriodKind:    reporting.Period(periodKind),
		PeriodStartMs: periodStart.UTC().UnixMilli(),
		PeriodEndMs:   periodEnd.UTC().UnixMilli(),
		GeneratedAtMs: generatedAt.UTC().UnixMilli(),
		Generator:     generator,
	}
	if teamPtr != nil {
		snapshot.TeamID = teamPtr.String()
	}
	if err := json.Unmarshal(totalsRaw, &snapshot.Totals); err != nil {
		return nil, fmt.Errorf("decode snapshot totals: %w", err)
	}
	if err := json.Unmarshal(boardRaw, &snapshot.Board); err != nil {
		return nil, fmt.Errorf("decode snapshot board: %w", err)
	}
	if err := json.Unmarshal(workersRaw, &snapshot.Workers); err != nil {
		return nil, fmt.Errorf("decode snapshot workers: %w", err)
	}
	if snapshot.Board.ItemsByStatus == nil {
		snapshot.Board.ItemsByStatus = map[string]int64{}
	}
	if snapshot.Workers.ByKind == nil {
		snapshot.Workers.ByKind = map[string]int64{}
	}
	if snapshot.Workers.ByStatus == nil {
		snapshot.Workers.ByStatus = map[string]int64{}
	}
	if snapshot.Workers.TokenReporting == nil {
		snapshot.Workers.TokenReporting = map[string]int64{}
	}
	return snapshot, nil
}

func (s *Store) snapshotByScope(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID, period reporting.Period, start time.Time) (*reporting.Snapshot, error) {
	snapshot, err := scanSnapshot(s.pool.QueryRow(ctx, `
		SELECT `+snapshotColumns+`
		  FROM report_snapshots
		 WHERE org_id = $1 AND team_id IS NOT DISTINCT FROM $2
		   AND period_kind = $3 AND period_start = $4`,
		orgID, teamID, string(period), start))
	if err != nil {
		return nil, err
	}
	return snapshot, nil
}

// ListSnapshots reads stored snapshots newest period first. A nil period
// returns both daily and weekly snapshots.
func (s *Store) ListSnapshots(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID, period *reporting.Period, limit int) ([]reporting.Snapshot, error) {
	if limit <= 0 || limit > 1000 {
		limit = 50
	}
	where := `org_id = $1`
	args := []any{orgID}
	if teamID != nil {
		args = append(args, *teamID)
		where += fmt.Sprintf(` AND team_id = $%d`, len(args))
	}
	if period != nil {
		args = append(args, string(*period))
		where += fmt.Sprintf(` AND period_kind = $%d`, len(args))
	}
	args = append(args, limit)

	rows, err := s.pool.Query(ctx, `
		SELECT `+snapshotColumns+`
		  FROM report_snapshots
		 WHERE `+where+fmt.Sprintf(`
		 ORDER BY period_start DESC, generated_at DESC
		 LIMIT $%d`, len(args)), args...)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	var snapshots []reporting.Snapshot
	for rows.Next() {
		snapshot, err := scanSnapshot(rows)
		if err != nil {
			return nil, err
		}
		snapshots = append(snapshots, *snapshot)
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}
	return snapshots, nil
}

func nullIfEmpty(value string) any {
	if value == "" {
		return nil
	}
	return value
}
