package store

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// QuotaLimits is the nullable limit set used by issuance commands.
type QuotaLimits struct {
	TokenLimit        *int64
	RequestLimit      *int64
	CostLimitMicrousd *int64
}

// Limit converts to the pure policy limit.
func (q QuotaLimits) Limit() policy.Limit {
	return policy.Limit{TokenLimit: q.TokenLimit, RequestLimit: q.RequestLimit}
}

// Grant is one org cap or team grant.
type Grant struct {
	Scope        string    `json:"scope"`
	ScopeID      uuid.UUID `json:"scopeId"`
	ModelPattern string    `json:"modelPattern"`
	ModelKind    string    `json:"modelKind"`
	GrantedAt    time.Time `json:"grantedAt"`
	GrantedBy    string    `json:"grantedBy"`
}

// AddOrgGrant creates an org cap. It returns false when the grant already
// exists (idempotent CLI behavior).
func (s *Store) AddOrgGrant(ctx context.Context, actor string, orgID uuid.UUID, pattern, kind string) (bool, error) {
	if err := policy.ValidatePattern(pattern); err != nil {
		return false, fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	if !policy.ValidKind(kind) {
		return false, fmt.Errorf("%w: unknown model kind %q", ErrInvalid, kind)
	}
	created := false
	err := s.inTx(ctx, func(tx dbTX) error {
		tag, err := tx.Exec(ctx, `
			INSERT INTO org_entitlements (org_id, model_pattern, model_kind, granted_by)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (org_id, model_pattern, model_kind) DO NOTHING`,
			orgID, pattern, kind, actor)
		if err != nil {
			return mapErr(err)
		}
		created = tag.RowsAffected() > 0
		if !created {
			return nil
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "grant.add",
			TargetKind: "org_grant",
			TargetID:   pattern + "|" + kind,
			Metadata:   map[string]any{"modelPattern": pattern, "modelKind": kind},
		})
	})
	return created, err
}

// AddTeamGrant creates a team grant after checking it is covered by an org
// cap. The database trigger enforces the same rule, so direct SQL cannot
// bypass it.
func (s *Store) AddTeamGrant(ctx context.Context, actor string, orgID, teamID uuid.UUID, pattern, kind string) (bool, error) {
	if err := policy.ValidatePattern(pattern); err != nil {
		return false, fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	if !policy.ValidKind(kind) {
		return false, fmt.Errorf("%w: unknown model kind %q", ErrInvalid, kind)
	}
	created := false
	err := s.inTx(ctx, func(tx dbTX) error {
		var orgStatus, teamStatus string
		if err := tx.QueryRow(ctx, `
			SELECT o.status, t.status
			  FROM teams t JOIN orgs o ON o.id = t.org_id
			 WHERE t.id = $1 AND t.org_id = $2`, teamID, orgID).Scan(&orgStatus, &teamStatus); err != nil {
			return mapErr(err)
		}
		if orgStatus != "active" || teamStatus != "active" {
			return fmt.Errorf("%w: org and team must be active", ErrInvalid)
		}

		existing, err := listGrants(ctx, tx, `org_entitlements`, `org_id = $1 AND model_kind = $2`, orgID, kind)
		if err != nil {
			return err
		}
		if err := policy.ValidateTeamGrant(toPolicyGrants(existing), pattern, kind); err != nil {
			return fmt.Errorf("%w: %s", ErrInvalid, err)
		}

		tag, err := tx.Exec(ctx, `
			INSERT INTO team_entitlements (team_id, model_pattern, model_kind, granted_by)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (team_id, model_pattern, model_kind) DO NOTHING`,
			teamID, pattern, kind, actor)
		if err != nil {
			return mapErr(err)
		}
		created = tag.RowsAffected() > 0
		if !created {
			return nil
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "grant.add",
			TargetKind: "team_grant",
			TargetID:   teamID.String() + "|" + pattern + "|" + kind,
			Metadata:   map[string]any{"modelPattern": pattern, "modelKind": kind},
		})
	})
	return created, err
}

// RemoveOrgGrant deletes an org cap. The database refuses if a team grant
// would be left uncovered.
func (s *Store) RemoveOrgGrant(ctx context.Context, actor string, orgID uuid.UUID, pattern, kind string) error {
	return s.inTx(ctx, func(tx dbTX) error {
		tag, err := tx.Exec(ctx, `DELETE FROM org_entitlements WHERE org_id = $1 AND model_pattern = $2 AND model_kind = $3`, orgID, pattern, kind)
		if err != nil {
			return mapErr(err)
		}
		if tag.RowsAffected() == 0 {
			return ErrNotFound
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "grant.remove",
			TargetKind: "org_grant",
			TargetID:   pattern + "|" + kind,
			Metadata:   map[string]any{"modelPattern": pattern, "modelKind": kind},
		})
	})
}

// RemoveTeamGrant deletes a team grant.
func (s *Store) RemoveTeamGrant(ctx context.Context, actor string, orgID, teamID uuid.UUID, pattern, kind string) error {
	return s.inTx(ctx, func(tx dbTX) error {
		tag, err := tx.Exec(ctx, `DELETE FROM team_entitlements WHERE team_id = $1 AND model_pattern = $2 AND model_kind = $3`, teamID, pattern, kind)
		if err != nil {
			return mapErr(err)
		}
		if tag.RowsAffected() == 0 {
			return ErrNotFound
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "grant.remove",
			TargetKind: "team_grant",
			TargetID:   teamID.String() + "|" + pattern + "|" + kind,
			Metadata:   map[string]any{"modelPattern": pattern, "modelKind": kind},
		})
	})
}

// ListGrants returns org caps and, when teamID is set, that team's grants.
func (s *Store) ListGrants(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID) ([]Grant, error) {
	grants, err := listGrants(ctx, s.pool, `org_entitlements`, `org_id = $1`, orgID)
	if err != nil {
		return nil, err
	}
	for i := range grants {
		grants[i].Scope = "org"
		grants[i].ScopeID = orgID
	}
	if teamID != nil {
		teamGrants, err := listGrants(ctx, s.pool, `team_entitlements`, `team_id = $1`, *teamID)
		if err != nil {
			return nil, err
		}
		for i := range teamGrants {
			teamGrants[i].Scope = "team"
			teamGrants[i].ScopeID = *teamID
		}
		grants = append(grants, teamGrants...)
	}
	return grants, nil
}

func listGrants(ctx context.Context, q dbTX, table, where string, args ...any) ([]Grant, error) {
	rows, err := q.Query(ctx, `
		SELECT model_pattern, model_kind, granted_at, granted_by
		  FROM `+table+`
		 WHERE `+where+`
		 ORDER BY model_pattern, model_kind`, args...)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	var grants []Grant
	for rows.Next() {
		var g Grant
		if err := rows.Scan(&g.ModelPattern, &g.ModelKind, &g.GrantedAt, &g.GrantedBy); err != nil {
			return nil, mapErr(err)
		}
		grants = append(grants, g)
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}
	return grants, nil
}

func toPolicyGrants(grants []Grant) []policy.Grant {
	out := make([]policy.Grant, 0, len(grants))
	for _, g := range grants {
		out = append(out, policy.Grant{ModelPattern: g.ModelPattern, ModelKind: g.ModelKind})
	}
	return out
}
