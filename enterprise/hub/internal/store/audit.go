package store

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// AuditEvent is one append-only audit row.
type AuditEvent struct {
	ID         int64           `json:"id"`
	OccurredAt time.Time       `json:"occurredAt"`
	OrgID      *uuid.UUID      `json:"orgId,omitempty"`
	TeamID     *uuid.UUID      `json:"teamId,omitempty"`
	ActorKind  string          `json:"actorKind"`
	ActorID    string          `json:"actorId"`
	Action     string          `json:"action"`
	TargetKind string          `json:"targetKind"`
	TargetID   string          `json:"targetId"`
	Metadata   json.RawMessage `json:"metadata"`
}

// ListAudit reads audit events for an org, optionally filtered by target.
func (s *Store) ListAudit(ctx context.Context, orgID uuid.UUID, targetKind, targetID string, since *time.Time, limit int) ([]AuditEvent, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	where := `org_id = $1`
	args := []any{orgID}
	if targetKind != "" {
		args = append(args, targetKind)
		where += fmt.Sprintf(` AND target_kind = $%d`, len(args))
	}
	if targetID != "" {
		args = append(args, targetID)
		where += fmt.Sprintf(` AND target_id = $%d`, len(args))
	}
	if since != nil {
		args = append(args, since.UTC())
		where += fmt.Sprintf(` AND occurred_at >= $%d`, len(args))
	}
	args = append(args, limit)

	rows, err := s.pool.Query(ctx, `
		SELECT id, occurred_at, org_id, team_id, actor_kind, actor_id, action, target_kind, target_id, metadata
		  FROM audit_events
		 WHERE `+where+fmt.Sprintf(`
		 ORDER BY occurred_at DESC, id DESC
		 LIMIT $%d`, len(args)), args...)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	var events []AuditEvent
	for rows.Next() {
		var e AuditEvent
		var metadata []byte
		if err := rows.Scan(&e.ID, &e.OccurredAt, &e.OrgID, &e.TeamID, &e.ActorKind, &e.ActorID,
			&e.Action, &e.TargetKind, &e.TargetID, &metadata); err != nil {
			return nil, mapErr(err)
		}
		e.Metadata = json.RawMessage(metadata)
		events = append(events, e)
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}
	return events, nil
}

// Inventory is a small operational snapshot for doctor.
type Inventory struct {
	Orgs       int64 `json:"orgs"`
	Teams      int64 `json:"teams"`
	Principals int64 `json:"principals"`
	ActiveKeys int64 `json:"activeKeys"`
	Grants     int64 `json:"grants"`
}

// Inventory counts the current hierarchy and keys.
func (s *Store) Inventory(ctx context.Context) (Inventory, error) {
	var inv Inventory
	err := s.pool.QueryRow(ctx, `
		SELECT (SELECT count(*) FROM orgs),
		       (SELECT count(*) FROM teams),
		       (SELECT count(*) FROM principals),
		       (SELECT count(*) FROM api_keys WHERE revoked_at IS NULL),
		       (SELECT count(*) FROM org_entitlements) + (SELECT count(*) FROM team_entitlements)`).
		Scan(&inv.Orgs, &inv.Teams, &inv.Principals, &inv.ActiveKeys, &inv.Grants)
	if err != nil {
		return Inventory{}, mapErr(err)
	}
	return inv, nil
}

// DoctorWarnings reports configurations that leave keys or teams unusable.
func (s *Store) DoctorWarnings(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT o.slug || '/' || t.slug
		  FROM teams t
		  JOIN orgs o ON o.id = t.org_id
		 WHERE t.status = 'active' AND o.status = 'active'
		   AND NOT EXISTS (SELECT 1 FROM team_entitlements e WHERE e.team_id = t.id)
		 ORDER BY o.slug, t.slug
		 LIMIT 20`)
	if err != nil {
		return nil, mapErr(err)
	}
	defer rows.Close()

	var warnings []string
	for rows.Next() {
		var team string
		if err := rows.Scan(&team); err != nil {
			return nil, mapErr(err)
		}
		warnings = append(warnings, fmt.Sprintf("team %s has no model grants; keys in that team can call no models", team))
	}
	if err := rows.Err(); err != nil {
		return nil, mapErr(err)
	}
	return warnings, nil
}
