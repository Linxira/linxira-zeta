package store

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// Principal is a person or service seat. It belongs to exactly one team at a
// time; moving teams revokes all of its keys instead of silently migrating
// them.
type Principal struct {
	ID        uuid.UUID `json:"id"`
	OrgID     uuid.UUID `json:"orgId"`
	TeamID    uuid.UUID `json:"teamId"`
	Slug      string    `json:"slug"`
	Name      string    `json:"name"`
	Email     *string   `json:"email,omitempty"`
	Kind      string    `json:"kind"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

const principalColumns = `id, org_id, team_id, slug, name, email, kind, status, created_at, updated_at`

func scanPrincipal(row interface{ Scan(dest ...any) error }) (*Principal, error) {
	var p Principal
	if err := row.Scan(&p.ID, &p.OrgID, &p.TeamID, &p.Slug, &p.Name, &p.Email, &p.Kind, &p.Status, &p.CreatedAt, &p.UpdatedAt); err != nil {
		return nil, mapErr(err)
	}
	return &p, nil
}

// CreatePrincipal creates a seat in an active team.
func (s *Store) CreatePrincipal(ctx context.Context, actor string, orgID, teamID uuid.UUID, slug, name string, email *string, kind string) (*Principal, error) {
	if kind != "person" && kind != "service" {
		return nil, fmt.Errorf("%w: principal kind must be person or service", ErrInvalid)
	}
	id, err := newID()
	if err != nil {
		return nil, err
	}
	var principal *Principal
	err = s.inTx(ctx, func(tx dbTX) error {
		var teamStatus string
		if err := tx.QueryRow(ctx, `SELECT status FROM teams WHERE id = $1 AND org_id = $2`, teamID, orgID).Scan(&teamStatus); err != nil {
			return mapErr(err)
		}
		if teamStatus != "active" {
			return fmt.Errorf("%w: team is archived", ErrInvalid)
		}
		const q = `
			INSERT INTO principals (id, org_id, team_id, slug, name, email, kind)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
			RETURNING ` + principalColumns
		created, err := scanPrincipal(tx.QueryRow(ctx, q, id, orgID, teamID, slug, name, email, kind))
		if err != nil {
			return err
		}
		principal = created
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "principal.create",
			TargetKind: "principal",
			TargetID:   id.String(),
			Metadata:   map[string]any{"slug": slug, "kind": kind, "email": email},
		})
	})
	if err != nil {
		return nil, err
	}
	return principal, nil
}

// PrincipalBySlug resolves a principal within an org.
func (s *Store) PrincipalBySlug(ctx context.Context, orgID uuid.UUID, slug string) (*Principal, error) {
	principal, err := scanPrincipal(s.pool.QueryRow(ctx, `SELECT `+principalColumns+` FROM principals WHERE org_id = $1 AND slug = $2`, orgID, slug))
	if err != nil {
		return nil, err
	}
	return principal, nil
}

// MovePrincipal revokes every unrevoked key of the principal, then moves it to
// another team in the same transaction. Historical usage keeps the old team
// because usage rows copy the team id at request time.
func (s *Store) MovePrincipal(ctx context.Context, actor string, orgID uuid.UUID, principalSlug, toTeamSlug string) (int, error) {
	revoked := 0
	err := s.inTx(ctx, func(tx dbTX) error {
		var principalID, fromTeam uuid.UUID
		var status string
		if err := tx.QueryRow(ctx, `
			SELECT id, team_id, status FROM principals
			 WHERE org_id = $1 AND slug = $2
			 FOR UPDATE`, orgID, principalSlug).Scan(&principalID, &fromTeam, &status); err != nil {
			return mapErr(err)
		}
		if status != "active" {
			return fmt.Errorf("%w: principal is disabled", ErrInvalid)
		}

		var toTeam uuid.UUID
		var toStatus string
		if err := tx.QueryRow(ctx, `SELECT id, status FROM teams WHERE org_id = $1 AND slug = $2`, orgID, toTeamSlug).Scan(&toTeam, &toStatus); err != nil {
			return mapErr(err)
		}
		if toStatus != "active" {
			return fmt.Errorf("%w: target team is archived", ErrInvalid)
		}
		if toTeam == fromTeam {
			return fmt.Errorf("%w: principal is already in team %q", ErrInvalid, toTeamSlug)
		}

		reason := "team move to " + toTeamSlug
		publicIDs, err := revokePrincipalKeys(ctx, tx, principalID, actor, reason, fromTeam, orgID)
		if err != nil {
			return err
		}
		revoked = len(publicIDs)

		if _, err := tx.Exec(ctx, `UPDATE principals SET team_id = $1, updated_at = now() WHERE id = $2`, toTeam, principalID); err != nil {
			return mapErr(err)
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &fromTeam,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "principal.move",
			TargetKind: "principal",
			TargetID:   principalID.String(),
			Metadata: map[string]any{
				"fromTeamId":  fromTeam.String(),
				"toTeamId":    toTeam.String(),
				"toTeamSlug":  toTeamSlug,
				"revokedKeys": revoked,
			},
		})
	})
	if err != nil {
		return 0, err
	}
	return revoked, nil
}

// DisablePrincipal revokes remaining keys and disables the seat.
func (s *Store) DisablePrincipal(ctx context.Context, actor string, orgID uuid.UUID, principalSlug string) (int, error) {
	revoked := 0
	err := s.inTx(ctx, func(tx dbTX) error {
		var principalID, teamID uuid.UUID
		if err := tx.QueryRow(ctx, `
			SELECT id, team_id FROM principals
			 WHERE org_id = $1 AND slug = $2
			 FOR UPDATE`, orgID, principalSlug).Scan(&principalID, &teamID); err != nil {
			return mapErr(err)
		}
		publicIDs, err := revokePrincipalKeys(ctx, tx, principalID, actor, "principal disabled", teamID, orgID)
		if err != nil {
			return err
		}
		revoked = len(publicIDs)
		if _, err := tx.Exec(ctx, `UPDATE principals SET status = 'disabled', updated_at = now() WHERE id = $1`, principalID); err != nil {
			return mapErr(err)
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "principal.disable",
			TargetKind: "principal",
			TargetID:   principalID.String(),
			Metadata:   map[string]any{"revokedKeys": revoked},
		})
	})
	if err != nil {
		return 0, err
	}
	return revoked, nil
}

func revokePrincipalKeys(ctx context.Context, tx dbTX, principalID uuid.UUID, actor, reason string, teamID, orgID uuid.UUID) ([]string, error) {
	rows, err := tx.Query(ctx, `
		UPDATE api_keys
		   SET revoked_at = now(), revoked_by = $2, revoke_reason = $3
		 WHERE principal_id = $1 AND revoked_at IS NULL
		 RETURNING public_id`, principalID, actor, reason)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	var publicIDs []string
	for rows.Next() {
		var publicID string
		if err := rows.Scan(&publicID); err != nil {
			return nil, mapErr(err)
		}
		publicIDs = append(publicIDs, publicID)
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}
	for _, publicID := range publicIDs {
		if err := appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "key.revoke",
			TargetKind: "key",
			TargetID:   publicID,
			Metadata:   map[string]any{"reason": reason},
		}); err != nil {
			return nil, err
		}
	}
	return publicIDs, nil
}
