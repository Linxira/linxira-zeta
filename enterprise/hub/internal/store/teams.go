package store

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// Team is the second and final tenancy level.
type Team struct {
	ID        uuid.UUID `json:"id"`
	OrgID     uuid.UUID `json:"orgId"`
	Slug      string    `json:"slug"`
	Name      string    `json:"name"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

const teamColumns = `id, org_id, slug, name, status, created_at, updated_at`

func scanTeam(row interface{ Scan(dest ...any) error }) (*Team, error) {
	var t Team
	if err := row.Scan(&t.ID, &t.OrgID, &t.Slug, &t.Name, &t.Status, &t.CreatedAt, &t.UpdatedAt); err != nil {
		return nil, mapErr(err)
	}
	return &t, nil
}

// CreateTeam creates a team and seeds its default quota.
func (s *Store) CreateTeam(ctx context.Context, actor string, orgID uuid.UUID, slug, name string, period policy.Period, limits QuotaLimits) (*Team, error) {
	if err := policy.ValidateLimits(policy.Limit{TokenLimit: limits.TokenLimit, RequestLimit: limits.RequestLimit}); err != nil {
		return nil, fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	id, err := newID()
	if err != nil {
		return nil, err
	}
	var team *Team
	err = s.inTx(ctx, func(tx dbTX) error {
		const q = `
			INSERT INTO teams (id, org_id, slug, name)
			VALUES ($1, $2, $3, $4)
			RETURNING ` + teamColumns
		created, err := scanTeam(tx.QueryRow(ctx, q, id, orgID, slug, name))
		if err != nil {
			return err
		}
		team = created
		const qq = `
			INSERT INTO team_quotas (team_id, org_id, period, token_limit, request_limit, cost_limit_microusd)
			VALUES ($1, $2, $3, $4, $5, $6)`
		if _, err := tx.Exec(ctx, qq, id, orgID, string(period), limits.TokenLimit, limits.RequestLimit, limits.CostLimitMicrousd); err != nil {
			return mapErr(err)
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &id,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "team.create",
			TargetKind: "team",
			TargetID:   id.String(),
			Metadata:   map[string]any{"slug": slug, "name": name},
		})
	})
	if err != nil {
		return nil, err
	}
	return team, nil
}

// TeamBySlug resolves a team within an org.
func (s *Store) TeamBySlug(ctx context.Context, orgID uuid.UUID, slug string) (*Team, error) {
	team, err := scanTeam(s.pool.QueryRow(ctx, `SELECT `+teamColumns+` FROM teams WHERE org_id = $1 AND slug = $2`, orgID, slug))
	if err != nil {
		return nil, err
	}
	return team, nil
}
