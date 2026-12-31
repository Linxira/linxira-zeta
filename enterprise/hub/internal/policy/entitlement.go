// Package policy holds the pure authorization and quota rules of the hub:
// org-cap intersection with team grants, route-kind matching, and UTC quota
// periods. No database or HTTP dependency lives here.
package policy

import (
	"errors"
	"fmt"
	"strings"
)

// Kinds are the model route kinds a grant can authorize.
var Kinds = []string{"chat", "judge", "image", "tts", "stt", "embedding", "rerank", "video"}

// Grant is one model grant. Patterns are provider-qualified:
// "anthropic/*" or "anthropic/claude-sonnet-4-5".
type Grant struct {
	ModelPattern string
	ModelKind    string
}

// ValidKind reports whether kind is a known route kind.
func ValidKind(kind string) bool {
	for _, k := range Kinds {
		if k == kind {
			return true
		}
	}
	return false
}

// ValidatePattern rejects anything that is not provider-qualified. Bare model
// ids are deliberately invalid in Stage 1: the hub must never guess a provider.
func ValidatePattern(pattern string) error {
	provider, model, err := splitPattern(pattern)
	if err != nil {
		return err
	}
	if provider != strings.ToLower(provider) {
		return fmt.Errorf("model pattern provider %q must be lowercase", provider)
	}
	if model != "*" && strings.Contains(model, "*") {
		return fmt.Errorf("model pattern %q: wildcard is only allowed as the whole model segment", pattern)
	}
	return nil
}

// SplitModel splits a provider-qualified model id.
func SplitModel(model string) (provider, id string, err error) {
	i := strings.IndexByte(model, '/')
	if i <= 0 || i == len(model)-1 {
		return "", "", fmt.Errorf("model %q must be provider-qualified (provider/id)", model)
	}
	return model[:i], model[i+1:], nil
}

func splitPattern(pattern string) (provider, model string, err error) {
	if strings.Count(pattern, "/") > 1 {
		// A model id may contain "/" (e.g. meta-llama/Llama), but the grant
		// pattern must still be unambiguous. The database CHECK allows one
		// slash only, so mirror that here.
		return "", "", fmt.Errorf("model pattern %q must contain exactly one slash", pattern)
	}
	return SplitModel(pattern)
}

// PatternMatches reports whether a grant pattern authorizes a concrete
// provider-qualified model.
func PatternMatches(pattern, model string) bool {
	grantProvider, grantModel, err := splitPattern(pattern)
	if err != nil {
		return false
	}
	modelProvider, modelID, err := SplitModel(model)
	if err != nil {
		return false
	}
	if grantProvider != modelProvider {
		return false
	}
	return grantModel == "*" || grantModel == modelID
}

// Covers reports whether an outer pattern (an org cap) covers an inner pattern
// (a team grant) for the same route kind.
func Covers(outerPattern, innerPattern string) bool {
	outerProvider, outerModel, err := splitPattern(outerPattern)
	if err != nil {
		return false
	}
	innerProvider, innerModel, err := splitPattern(innerPattern)
	if err != nil {
		return false
	}
	if outerProvider != innerProvider {
		return false
	}
	if outerModel == "*" {
		return true
	}
	return innerModel != "*" && outerModel == innerModel
}

// Allowed applies the intersection rule: the model must be covered by both an
// org cap and a team grant with the matching route kind.
func Allowed(orgGrants, teamGrants []Grant, model, kind string) bool {
	return anyMatch(orgGrants, model, kind) && anyMatch(teamGrants, model, kind)
}

func anyMatch(grants []Grant, model, kind string) bool {
	for _, g := range grants {
		if g.ModelKind == kind && PatternMatches(g.ModelPattern, model) {
			return true
		}
	}
	return false
}

// ErrNoCoveringGrant is returned when a team grant is not covered by the org.
var ErrNoCoveringGrant = errors.New("team grant is not covered by an org grant")

// ValidateTeamGrant checks the team grant against the org caps before the
// insert, so the CLI can produce a precise error instead of a trigger message.
func ValidateTeamGrant(orgGrants []Grant, teamPattern, kind string) error {
	if err := ValidatePattern(teamPattern); err != nil {
		return err
	}
	if !ValidKind(kind) {
		return fmt.Errorf("unknown model kind %q", kind)
	}
	for _, g := range orgGrants {
		if g.ModelKind == kind && Covers(g.ModelPattern, teamPattern) {
			return nil
		}
	}
	return fmt.Errorf("%w: %s (%s)", ErrNoCoveringGrant, teamPattern, kind)
}
