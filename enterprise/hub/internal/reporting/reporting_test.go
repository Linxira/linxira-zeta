package reporting

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestPeriodStartAndBoundary(t *testing.T) {
	// Thursday 2026-12-31.
	now := time.Date(2026, 12, 31, 23, 30, 0, 0, time.UTC)
	if got, want := PeriodStart(now, PeriodDay), time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("day start = %s, want %s", got, want)
	}
	if got, want := NextBoundary(now, PeriodDay), time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("day boundary = %s, want %s", got, want)
	}
	// Week containing Thursday 2026-12-31 starts Monday 2026-12-28.
	if got, want := PeriodStart(now, PeriodWeek), time.Date(2026, 12, 28, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("week start = %s, want %s", got, want)
	}
	if got, want := NextBoundary(now, PeriodWeek), time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("week boundary = %s, want %s", got, want)
	}

	// Sunday belongs to the week that started the previous Monday.
	sunday := time.Date(2027, 1, 3, 10, 0, 0, 0, time.UTC)
	if got, want := PeriodStart(sunday, PeriodWeek), time.Date(2026, 12, 28, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("Sunday week start = %s, want %s", got, want)
	}
	// Monday starts a new week.
	monday := time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)
	if got, want := PeriodStart(monday, PeriodWeek), monday; !got.Equal(want) {
		t.Fatalf("Monday week start = %s, want %s", got, want)
	}

	// Local time is converted to UTC first.
	loc := time.FixedZone("UTC+8", 8*3600)
	local := time.Date(2026, 12, 31, 7, 0, 0, 0, loc) // 2026-12-30T23:00Z
	if got, want := PeriodStart(local, PeriodDay), time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC); !got.Equal(want) {
		t.Fatalf("local day start = %s, want %s", got, want)
	}
}

func TestParsePeriod(t *testing.T) {
	for _, raw := range []string{"day", "week"} {
		if _, err := ParsePeriod(raw); err != nil {
			t.Fatalf("ParsePeriod(%q): %v", raw, err)
		}
	}
	for _, raw := range []string{"", "month", "DAY"} {
		if _, err := ParsePeriod(raw); err == nil {
			t.Fatalf("ParsePeriod(%q) succeeded", raw)
		}
	}
}

func validBoardEvent() BoardProgressEvent {
	return BoardProgressEvent{
		OccurredAt: time.Now().UTC(),
		OrgID:      uuid.New(),
		TeamID:     uuid.New(),
		BoardID:    "board-1",
		ItemID:     "item-1",
		ItemKind:   BoardTask,
		Status:     BoardInProgress,
		ProgressBP: 5000,
		Source:     "work",
	}
}

func TestBoardProgressValidate(t *testing.T) {
	event := validBoardEvent()
	if err := event.Validate(); err != nil {
		t.Fatalf("valid event rejected: %v", err)
	}
	cases := map[string]func(*BoardProgressEvent){
		"no org":        func(e *BoardProgressEvent) { e.OrgID = uuid.Nil },
		"no team":       func(e *BoardProgressEvent) { e.TeamID = uuid.Nil },
		"empty board":   func(e *BoardProgressEvent) { e.BoardID = "" },
		"empty item":    func(e *BoardProgressEvent) { e.ItemID = "" },
		"bad kind":      func(e *BoardProgressEvent) { e.ItemKind = "epic" },
		"bad status":    func(e *BoardProgressEvent) { e.Status = "sleeping" },
		"progress low":  func(e *BoardProgressEvent) { e.ProgressBP = -1 },
		"progress high": func(e *BoardProgressEvent) { e.ProgressBP = 10001 },
		"bad source":    func(e *BoardProgressEvent) { e.Source = "guess" },
		"no timestamp":  func(e *BoardProgressEvent) { e.OccurredAt = time.Time{} },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			event := validBoardEvent()
			mutate(&event)
			if err := event.Validate(); err == nil {
				t.Fatal("event accepted")
			}
		})
	}
}

func validWorkerEvent() WorkerStatusEvent {
	return WorkerStatusEvent{
		ObservedAt:     time.Now().UTC(),
		OrgID:          uuid.New(),
		TeamID:         uuid.New(),
		WorkerID:       "worker-1",
		WorkerKind:     WorkerCodex,
		Transport:      TransportACP,
		Status:         WorkerBusy,
		TokenReporting: TokenNotReported,
	}
}

func TestWorkerStatusValidate(t *testing.T) {
	event := validWorkerEvent()
	if err := event.Validate(); err != nil {
		t.Fatalf("valid event rejected: %v", err)
	}
	for _, kind := range []WorkerKind{WorkerCodex, WorkerClaudeCode, WorkerAntigravity, WorkerOMP, WorkerPi, WorkerDeepSeekHarness, WorkerOther} {
		event := validWorkerEvent()
		event.WorkerKind = kind
		if err := event.Validate(); err != nil {
			t.Fatalf("kind %q rejected: %v", kind, err)
		}
	}
	for _, reporting := range []TokenReporting{TokenReported, TokenNotReported, TokenNotApplicable} {
		event := validWorkerEvent()
		event.TokenReporting = reporting
		if err := event.Validate(); err != nil {
			t.Fatalf("token reporting %q rejected: %v", reporting, err)
		}
	}
	cases := map[string]func(*WorkerStatusEvent){
		"empty worker":      func(e *WorkerStatusEvent) { e.WorkerID = "" },
		"bad kind":          func(e *WorkerStatusEvent) { e.WorkerKind = "gemini-cli" },
		"bad transport":     func(e *WorkerStatusEvent) { e.Transport = "carrier-pigeon" },
		"bad status":        func(e *WorkerStatusEvent) { e.Status = "hungry" },
		"bad reporting":     func(e *WorkerStatusEvent) { e.TokenReporting = "guessed" },
		"negative tasks":    func(e *WorkerStatusEvent) { e.ActiveTasks = -1 },
		"negative capacity": func(e *WorkerStatusEvent) { e.Capacity = new(-1) },
		"no timestamp":      func(e *WorkerStatusEvent) { e.ObservedAt = time.Time{} },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			event := validWorkerEvent()
			mutate(&event)
			if err := event.Validate(); err == nil {
				t.Fatal("event accepted")
			}
		})
	}
}
