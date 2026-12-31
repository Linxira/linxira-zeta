package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// Quota is a stored org or team limit row. A nil limit is unlimited.
type Quota struct {
	Scope             string    `json:"scope"`
	ID                uuid.UUID `json:"id"`
	OrgID             uuid.UUID `json:"orgId"`
	Period            string    `json:"period"`
	TokenLimit        *int64    `json:"tokenLimit"`
	RequestLimit      *int64    `json:"requestLimit"`
	CostLimitMicrousd *int64    `json:"costLimitMicrousd"`
	UpdatedAt         time.Time `json:"updatedAt"`
}

// SetOrgQuota upserts an org quota. The database trigger refuses a limit that
// would fall below an existing team limit.
func (s *Store) SetOrgQuota(ctx context.Context, actor string, orgID uuid.UUID, period policy.Period, limits QuotaLimits) (*Quota, error) {
	if err := policy.ValidateLimits(limits.Limit()); err != nil {
		return nil, fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	var quota *Quota
	err := s.inTx(ctx, func(tx dbTX) error {
		const q = `
			INSERT INTO org_quotas (org_id, period, token_limit, request_limit, cost_limit_microusd)
			VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (org_id, period) DO UPDATE
			   SET token_limit = EXCLUDED.token_limit,
			       request_limit = EXCLUDED.request_limit,
			       cost_limit_microusd = EXCLUDED.cost_limit_microusd,
			       updated_at = now()
			RETURNING org_id, period, token_limit, request_limit, cost_limit_microusd, updated_at`
		var out Quota
		out.Scope = "org"
		if err := tx.QueryRow(ctx, q, orgID, string(period), limits.TokenLimit, limits.RequestLimit, limits.CostLimitMicrousd).
			Scan(&out.ID, &out.Period, &out.TokenLimit, &out.RequestLimit, &out.CostLimitMicrousd, &out.UpdatedAt); err != nil {
			return mapErr(err)
		}
		out.OrgID = orgID
		quota = &out
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "quota.set",
			TargetKind: "org_quota",
			TargetID:   orgID.String() + "|" + string(period),
			Metadata: map[string]any{
				"period":            string(period),
				"tokenLimit":        limits.TokenLimit,
				"requestLimit":      limits.RequestLimit,
				"costLimitMicrousd": limits.CostLimitMicrousd,
			},
		})
	})
	if err != nil {
		return nil, err
	}
	return quota, nil
}

// SetTeamQuota upserts a team quota after checking it against the org quota.
func (s *Store) SetTeamQuota(ctx context.Context, actor string, orgID, teamID uuid.UUID, period policy.Period, limits QuotaLimits) (*Quota, error) {
	if err := policy.ValidateLimits(limits.Limit()); err != nil {
		return nil, fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	var quota *Quota
	err := s.inTx(ctx, func(tx dbTX) error {
		var teamStatus string
		if err := tx.QueryRow(ctx, `SELECT status FROM teams WHERE id = $1 AND org_id = $2`, teamID, orgID).Scan(&teamStatus); err != nil {
			return mapErr(err)
		}
		if teamStatus != "active" {
			return fmt.Errorf("%w: team is archived", ErrInvalid)
		}

		orgLimit, err := orgLimitForPeriod(ctx, tx, orgID, period)
		if err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
		if err := policy.ValidateTeamLimit(orgLimit, limits.Limit()); err != nil {
			return fmt.Errorf("%w: %s", ErrInvalid, err)
		}

		const q = `
			INSERT INTO team_quotas (team_id, org_id, period, token_limit, request_limit, cost_limit_microusd)
			VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (team_id, period) DO UPDATE
			   SET token_limit = EXCLUDED.token_limit,
			       request_limit = EXCLUDED.request_limit,
			       cost_limit_microusd = EXCLUDED.cost_limit_microusd,
			       updated_at = now()
			RETURNING team_id, org_id, period, token_limit, request_limit, cost_limit_microusd, updated_at`
		var out Quota
		out.Scope = "team"
		if err := tx.QueryRow(ctx, q, teamID, orgID, string(period), limits.TokenLimit, limits.RequestLimit, limits.CostLimitMicrousd).
			Scan(&out.ID, &out.OrgID, &out.Period, &out.TokenLimit, &out.RequestLimit, &out.CostLimitMicrousd, &out.UpdatedAt); err != nil {
			return mapErr(err)
		}
		quota = &out
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &orgID,
			TeamID:     &teamID,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "quota.set",
			TargetKind: "team_quota",
			TargetID:   teamID.String() + "|" + string(period),
			Metadata: map[string]any{
				"period":            string(period),
				"tokenLimit":        limits.TokenLimit,
				"requestLimit":      limits.RequestLimit,
				"costLimitMicrousd": limits.CostLimitMicrousd,
			},
		})
	})
	if err != nil {
		return nil, err
	}
	return quota, nil
}

func orgLimitForPeriod(ctx context.Context, q dbTX, orgID uuid.UUID, period policy.Period) (policy.Limit, error) {
	var limit policy.Limit
	err := q.QueryRow(ctx, `SELECT token_limit, request_limit FROM org_quotas WHERE org_id = $1 AND period = $2`, orgID, string(period)).
		Scan(&limit.TokenLimit, &limit.RequestLimit)
	if err != nil {
		return policy.Limit{}, mapErr(err)
	}
	return limit, nil
}

// GetQuotas returns org quotas and, when teamID is set, that team's quotas.
func (s *Store) GetQuotas(ctx context.Context, orgID uuid.UUID, teamID *uuid.UUID) ([]Quota, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT org_id, period, token_limit, request_limit, cost_limit_microusd, updated_at
		  FROM org_quotas WHERE org_id = $1 ORDER BY period`, orgID)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	var quotas []Quota
	for rows.Next() {
		q := Quota{Scope: "org"}
		if err := rows.Scan(&q.ID, &q.Period, &q.TokenLimit, &q.RequestLimit, &q.CostLimitMicrousd, &q.UpdatedAt); err != nil {
			return nil, mapErr(err)
		}
		q.OrgID = orgID
		quotas = append(quotas, q)
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}

	if teamID != nil {
		teamRows, err := s.pool.Query(ctx, `
			SELECT team_id, org_id, period, token_limit, request_limit, cost_limit_microusd, updated_at
			  FROM team_quotas WHERE team_id = $1 ORDER BY period`, *teamID)
		if err != nil {
			return nil, mapErr(err)
		}
		defer teamRows.Close()
		for teamRows.Next() {
			q := Quota{Scope: "team"}
			if err := teamRows.Scan(&q.ID, &q.OrgID, &q.Period, &q.TokenLimit, &q.RequestLimit, &q.CostLimitMicrousd, &q.UpdatedAt); err != nil {
				return nil, mapErr(err)
			}
			quotas = append(quotas, q)
		}
		if err := teamRows.Err(); err != nil {
			return nil, mapErr(err)
		}
	}
	return quotas, nil
}
