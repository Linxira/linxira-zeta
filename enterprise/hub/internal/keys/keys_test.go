package keys

import (
	"regexp"
	"strings"
	"testing"
)

var tokenPattern = regexp.MustCompile(`^zhk_[0-9A-HJKMNP-TV-Z]{26}_[A-Za-z0-9_-]{43}$`)

func mustGenerate(t *testing.T) Token {
	t.Helper()
	token, err := Generate()
	if err != nil {
		t.Fatalf("Generate: %v", err)
	}
	return token
}

func TestGenerateFormatAndParse(t *testing.T) {
	seen := make(map[string]bool, 256)
	for range 256 {
		token := mustGenerate(t)
		if !tokenPattern.MatchString(token.Full) {
			t.Fatalf("token %q does not match the published format", token.Full)
		}
		if seen[token.PublicID] {
			t.Fatalf("duplicate public id %q", token.PublicID)
		}
		seen[token.PublicID] = true

		publicID, secret, err := Parse(token.Full)
		if err != nil {
			t.Fatalf("Parse(%q): %v", token.Full, err)
		}
		if publicID != token.PublicID || secret != token.Secret {
			t.Fatalf("Parse round trip mismatch: got %q/%q want %q/%q", publicID, secret, token.PublicID, token.Secret)
		}
	}
}

// TestParseSecretContainingUnderscore pins the separator rule: base64url uses
// "_", so only the first underscore after the prefix can be a separator.
func TestParseSecretContainingUnderscore(t *testing.T) {
	publicID := strings.Repeat("0", PublicIDLength)
	secret := strings.Repeat("_", SecretLength)
	token := Prefix + publicID + "_" + secret

	gotID, gotSecret, err := Parse(token)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if gotID != publicID || gotSecret != secret {
		t.Fatalf("got %q/%q", gotID, gotSecret)
	}
	if !Verify(token, Hash(token)) {
		t.Fatal("Verify rejected a well-formed token")
	}
}

func TestParseRejects(t *testing.T) {
	valid := mustGenerate(t)
	validID := valid.PublicID
	cases := map[string]string{
		"empty":            "",
		"no prefix":        strings.TrimPrefix(valid.Full, Prefix),
		"prefix only":      Prefix,
		"missing secret":   Prefix + validID + "_",
		"short secret":     Prefix + validID + "_" + valid.Secret[:SecretLength-1],
		"long secret":      Prefix + validID + "_" + valid.Secret + "A",
		"lowercase id":     Prefix + strings.ToLower(validID) + "_" + valid.Secret,
		"bad id char":      Prefix + "I" + validID[1:] + "_" + valid.Secret,
		"short id":         Prefix + validID[:PublicIDLength-1] + "_" + valid.Secret,
		"bad secret char":  Prefix + validID + "_" + valid.Secret[:SecretLength-1] + "=",
		"secret too short": Prefix + validID + "_",
	}
	for name, token := range cases {
		t.Run(name, func(t *testing.T) {
			if _, _, err := Parse(token); err == nil {
				t.Fatalf("Parse(%q) succeeded, want an error", token)
			}
		})
	}
}

func TestHashAndVerify(t *testing.T) {
	token := mustGenerate(t)
	hash := Hash(token.Full)
	if len(hash) != 32 {
		t.Fatalf("hash length = %d, want 32", len(hash))
	}
	if !Verify(token.Full, hash) {
		t.Fatal("Verify rejected the matching token")
	}

	other := mustGenerate(t)
	if Verify(other.Full, hash) {
		t.Fatal("Verify accepted a different token")
	}
	if Verify(token.Full, nil) || Verify(token.Full, hash[:16]) {
		t.Fatal("Verify accepted a malformed stored hash")
	}
	if Verify(token.Full+"x", hash) {
		t.Fatal("Verify accepted a mutated token")
	}
}

func TestValidPublicID(t *testing.T) {
	token := mustGenerate(t)
	if !ValidPublicID(token.PublicID) {
		t.Fatalf("ValidPublicID(%q) = false", token.PublicID)
	}
	for _, bad := range []string{"", "short", strings.ToLower(token.PublicID), token.Full} {
		if ValidPublicID(bad) {
			t.Fatalf("ValidPublicID(%q) = true", bad)
		}
	}
}

func TestPublicIDFromToken(t *testing.T) {
	token := mustGenerate(t)
	id, ok := PublicIDFromToken(token.Full)
	if !ok || id != token.PublicID {
		t.Fatalf("PublicIDFromToken = %q/%t", id, ok)
	}
	if _, ok := PublicIDFromToken("not-a-key"); ok {
		t.Fatal("PublicIDFromToken accepted garbage")
	}
}
