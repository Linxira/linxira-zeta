package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/keys"
)

// Key is the public metadata of a hub key. It never contains the secret or
// its hash.
type Key struct {
	ID           uuid.UUID  `json:"id"`
	OrgID        uuid.UUID  `json:"orgId"`
	TeamID       uuid.UUID  `json:"teamId"`
	PrincipalID  *uuid.UUID `json:"principalId,omitempty"`
	OwnerType    string     `json:"ownerType"`
	PublicID     string     `json:"publicId"`
	Label        string     `json:"label"`
	CreatedAt    time.Time  `json:"createdAt"`
	CreatedBy    string     `json:"createdBy"`
	ExpiresAt    *time.Time `json:"expiresAt,omitempty"`
	RevokedAt    *time.Time `json:"revokedAt,omitempty"`
	RevokeReason *string    `json:"revokeReason,omitempty"`
	RotatedFrom  *string    `json:"rotatedFrom,omitempty"`
	LastUsedAt   *time.Time `json:"lastUsedAt,omitempty"`
	Status       string     `json:"status"`
}

const keyColumns = `id, org_id, team_id, principal_id, owner_type, public_id, label,
	created_at, created_by, expires_at, revoked_at, revoke_reason, rotated_from, last_used_at`

func scanKey(row interface{ Scan(dest ...any) error }) (*Key, error) {
	var k Key
	if err := row.Scan(&k.ID, &k.OrgID, &k.TeamID, &k.PrincipalID, &k.OwnerType, &k.PublicID,
		&k.Label, &k.CreatedAt, &k.CreatedBy, &k.ExpiresAt, &k.RevokedAt, &k.RevokeReason,
		&k.RotatedFrom, &k.LastUsedAt); err != nil {
		return nil, mapErr(err)
	}
	k.computeStatus(time.Now())
	return &k, nil
}

func (k *Key) computeStatus(now time.Time) {
	switch {
	case k.RevokedAt != nil:
		k.Status = "revoked"
	case k.ExpiresAt != nil && !k.ExpiresAt.After(now):
		k.Status = "expired"
	default:
		k.Status = "active"
	}
}

// IssuedKey is a key plus its one-time plaintext token.
type IssuedKey struct {
	Key
	Token string `json:"token"`
}

// KeyIssueRequest describes a principal or team-owned key.
type KeyIssueRequest struct {
	OrgID       uuid.UUID
	TeamID      uuid.UUID
	PrincipalID *uuid.UUID
	Label       string
	ExpiresAt   *time.Time
}

// IssueKey creates a key. The plaintext token is returned only here; the store
// persists nothing but its SHA-256 hash.
func (s *Store) IssueKey(ctx context.Context, actor string, req KeyIssueRequest) (*IssuedKey, error) {
	if len(req.Label) == 0 || len(req.Label) > 100 {
		return nil, fmt.Errorf("%w: label must be 1-100 characters", ErrInvalid)
	}
	if req.ExpiresAt != nil && !req.ExpiresAt.After(time.Now()) {
		return nil, fmt.Errorf("%w: expires_at must be in the future", ErrInvalid)
	}
	ownerType := "team"
	if req.PrincipalID != nil {
		ownerType = "principal"
	}

	token, err := keys.Generate()
	if err != nil {
		return nil, err
	}

	var issued *IssuedKey
	err = s.inTx(ctx, func(tx dbTX) error {
		var orgStatus, teamStatus string
		if err := tx.QueryRow(ctx, `
			SELECT o.status, t.status
			  FROM teams t JOIN orgs o ON o.id = t.org_id
			 WHERE t.id = $1 AND t.org_id = $2`, req.TeamID, req.OrgID).Scan(&orgStatus, &teamStatus); err != nil {
			return mapErr(err)
		}
		if orgStatus != "active" || teamStatus != "active" {
			return fmt.Errorf("%w: org and team must be active", ErrInvalid)
		}
		if req.PrincipalID != nil {
			var principalTeam uuid.UUID
			var principalStatus string
			if err := tx.QueryRow(ctx, `SELECT team_id, status FROM principals WHERE id = $1 AND org_id = $2`, *req.PrincipalID, req.OrgID).
				Scan(&principalTeam, &principalStatus); err != nil {
				return mapErr(err)
			}
			if principalStatus != "active" {
				return fmt.Errorf("%w: principal is disabled", ErrInvalid)
			}
			if principalTeam != req.TeamID {
				return fmt.Errorf("%w: principal belongs to a different team", ErrInvalid)
			}
		}

		id, err := newID()
		if err != nil {
			return err
		}
		const insert = `
			INSERT INTO api_keys (id, org_id, team_id, principal_id, owner_type, public_id, secret_hash,
			                      hash_algo, label, created_by, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, 'sha256', $8, $9, $10)
			RETURNING ` + keyColumns
		key, err := scanKey(tx.QueryRow(ctx, insert, id, req.OrgID, req.TeamID, req.PrincipalID, ownerType,
			token.PublicID, keys.Hash(token.Full), req.Label, actor, req.ExpiresAt))
		if err != nil {
			return err
		}
		issued = &IssuedKey{Key: *key, Token: token.Full}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &req.OrgID,
			TeamID:     &req.TeamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "key.issue",
			TargetKind: "key",
			TargetID:   token.PublicID,
			Metadata: map[string]any{
				"label":       req.Label,
				"ownerType":   ownerType,
				"principalId": req.PrincipalID,
				"expiresAt":   req.ExpiresAt,
			},
		})
	})
	if err != nil {
		return nil, err
	}
	return issued, nil
}

// KeyFilter narrows a key listing. Empty status means all keys.
type KeyFilter struct {
	OrgID       uuid.UUID
	TeamID      *uuid.UUID
	PrincipalID *uuid.UUID
	Status      string // active, revoked, expired
	Limit       int
}

// ListKeys returns key metadata only.
func (s *Store) ListKeys(ctx context.Context, filter KeyFilter) ([]Key, error) {
	if filter.Limit <= 0 || filter.Limit > 1000 {
		filter.Limit = 200
	}
	where := `org_id = $1`
	args := []any{filter.OrgID}
	if filter.TeamID != nil {
		args = append(args, *filter.TeamID)
		where += fmt.Sprintf(` AND team_id = $%d`, len(args))
	}
	if filter.PrincipalID != nil {
		args = append(args, *filter.PrincipalID)
		where += fmt.Sprintf(` AND principal_id = $%d`, len(args))
	}
	switch filter.Status {
	case "":
	case "active":
		where += ` AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`
	case "revoked":
		where += ` AND revoked_at IS NOT NULL`
	case "expired":
		where += ` AND revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= now()`
	default:
		return nil, fmt.Errorf("%w: status must be active, revoked, or expired", ErrInvalid)
	}
	args = append(args, filter.Limit)
	query := `SELECT ` + keyColumns + ` FROM api_keys WHERE ` + where +
		fmt.Sprintf(` ORDER BY created_at DESC, public_id LIMIT $%d`, len(args))

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	var out []Key
	for rows.Next() {
		key, err := scanKey(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *key)
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}
	return out, nil
}

// RotateKey issues a replacement key with the same owner and shortens the old
// key's expiry to the rotation grace window.
func (s *Store) RotateKey(ctx context.Context, actor, publicID string, grace, ttl time.Duration) (*IssuedKey, error) {
	if grace <= 0 {
		return nil, fmt.Errorf("%w: grace must be positive", ErrInvalid)
	}
	if ttl <= 0 {
		return nil, fmt.Errorf("%w: ttl must be positive", ErrInvalid)
	}
	now := time.Now().UTC()
	token, err := keys.Generate()
	if err != nil {
		return nil, err
	}

	var issued *IssuedKey
	err = s.inTx(ctx, func(tx dbTX) error {
		var (
			oldID            uuid.UUID
			orgID, teamID    uuid.UUID
			principalID      *uuid.UUID
			ownerType, label string
			oldExpiresAt     *time.Time
			revokedAt        *time.Time
		)
		if err := tx.QueryRow(ctx, `
			SELECT id, org_id, team_id, principal_id, owner_type, label, expires_at, revoked_at
			  FROM api_keys WHERE public_id = $1 FOR UPDATE`, publicID).
			Scan(&oldID, &orgID, &teamID, &principalID, &ownerType, &label, &oldExpiresAt, &revokedAt); err != nil {
			return mapErr(err)
		}
		if revokedAt != nil {
			return fmt.Errorf("%w: key is revoked", ErrInvalid)
		}
		if oldExpiresAt != nil && !oldExpiresAt.After(now) {
			return fmt.Errorf("%w: key is expired; issue a new key instead", ErrInvalid)
		}

		newExpires := now.Add(ttl)
		oldPublicID := publicID
		newIDValue, err := newID()
		if err != nil {
			return err
		}
		const insert = `
			INSERT INTO api_keys (id, org_id, team_id, principal_id, owner_type, public_id, secret_hash,
			                      hash_algo, label, created_by, expires_at, rotated_from)
			VALUES ($1, $2, $3, $4, $5, $6, $7, 'sha256', $8, $9, $10, $11)
			RETURNING ` + keyColumns
		key, err := scanKey(tx.QueryRow(ctx, insert, newIDValue, orgID, teamID, principalID, ownerType,
			token.PublicID, keys.Hash(token.Full), label, actor, &newExpires, &oldPublicID))
		if err != nil {
			return err
		}
		issued = &IssuedKey{Key: *key, Token: token.Full}

		graceEnd := now.Add(grace)
		if _, err := tx.Exec(ctx, `
			UPDATE api_keys
			   SET expires_at = LEAST(COALESCE(expires_at, $2), $2)
			 WHERE public_id = $1`, publicID, graceEnd); err != nil {
			return mapErr(err)
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "key.rotate",
			TargetKind: "key",
			TargetID:   publicID,
			Metadata: map[string]any{
				"oldPublicId": publicID,
				"newPublicId": token.PublicID,
				"grace":       grace.String(),
			},
		})
	})
	if err != nil {
		return nil, err
	}
	return issued, nil
}

// RevokeKey revokes a key immediately.
func (s *Store) RevokeKey(ctx context.Context, actor, publicID, reason string) error {
	if reason == "" {
		return fmt.Errorf("%w: revoke reason is required", ErrInvalid)
	}
	return s.inTx(ctx, func(tx dbTX) error {
		var orgID, teamID uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT org_id, team_id FROM api_keys WHERE public_id = $1`, publicID).Scan(&orgID, &teamID); err != nil {
			return mapErr(err)
		}
		tag, err := tx.Exec(ctx, `
			UPDATE api_keys
			   SET revoked_at = now(), revoked_by = $2, revoke_reason = $3
			 WHERE public_id = $1 AND revoked_at IS NULL`, publicID, actor, reason)
		if err != nil {
			return mapErr(err)
		}
		if tag.RowsAffected() == 0 {
			return fmt.Errorf("%w: key is already revoked", ErrConflict)
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "key.revoke",
			TargetKind: "key",
			TargetID:   publicID,
			Metadata:   map[string]any{"reason": reason},
		})
	})
}

// AuthContext is the resolved identity of a presented key.
type AuthContext struct {
	Org       Org
	Team      Team
	Principal *Principal
	Key       Key
}

// AuthenticateKey verifies a bearer token and re-checks ownership. The key's
// team must still match the principal's team, so a missed revocation cannot
// keep a moved principal's old key working.
func (s *Store) AuthenticateKey(ctx context.Context, token string) (*AuthContext, error) {
	publicID, _, err := keys.Parse(token)
	if err != nil {
		return nil, fmt.Errorf("%w: malformed key", ErrUnauthorized)
	}

	var (
		k               Key
		hash            []byte
		org             Org
		team            Team
		principalSlug   *string
		principalName   *string
		principalKind   *string
		principalStatus *string
		principalTeam   *uuid.UUID
	)
	err = s.pool.QueryRow(ctx, `
		SELECT k.id, k.org_id, k.team_id, k.principal_id, k.owner_type, k.public_id, k.label,
		       k.created_at, k.created_by, k.expires_at, k.revoked_at, k.revoke_reason,
		       k.rotated_from, k.last_used_at, k.secret_hash,
		       o.slug, o.name, o.status, o.created_at, o.updated_at,
		       t.slug, t.name, t.status, t.created_at, t.updated_at,
		       p.slug, p.name, p.kind, p.status, p.team_id
		  FROM api_keys k
		  JOIN orgs o ON o.id = k.org_id
		  JOIN teams t ON t.id = k.team_id
		  LEFT JOIN principals p ON p.id = k.principal_id
		 WHERE k.public_id = $1`, publicID).
		Scan(&k.ID, &k.OrgID, &k.TeamID, &k.PrincipalID, &k.OwnerType, &k.PublicID, &k.Label,
			&k.CreatedAt, &k.CreatedBy, &k.ExpiresAt, &k.RevokedAt, &k.RevokeReason,
			&k.RotatedFrom, &k.LastUsedAt, &hash,
			&org.Slug, &org.Name, &org.Status, &org.CreatedAt, &org.UpdatedAt,
			&team.Slug, &team.Name, &team.Status, &team.CreatedAt, &team.UpdatedAt,
			&principalSlug, &principalName, &principalKind, &principalStatus, &principalTeam)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, fmt.Errorf("%w: unknown key", ErrUnauthorized)
		}
		return nil, err
	}
	org.ID = k.OrgID
	team.ID = k.TeamID
	team.OrgID = k.OrgID

	if !keys.Verify(token, hash) {
		return nil, fmt.Errorf("%w: invalid secret", ErrUnauthorized)
	}
	k.computeStatus(time.Now())
	if k.Status != "active" {
		return nil, fmt.Errorf("%w: key is %s", ErrUnauthorized, k.Status)
	}
	if org.Status != "active" || team.Status != "active" {
		return nil, fmt.Errorf("%w: org or team is archived", ErrUnauthorized)
	}

	ctxOut := &AuthContext{Org: org, Team: team, Key: k}
	if k.OwnerType == "principal" {
		if principalSlug == nil || principalName == nil || principalKind == nil || principalStatus == nil || principalTeam == nil {
			return nil, fmt.Errorf("%w: principal is missing", ErrUnauthorized)
		}
		if *principalStatus != "active" {
			return nil, fmt.Errorf("%w: principal is disabled", ErrUnauthorized)
		}
		if *principalTeam != k.TeamID {
			return nil, fmt.Errorf("%w: principal no longer belongs to this key's team", ErrUnauthorized)
		}
		ctxOut.Principal = &Principal{
			ID:     *k.PrincipalID,
			OrgID:  k.OrgID,
			TeamID: *principalTeam,
			Slug:   *principalSlug,
			Name:   *principalName,
			Kind:   *principalKind,
			Status: *principalStatus,
		}
	}
	return ctxOut, nil
}
