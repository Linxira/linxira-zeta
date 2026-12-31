package policy

import (
	"testing"
	"time"
)

func i64(v int64) *int64 { return &v }

func TestPeriodStartAndBoundary(t *testing.T) {
	now := time.Date(2026, 12, 31, 23, 59, 59, 0, time.UTC)

	dayStart := PeriodStart(now, PeriodDay)
	if want := time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC); !dayStart.Equal(want) {
		t.Fatalf("day start = %s, want %s", dayStart, want)
	}
	if want := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC); !NextBoundary(now, PeriodDay).Equal(want) {
		t.Fatalf("day boundary = %s, want %s", NextBoundary(now, PeriodDay), want)
	}

	monthStart := PeriodStart(now, PeriodMonth)
	if want := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC); !monthStart.Equal(want) {
		t.Fatalf("month start = %s, want %s", monthStart, want)
	}
	if want := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC); !NextBoundary(now, PeriodMonth).Equal(want) {
		t.Fatalf("month boundary = %s, want %s", NextBoundary(now, PeriodMonth), want)
	}

	leap := time.Date(2024, 2, 29, 12, 0, 0, 0, time.UTC)
	if want := time.Date(2024, 3, 1, 0, 0, 0, 0, time.UTC); !NextBoundary(leap, PeriodMonth).Equal(want) {
		t.Fatalf("leap month boundary = %s, want %s", NextBoundary(leap, PeriodMonth), want)
	}
}

func TestPeriodStartConvertsToUTC(t *testing.T) {
	loc := time.FixedZone("UTC+8", 8*3600)
	local := time.Date(2026, 12, 31, 7, 30, 0, 0, loc) // 2026-12-30T23:30Z
	start := PeriodStart(local, PeriodDay)
	if want := time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC); !start.Equal(want) {
		t.Fatalf("start = %s, want %s", start, want)
	}
}

func TestRetryAfterSeconds(t *testing.T) {
	now := time.Date(2026, 12, 31, 23, 59, 30, 0, time.UTC)
	if got := RetryAfterSeconds(now, PeriodDay); got != 30 {
		t.Fatalf("day retry-after = %d, want 30", got)
	}
	if got := RetryAfterSeconds(now, PeriodMonth); got != 30 {
		t.Fatalf("month retry-after = %d, want 30", got)
	}
	// Fractional seconds round up; never zero.
	almost := time.Date(2026, 12, 31, 23, 59, 59, 900_000_000, time.UTC)
	if got := RetryAfterSeconds(almost, PeriodDay); got != 1 {
		t.Fatalf("fractional retry-after = %d, want 1", got)
	}
}

func TestUsageTotal(t *testing.T) {
	u := UsageTotal{Requests: 1, InputTokens: 10, OutputTokens: 20, CacheReadTokens: 3, CacheWriteTokens: 4}
	if got := u.Tokens(); got != 37 {
		t.Fatalf("Tokens() = %d, want 37", got)
	}
	sum := u.Add(UsageTotal{Requests: 2, InputTokens: 1})
	if sum.Requests != 3 || sum.InputTokens != 11 || sum.OutputTokens != 20 {
		t.Fatalf("Add = %+v", sum)
	}
	if u.Tokens() != 37 {
		t.Fatal("Add mutated the receiver")
	}
}

func TestAdmit(t *testing.T) {
	now := time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)
	org := Limit{TokenLimit: i64(100), RequestLimit: i64(10)}
	team := Limit{TokenLimit: i64(50), RequestLimit: i64(5)}

	if denial := Admit(now, PeriodMonth, org, team, UsageTotal{Requests: 1}, UsageTotal{Requests: 1}); denial != nil {
		t.Fatalf("under limits denied: %+v", denial)
	}

	denial := Admit(now, PeriodMonth, org, team, UsageTotal{Requests: 10}, UsageTotal{})
	if denial == nil || denial.Scope != "org" {
		t.Fatalf("org request limit denial = %+v, want org", denial)
	}
	if want := time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC); !denial.ResetAt.Equal(want) {
		t.Fatalf("reset = %s, want %s", denial.ResetAt, want)
	}

	denial = Admit(now, PeriodMonth, org, team, UsageTotal{}, UsageTotal{InputTokens: 30, OutputTokens: 20})
	if denial == nil || denial.Scope != "team" {
		t.Fatalf("team token limit denial = %+v, want team", denial)
	}

	// Org is checked first when both are met.
	denial = Admit(now, PeriodMonth, org, team, UsageTotal{Requests: 10}, UsageTotal{Requests: 5})
	if denial == nil || denial.Scope != "org" {
		t.Fatalf("scope order = %+v, want org", denial)
	}

	// Nil limits are unlimited.
	denial = Admit(now, PeriodMonth, Limit{}, Limit{}, UsageTotal{Requests: 1_000_000, InputTokens: 1_000_000}, UsageTotal{})
	if denial != nil {
		t.Fatalf("unlimited denied: %+v", denial)
	}
}

func TestValidateTeamLimit(t *testing.T) {
	org := Limit{TokenLimit: i64(100), RequestLimit: i64(10)}
	if err := ValidateTeamLimit(org, Limit{TokenLimit: i64(100), RequestLimit: i64(10)}); err != nil {
		t.Fatalf("equal limits rejected: %v", err)
	}
	if err := ValidateTeamLimit(org, Limit{TokenLimit: i64(101)}); err == nil {
		t.Fatal("team token limit above org accepted")
	}
	if err := ValidateTeamLimit(org, Limit{RequestLimit: i64(11)}); err == nil {
		t.Fatal("team request limit above org accepted")
	}
	if err := ValidateTeamLimit(org, Limit{}); err != nil {
		t.Fatalf("nil team limits rejected: %v", err)
	}
	if err := ValidateTeamLimit(org, Limit{TokenLimit: i64(-1)}); err == nil {
		t.Fatal("negative team limit accepted")
	}
	if err := ValidateTeamLimit(Limit{}, Limit{TokenLimit: i64(1 << 40)}); err != nil {
		t.Fatalf("unlimited org rejected a team limit: %v", err)
	}
}

func TestParsePeriod(t *testing.T) {
	for _, raw := range []string{"day", "month"} {
		if _, err := ParsePeriod(raw); err != nil {
			t.Fatalf("ParsePeriod(%q): %v", raw, err)
		}
	}
	for _, raw := range []string{"", "week", "DAY"} {
		if _, err := ParsePeriod(raw); err == nil {
			t.Fatalf("ParsePeriod(%q) succeeded", raw)
		}
	}
}
