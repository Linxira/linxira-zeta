package policy

import (
	"fmt"
	"math"
	"time"
)

// Period is a UTC calendar quota period.
type Period string

const (
	PeriodDay   Period = "day"
	PeriodMonth Period = "month"
)

// ParsePeriod validates a period name.
func ParsePeriod(s string) (Period, error) {
	switch Period(s) {
	case PeriodDay, PeriodMonth:
		return Period(s), nil
	default:
		return "", fmt.Errorf("period must be %q or %q, got %q", PeriodDay, PeriodMonth, s)
	}
}

// Limit is one scope's configured limit. A nil field means unlimited for that
// metric.
type Limit struct {
	TokenLimit   *int64
	RequestLimit *int64
}

// UsageTotal is the counter shape shared by admission and read models.
type UsageTotal struct {
	Requests         int64
	InputTokens      int64
	OutputTokens     int64
	CacheReadTokens  int64
	CacheWriteTokens int64
}

// Tokens is the quota-relevant token total: every token class counts.
func (u UsageTotal) Tokens() int64 {
	return u.InputTokens + u.OutputTokens + u.CacheReadTokens + u.CacheWriteTokens
}

// Add accumulates another usage total.
func (u UsageTotal) Add(other UsageTotal) UsageTotal {
	return UsageTotal{
		Requests:         u.Requests + other.Requests,
		InputTokens:      u.InputTokens + other.InputTokens,
		OutputTokens:     u.OutputTokens + other.OutputTokens,
		CacheReadTokens:  u.CacheReadTokens + other.CacheReadTokens,
		CacheWriteTokens: u.CacheWriteTokens + other.CacheWriteTokens,
	}
}

// PeriodStart returns the UTC start of the period containing t.
func PeriodStart(t time.Time, p Period) time.Time {
	t = t.UTC()
	switch p {
	case PeriodMonth:
		return time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.UTC)
	default:
		return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
	}
}

// NextBoundary returns the UTC start of the period after the one containing t.
func NextBoundary(t time.Time, p Period) time.Time {
	start := PeriodStart(t, p)
	switch p {
	case PeriodMonth:
		return start.AddDate(0, 1, 0)
	default:
		return start.AddDate(0, 0, 1)
	}
}

// RetryAfterSeconds is the whole-second wait until the next period boundary,
// never less than one second.
func RetryAfterSeconds(now time.Time, p Period) int64 {
	seconds := math.Ceil(NextBoundary(now, p).Sub(now.UTC()).Seconds())
	if seconds < 1 {
		return 1
	}
	return int64(seconds)
}

// Denial describes a quota rejection. Scope is "org" or "team".
type Denial struct {
	Scope   string
	ResetAt time.Time
}

// Admit checks the settled counters against the configured limits. Admission
// does not reserve tokens, so concurrent in-flight requests may overshoot by
// at most max_inflight_per_key x max_tokens per key. Limits are checked org
// first, then team.
func Admit(now time.Time, p Period, org, team Limit, orgUsed, teamUsed UsageTotal) *Denial {
	reset := NextBoundary(now, p)
	if over(org, orgUsed) {
		return &Denial{Scope: "org", ResetAt: reset}
	}
	if over(team, teamUsed) {
		return &Denial{Scope: "team", ResetAt: reset}
	}
	return nil
}

func over(limit Limit, used UsageTotal) bool {
	if limit.RequestLimit != nil && used.Requests >= *limit.RequestLimit {
		return true
	}
	if limit.TokenLimit != nil && used.Tokens() >= *limit.TokenLimit {
		return true
	}
	return false
}

// ValidateLimits rejects negative limits; nil is unlimited.
func ValidateLimits(limit Limit) error {
	if limit.TokenLimit != nil && *limit.TokenLimit < 0 {
		return fmt.Errorf("token limit must be >= 0")
	}
	if limit.RequestLimit != nil && *limit.RequestLimit < 0 {
		return fmt.Errorf("request limit must be >= 0")
	}
	return nil
}

// ValidateTeamLimit rejects a team limit that exceeds the org limit for the
// same period and metric. A nil team field adds no restriction; a nil org
// field is unlimited and therefore covers any team limit.
func ValidateTeamLimit(org, team Limit) error {
	if err := ValidateLimits(team); err != nil {
		return err
	}
	if org.TokenLimit != nil && team.TokenLimit != nil && *team.TokenLimit > *org.TokenLimit {
		return fmt.Errorf("team token limit %d exceeds org limit %d", *team.TokenLimit, *org.TokenLimit)
	}
	if org.RequestLimit != nil && team.RequestLimit != nil && *team.RequestLimit > *org.RequestLimit {
		return fmt.Errorf("team request limit %d exceeds org limit %d", *team.RequestLimit, *org.RequestLimit)
	}
	return nil
}
