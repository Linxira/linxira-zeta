// Package store is the PostgreSQL persistence layer for zeta-hub.
//
// Every query is explicitly org-scoped; the hub does not use row-level
// security in this stage, so cross-org tests are part of the contract.
package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/config"
)

// Sentinel errors mapped to CLI exit codes.
var (
	ErrNotFound     = errors.New("not found")
	ErrConflict     = errors.New("conflict")
	ErrInvalid      = errors.New("invalid")
	ErrUnauthorized = errors.New("unauthorized")
	ErrUnavailable  = errors.New("database unavailable")
)

// Options configures the connection pool.
type Options struct {
	DSN              string
	MaxConns         int32
	MinConns         int32
	ConnectTimeout   time.Duration
	StatementTimeout time.Duration
}

// Store owns the PostgreSQL pool.
type Store struct {
	pool *pgxpool.Pool
}

// Open creates the pool and verifies connectivity once.
func Open(ctx context.Context, opts Options) (*Store, error) {
	poolCfg, err := pgxpool.ParseConfig(opts.DSN)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid connection string: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	if opts.MaxConns > 0 {
		poolCfg.MaxConns = opts.MaxConns
	}
	if opts.MinConns >= 0 {
		poolCfg.MinConns = opts.MinConns
	}
	if poolCfg.MinConns > poolCfg.MaxConns {
		poolCfg.MinConns = poolCfg.MaxConns
	}
	if opts.ConnectTimeout > 0 {
		poolCfg.ConnConfig.ConnectTimeout = opts.ConnectTimeout
	}
	if opts.StatementTimeout > 0 {
		if poolCfg.ConnConfig.RuntimeParams == nil {
			poolCfg.ConnConfig.RuntimeParams = map[string]string{}
		}
		poolCfg.ConnConfig.RuntimeParams["statement_timeout"] = strconv.FormatInt(opts.StatementTimeout.Milliseconds(), 10)
	}

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return nil, fmt.Errorf("%w: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}

	pingCtx := ctx
	cancel := func() {}
	if opts.ConnectTimeout > 0 {
		pingCtx, cancel = context.WithTimeout(ctx, opts.ConnectTimeout)
	}
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("%w: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	return &Store{pool: pool}, nil
}

// Close releases the pool.
func (s *Store) Close() { s.pool.Close() }

// Ping verifies the database is reachable.
func (s *Store) Ping(ctx context.Context) error {
	if err := s.pool.Ping(ctx); err != nil {
		return fmt.Errorf("%w: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	return nil
}

type dbTX interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (s *Store) inTx(ctx context.Context, fn func(tx dbTX) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return mapErr(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return mapErr(err)
	}
	return nil
}

// mapErr normalizes PostgreSQL errors and never echoes row values.
func mapErr(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505":
			return fmt.Errorf("%w: %s", ErrConflict, pgErr.ConstraintName)
		case "23503":
			return fmt.Errorf("%w: referenced record is missing or still in use (%s)", ErrConflict, pgErr.ConstraintName)
		case "23514", "22001", "22P02":
			detail := pgErr.Message
			if detail == "" {
				detail = pgErr.ConstraintName
			}
			return fmt.Errorf("%w: %s", ErrInvalid, detail)
		}
	}
	return err
}

func newID() (uuid.UUID, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.Nil, fmt.Errorf("generate uuidv7: %w", err)
	}
	return id, nil
}

type auditRecord struct {
	OrgID      *uuid.UUID
	TeamID     *uuid.UUID
	ActorKind  string
	ActorID    string
	Action     string
	TargetKind string
	TargetID   string
	Metadata   map[string]any
}

func appendAudit(ctx context.Context, q dbTX, rec auditRecord) error {
	metadata := rec.Metadata
	if metadata == nil {
		metadata = map[string]any{}
	}
	raw, err := json.Marshal(metadata)
	if err != nil {
		return fmt.Errorf("encode audit metadata: %w", err)
	}
	_, err = q.Exec(ctx, `
		INSERT INTO audit_events (org_id, team_id, actor_kind, actor_id, action, target_kind, target_id, metadata)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		rec.OrgID, rec.TeamID, rec.ActorKind, rec.ActorID, rec.Action, rec.TargetKind, rec.TargetID, raw)
	if err != nil {
		return mapErr(err)
	}
	return nil
}

// NewCLIActor builds the Stage 1 audit attribution.
func NewCLIActor(osUser, host string) string {
	return "cli:" + osUser + "@" + host
}
