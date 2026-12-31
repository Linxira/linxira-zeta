package store

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
)

// Org is the top-level tenant.
type Org struct {
	ID        uuid.UUID `json:"id"`
	Slug      string    `json:"slug"`
	Name      string    `json:"name"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

const orgColumns = `id, slug, name, status, created_at, updated_at`

func scanOrg(row interface{ Scan(dest ...any) error }) (*Org, error) {
	var o Org
	if err := row.Scan(&o.ID, &o.Slug, &o.Name, &o.Status, &o.CreatedAt, &o.UpdatedAt); err != nil {
		return nil, mapErr(err)
	}
	return &o, nil
}

// CreateOrg creates a top-level org and seeds its default quota in one
// transaction.
func (s *Store) CreateOrg(ctx context.Context, actor, slug, name string, period policy.Period, limits QuotaLimits) (*Org, error) {
	if err := policy.ValidateLimits(policy.Limit{TokenLimit: limits.TokenLimit, RequestLimit: limits.RequestLimit}); err != nil {
		return nil, fmt.Errorf("%w: %s", ErrInvalid, err)
	}
	id, err := newID()
	if err != nil {
		return nil, err
	}
	var org *Org
	err = s.inTx(ctx, func(tx dbTX) error {
		const q = `
			INSERT INTO orgs (id, slug, name)
			VALUES ($1, $2, $3)
			RETURNING ` + orgColumns
		created, err := scanOrg(tx.QueryRow(ctx, q, id, slug, name))
		if err != nil {
			return err
		}
		org = created
		const qq = `
			INSERT INTO org_quotas (org_id, period, token_limit, request_limit, cost_limit_microusd)
			VALUES ($1, $2, $3, $4, $5)`
		if _, err := tx.Exec(ctx, qq, id, string(period), limits.TokenLimit, limits.RequestLimit, limits.CostLimitMicrousd); err != nil {
			return mapErr(err)
		}
		return appendAudit(ctx, tx, auditRecord{
			OrgID:      &id,
			ActorKind:  "cli",
			ActorID:    actor,
			Action:     "org.create",
			TargetKind: "org",
			TargetID:   id.String(),
			Metadata:   map[string]any{"slug": slug, "name": name},
		})
	})
	if err != nil {
		return nil, err
	}
	return org, nil
}

// OrgBySlug resolves an org by its public slug.
func (s *Store) OrgBySlug(ctx context.Context, slug string) (*Org, error) {
	org, err := scanOrg(s.pool.QueryRow(ctx, `SELECT `+orgColumns+` FROM orgs WHERE slug = $1`, slug))
	if err != nil {
		return nil, err
	}
	return org, nil
}
