// Package keys implements the zeta-hub bearer token format.
//
// Token: zhk_<26-char Crockford base32 public id>_<43-char base64url secret>
//
// The public id is the unique lookup key; only a SHA-256 hash of the full token
// is stored. SHA-256 is sufficient because the secret is 256 bits of random
// entropy, not a password, and per-request Argon2 cost is unacceptable.
package keys

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
)

const (
	// Prefix is fixed for the 1.x line so secret scanners and clients can
	// recognize hub keys. Changing it requires dual-prefix support.
	Prefix = "zhk_"

	// PublicIDLength is the encoded length of 16 random bytes in Crockford
	// base32 without padding.
	PublicIDLength = 26
	// SecretLength is the encoded length of 32 random bytes in unpadded
	// base64url.
	SecretLength = 43

	publicIDBytes = 16
	secretBytes   = 32

	crockfordAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
)

var (
	// ErrMalformed is returned for any token that does not match the format.
	// Callers must map it to the same 401 as an unknown key.
	ErrMalformed = errors.New("malformed hub key")

	crockford = base32.NewEncoding(crockfordAlphabet).WithPadding(base32.NoPadding)
)

// Token is a freshly generated hub key. Full is the only time the plaintext
// exists; it is never stored, logged, or returned again.
type Token struct {
	PublicID string
	Secret   string
	Full     string
}

// Generate creates a new hub key from crypto/rand.
func Generate() (Token, error) {
	idBytes := make([]byte, publicIDBytes)
	if _, err := rand.Read(idBytes); err != nil {
		return Token{}, fmt.Errorf("generate public id: %w", err)
	}
	secretRaw := make([]byte, secretBytes)
	if _, err := rand.Read(secretRaw); err != nil {
		return Token{}, fmt.Errorf("generate secret: %w", err)
	}

	publicID := crockford.EncodeToString(idBytes)
	secret := base64.RawURLEncoding.EncodeToString(secretRaw)
	return Token{
		PublicID: publicID,
		Secret:   secret,
		Full:     Prefix + publicID + "_" + secret,
	}, nil
}

// Parse validates a presented token and splits it into its public id and
// secret. It does not verify authenticity; use Verify for that.
func Parse(token string) (publicID, secret string, err error) {
	if !strings.HasPrefix(token, Prefix) {
		return "", "", fmt.Errorf("%w: missing %q prefix", ErrMalformed, Prefix)
	}
	rest := strings.TrimPrefix(token, Prefix)
	// Cut at the first underscore: the secret is base64url, whose alphabet
	// also contains "_". Splitting on every underscore would reject roughly
	// half of all valid keys.
	publicID, secret, ok := strings.Cut(rest, "_")
	if !ok || secret == "" {
		return "", "", fmt.Errorf("%w: expected <public-id>_<secret>", ErrMalformed)
	}

	if len(publicID) != PublicIDLength {
		return "", "", fmt.Errorf("%w: public id must be %d characters", ErrMalformed, PublicIDLength)
	}
	for i := range publicID {
		if strings.IndexByte(crockfordAlphabet, publicID[i]) < 0 {
			return "", "", fmt.Errorf("%w: public id contains a character outside Crockford base32", ErrMalformed)
		}
	}
	if len(secret) != SecretLength {
		return "", "", fmt.Errorf("%w: secret must be %d characters", ErrMalformed, SecretLength)
	}
	raw, decodeErr := base64.RawURLEncoding.DecodeString(secret)
	if decodeErr != nil || len(raw) != secretBytes {
		return "", "", fmt.Errorf("%w: secret is not %d bytes of base64url", ErrMalformed, secretBytes)
	}
	return publicID, secret, nil
}

// ValidPublicID reports whether id has the canonical Crockford form used for
// key lookup. Secrets are never accepted here.
func ValidPublicID(id string) bool {
	if len(id) != PublicIDLength {
		return false
	}
	for i := range id {
		if strings.IndexByte(crockfordAlphabet, id[i]) < 0 {
			return false
		}
	}
	return true
}

// Hash returns the SHA-256 digest of the full token that is stored in
// api_keys.secret_hash.
func Hash(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// Verify compares the hash of the presented token with the stored hash in
// constant time.
func Verify(token string, stored []byte) bool {
	if len(stored) != sha256.Size {
		return false
	}
	return subtle.ConstantTimeCompare(Hash(token), stored) == 1
}

// PublicIDFromToken extracts the public id when the token is syntactically
// valid. It exists so request logging can attribute a key without ever
// touching the secret. The returned id is safe to log.
func PublicIDFromToken(token string) (string, bool) {
	id, _, err := Parse(token)
	if err != nil {
		return "", false
	}
	return id, true
}
