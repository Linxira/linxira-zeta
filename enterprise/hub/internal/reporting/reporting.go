// Package reporting defines the body-free reporting contracts for the
// /factory leadership view: Work board progress, heterogeneous worker status,
// and zero-token daily/weekly snapshots.
//
// Nothing here calls a model. Snapshots are template aggregates over metadata
// tables; tokens are never inferred. A worker or ACP integration that cannot
// report usage must say not_reported/not_applicable and carry zero usage.
package reporting

import (
	"fmt"
	"time"

	"github.com/google/uuid"
)

// Period is a reporting window. Quotas intentionally stay day/month; reports
// additionally support ISO-style weeks starting Monday UTC.
type Period string

const (
	PeriodDay  Period = "day"
	PeriodWeek Period = "week"
)

// ParsePeriod validates a reporting period.
func ParsePeriod(raw string) (Period, error) {
	switch Period(raw) {
	case PeriodDay, PeriodWeek:
		return Period(raw), nil
	default:
		return "", fmt.Errorf("reporting period must be %q or %q, got %q", PeriodDay, PeriodWeek, raw)
	}
}

// PeriodStart returns the UTC start of the reporting window containing t.
// Weeks start on Monday at 00:00 UTC.
func PeriodStart(t time.Time, p Period) time.Time {
	t = t.UTC()
	day := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
	if p == PeriodWeek {
		offset := (int(day.Weekday()) + 6) % 7 // Monday=0 ... Sunday=6
		return day.AddDate(0, 0, -offset)
	}
	return day
}

// NextBoundary returns the UTC start of the window after the one containing t.
func NextBoundary(t time.Time, p Period) time.Time {
	start := PeriodStart(t, p)
	if p == PeriodWeek {
		return start.AddDate(0, 0, 7)
	}
	return start.AddDate(0, 0, 1)
}

// BoardItemKind classifies a board item without importing the board schema.
type BoardItemKind string

const (
	BoardTask      BoardItemKind = "task"
	BoardMilestone BoardItemKind = "milestone"
	BoardReview    BoardItemKind = "review"
	BoardIssue     BoardItemKind = "issue"
	BoardOther     BoardItemKind = "other"
)

// BoardStatus is the coarse progress state mirrored from Work.
type BoardStatus string

const (
	BoardQueued     BoardStatus = "queued"
	BoardInProgress BoardStatus = "in_progress"
	BoardBlocked    BoardStatus = "blocked"
	BoardDone       BoardStatus = "done"
	BoardFailed     BoardStatus = "failed"
	BoardCancelled  BoardStatus = "cancelled"
)

// BoardProgressEvent is one opaque progress observation. It carries ids and
// counters only; no task text, prompt, transcript, or file content.
type BoardProgressEvent struct {
	OccurredAt  time.Time
	OrgID       uuid.UUID
	TeamID      uuid.UUID
	PrincipalID *uuid.UUID
	BoardID     string
	ItemID      string
	ItemKind    BoardItemKind
	Status      BoardStatus
	ProgressBP  int // basis points, 0..10000
	NodeID      string
	WorkerID    string
	Source      string
}

// Validate checks the event before it reaches PostgreSQL.
func (e BoardProgressEvent) Validate() error {
	if e.OrgID == uuid.Nil || e.TeamID == uuid.Nil {
		return fmt.Errorf("board progress requires org and team ids")
	}
	if e.BoardID == "" || len(e.BoardID) > 200 {
		return fmt.Errorf("board id must be 1-200 characters")
	}
	if e.ItemID == "" || len(e.ItemID) > 200 {
		return fmt.Errorf("item id must be 1-200 characters")
	}
	if !validBoardItemKind(e.ItemKind) {
		return fmt.Errorf("unknown board item kind %q", e.ItemKind)
	}
	if !validBoardStatus(e.Status) {
		return fmt.Errorf("unknown board status %q", e.Status)
	}
	if e.ProgressBP < 0 || e.ProgressBP > 10000 {
		return fmt.Errorf("progress basis points must be 0..10000")
	}
	if e.OccurredAt.IsZero() {
		return fmt.Errorf("occurred_at is required")
	}
	switch e.Source {
	case "", "work", "hub", "import", "other":
	default:
		return fmt.Errorf("unknown board progress source %q", e.Source)
	}
	return nil
}

func validBoardItemKind(kind BoardItemKind) bool {
	switch kind {
	case BoardTask, BoardMilestone, BoardReview, BoardIssue, BoardOther:
		return true
	}
	return false
}

func validBoardStatus(status BoardStatus) bool {
	switch status {
	case BoardQueued, BoardInProgress, BoardBlocked, BoardDone, BoardFailed, BoardCancelled:
		return true
	}
	return false
}

// WorkerKind is the first-level heterogeneous worker family.
type WorkerKind string

const (
	WorkerCodex           WorkerKind = "codex"
	WorkerClaudeCode      WorkerKind = "claude-code"
	WorkerAntigravity     WorkerKind = "antigravity"
	WorkerOMP             WorkerKind = "omp"
	WorkerPi              WorkerKind = "pi"
	WorkerDeepSeekHarness WorkerKind = "deepseek-harness"
	WorkerOther           WorkerKind = "other"
)

// WorkerTransport records how the worker is attached. ACP is a transport, not
// a worker kind.
type WorkerTransport string

const (
	TransportNative WorkerTransport = "native"
	TransportACP    WorkerTransport = "acp"
	TransportHTTP   WorkerTransport = "http"
	TransportOther  WorkerTransport = "other"
)

// WorkerStatus is the observed worker state.
type WorkerStatus string

const (
	WorkerOnline   WorkerStatus = "online"
	WorkerBusy     WorkerStatus = "busy"
	WorkerIdle     WorkerStatus = "idle"
	WorkerDegraded WorkerStatus = "degraded"
	WorkerOffline  WorkerStatus = "offline"
	WorkerUnknown  WorkerStatus = "unknown"
)

// TokenReporting states whether a worker can return token usage.
//
//   - reported: the worker emits token/cost data; usage events may be reported.
//   - not_reported: the worker exists but does not return usage; never infer it.
//   - not_applicable: usage is meaningless for this worker (e.g. an external
//     ACP agent whose provider bills separately).
type TokenReporting string

const (
	TokenReported      TokenReporting = "reported"
	TokenNotReported   TokenReporting = "not_reported"
	TokenNotApplicable TokenReporting = "not_applicable"
)

// WorkerStatusEvent is one worker observation.
type WorkerStatusEvent struct {
	ObservedAt     time.Time
	OrgID          uuid.UUID
	TeamID         uuid.UUID
	WorkerID       string
	WorkerKind     WorkerKind
	NodeID         string
	Transport      WorkerTransport
	Status         WorkerStatus
	TokenReporting TokenReporting
	ActiveTasks    int
	Capacity       *int
	ErrorClass     string
}

// Validate checks the event before it reaches PostgreSQL.
func (e WorkerStatusEvent) Validate() error {
	if e.OrgID == uuid.Nil || e.TeamID == uuid.Nil {
		return fmt.Errorf("worker status requires org and team ids")
	}
	if e.WorkerID == "" || len(e.WorkerID) > 200 {
		return fmt.Errorf("worker id must be 1-200 characters")
	}
	if !validWorkerKind(e.WorkerKind) {
		return fmt.Errorf("unknown worker kind %q", e.WorkerKind)
	}
	if !validTransport(e.Transport) {
		return fmt.Errorf("unknown worker transport %q", e.Transport)
	}
	if !validWorkerStatus(e.Status) {
		return fmt.Errorf("unknown worker status %q", e.Status)
	}
	if !validTokenReporting(e.TokenReporting) {
		return fmt.Errorf("unknown token reporting %q", e.TokenReporting)
	}
	if e.ActiveTasks < 0 {
		return fmt.Errorf("active tasks must be >= 0")
	}
	if e.Capacity != nil && *e.Capacity < 0 {
		return fmt.Errorf("capacity must be >= 0")
	}
	if e.ObservedAt.IsZero() {
		return fmt.Errorf("observed_at is required")
	}
	return nil
}

func validWorkerKind(kind WorkerKind) bool {
	switch kind {
	case WorkerCodex, WorkerClaudeCode, WorkerAntigravity, WorkerOMP, WorkerPi, WorkerDeepSeekHarness, WorkerOther:
		return true
	}
	return false
}

func validTransport(transport WorkerTransport) bool {
	switch transport {
	case TransportNative, TransportACP, TransportHTTP, TransportOther:
		return true
	}
	return false
}

func validWorkerStatus(status WorkerStatus) bool {
	switch status {
	case WorkerOnline, WorkerBusy, WorkerIdle, WorkerDegraded, WorkerOffline, WorkerUnknown:
		return true
	}
	return false
}

func validTokenReporting(value TokenReporting) bool {
	switch value {
	case TokenReported, TokenNotReported, TokenNotApplicable:
		return true
	}
	return false
}

// BoardSummary is the template aggregate of board progress for a window.
type BoardSummary struct {
	Events        int64            `json:"events"`
	ItemsByStatus map[string]int64 `json:"itemsByStatus"`
}

// WorkerSummary aggregates the latest observation per worker in the window.
type WorkerSummary struct {
	Workers        int64            `json:"workers"`
	ByKind         map[string]int64 `json:"byKind"`
	ByStatus       map[string]int64 `json:"byStatus"`
	TokenReporting map[string]int64 `json:"tokenReporting"`
}

// SnapshotTotals mirrors the usage read model and adds explicit coverage.
type SnapshotTotals struct {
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

// Snapshot is a zero-token, body-free aggregate for one org/team window.
// IDs and times are strings/milliseconds to keep the JSON contract explicit.
type Snapshot struct {
	ID            string         `json:"id"`
	OrgID         string         `json:"orgId"`
	TeamID        string         `json:"teamId,omitempty"`
	PeriodKind    Period         `json:"periodKind"`
	PeriodStartMs int64          `json:"periodStartMs"`
	PeriodEndMs   int64          `json:"periodEndMs"`
	GeneratedAtMs int64          `json:"generatedAtMs"`
	Generator     string         `json:"generator"`
	Totals        SnapshotTotals `json:"totals"`
	Board         BoardSummary   `json:"board"`
	Workers       WorkerSummary  `json:"workers"`
}

// GeneratorZeroToken is the only generator in this stage. It records that the
// snapshot came from records and templates, with no model call.
const GeneratorZeroToken = "hub-zero-token-v1"
