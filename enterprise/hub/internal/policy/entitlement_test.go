package policy

import (
	"errors"
	"testing"
)

func TestValidatePattern(t *testing.T) {
	good := []string{"anthropic/*", "anthropic/claude-sonnet-4-5", "openai/gpt-5.2", "google/gemini-2.5-pro"}
	for _, pattern := range good {
		if err := ValidatePattern(pattern); err != nil {
			t.Fatalf("ValidatePattern(%q): %v", pattern, err)
		}
	}
	bad := []string{
		"", "claude-sonnet-4-5", "Anthropic/*", "anthropic/", "/claude",
		"anthropic/claude-*", "anthropic/a/b", "anthropic/*/x",
	}
	for _, pattern := range bad {
		if err := ValidatePattern(pattern); err == nil {
			t.Fatalf("ValidatePattern(%q) succeeded", pattern)
		}
	}
}

func TestPatternMatches(t *testing.T) {
	cases := []struct {
		pattern string
		model   string
		want    bool
	}{
		{"anthropic/*", "anthropic/claude-sonnet-4-5", true},
		{"anthropic/claude-sonnet-4-5", "anthropic/claude-sonnet-4-5", true},
		{"anthropic/claude-sonnet-4-5", "anthropic/claude-opus-4-1", false},
		{"openai/*", "anthropic/claude-sonnet-4-5", false},
		{"anthropic/*", "claude-sonnet-4-5", false},
		{"anthropic/*", "", false},
	}
	for _, tc := range cases {
		if got := PatternMatches(tc.pattern, tc.model); got != tc.want {
			t.Fatalf("PatternMatches(%q, %q) = %t, want %t", tc.pattern, tc.model, got, tc.want)
		}
	}
}

func TestCovers(t *testing.T) {
	cases := []struct {
		outer, inner string
		want         bool
	}{
		{"anthropic/*", "anthropic/claude-sonnet-4-5", true},
		{"anthropic/*", "anthropic/*", true},
		{"anthropic/claude-sonnet-4-5", "anthropic/claude-sonnet-4-5", true},
		{"anthropic/claude-sonnet-4-5", "anthropic/claude-opus-4-1", false},
		{"anthropic/claude-sonnet-4-5", "anthropic/*", false},
		{"openai/*", "anthropic/*", false},
	}
	for _, tc := range cases {
		if got := Covers(tc.outer, tc.inner); got != tc.want {
			t.Fatalf("Covers(%q, %q) = %t, want %t", tc.outer, tc.inner, got, tc.want)
		}
	}
}

func TestAllowedIntersection(t *testing.T) {
	org := []Grant{{ModelPattern: "anthropic/*", ModelKind: "chat"}}
	team := []Grant{{ModelPattern: "anthropic/claude-sonnet-4-5", ModelKind: "chat"}}

	if !Allowed(org, team, "anthropic/claude-sonnet-4-5", "chat") {
		t.Fatal("exact team grant inside the org cap must be allowed")
	}
	if Allowed(org, team, "anthropic/claude-opus-4-1", "chat") {
		t.Fatal("sibling model outside the team grant must be denied")
	}
	if Allowed(org, team, "anthropic/claude-sonnet-4-5", "image") {
		t.Fatal("route kind mismatch must be denied")
	}
	if Allowed(nil, team, "anthropic/claude-sonnet-4-5", "chat") {
		t.Fatal("missing org cap must be denied")
	}
	if Allowed(org, nil, "anthropic/claude-sonnet-4-5", "chat") {
		t.Fatal("missing team grant must be denied")
	}
}

func TestValidateTeamGrant(t *testing.T) {
	org := []Grant{
		{ModelPattern: "anthropic/*", ModelKind: "chat"},
		{ModelPattern: "openai/gpt-5.2", ModelKind: "chat"},
	}
	if err := ValidateTeamGrant(org, "anthropic/claude-sonnet-4-5", "chat"); err != nil {
		t.Fatalf("covered grant rejected: %v", err)
	}
	if err := ValidateTeamGrant(org, "openai/gpt-5.2", "chat"); err != nil {
		t.Fatalf("exact org cap rejected: %v", err)
	}
	err := ValidateTeamGrant(org, "openai/gpt-5.2-mini", "chat")
	if !errors.Is(err, ErrNoCoveringGrant) {
		t.Fatalf("uncovered grant error = %v, want ErrNoCoveringGrant", err)
	}
	if err := ValidateTeamGrant(org, "anthropic/claude-sonnet-4-5", "image"); err == nil {
		t.Fatal("wrong kind must be rejected")
	}
}

func TestValidKind(t *testing.T) {
	for _, kind := range Kinds {
		if !ValidKind(kind) {
			t.Fatalf("ValidKind(%q) = false", kind)
		}
	}
	for _, kind := range []string{"", "completions", "CHAT"} {
		if ValidKind(kind) {
			t.Fatalf("ValidKind(%q) = true", kind)
		}
	}
}
