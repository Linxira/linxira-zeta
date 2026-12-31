package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/golang-migrate/migrate/v4"
	pgxmigrate "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/config"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/migrations"
)

// SchemaMigrationStatus is the state of the embedded migration set in a database.
type SchemaMigrationStatus struct {
	Current  uint   `json:"current"`
	Latest   uint   `json:"latest"`
	Dirty    bool   `json:"dirty"`
	Applied  []uint `json:"applied"`
	Pending  []uint `json:"pending"`
	UpToDate bool   `json:"upToDate"`
}

func openSQLDB(ctx context.Context, dsn string) (*sql.DB, error) {
	connCfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid connection string: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	// golang-migrate executes a migration file as one statement. The simple
	// protocol is required so a multi-statement DDL file (including plpgsql
	// bodies) is accepted by PostgreSQL in one Exec.
	connCfg.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	db := stdlib.OpenDB(*connCfg)
	db.SetMaxOpenConns(2)
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("%w: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	return db, nil
}

// MigrationStatus reports applied and pending embedded migrations without
// creating the migration table.
func MigrationStatus(ctx context.Context, dsn string) (*SchemaMigrationStatus, error) {
	db, err := openSQLDB(ctx, dsn)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	entries, err := migrations.Entries()
	if err != nil {
		return nil, err
	}
	status := &SchemaMigrationStatus{
		Latest:  migrations.LatestVersion(),
		Applied: []uint{},
		Pending: []uint{},
	}

	var exists bool
	if err := db.QueryRowContext(ctx, `SELECT to_regclass('public.schema_migrations') IS NOT NULL`).Scan(&exists); err != nil {
		return nil, fmt.Errorf("%w: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	if exists {
		var version int64
		var dirty bool
		err := db.QueryRowContext(ctx, `SELECT version, dirty FROM schema_migrations LIMIT 1`).Scan(&version, &dirty)
		switch {
		case errors.Is(err, sql.ErrNoRows):
		case err != nil:
			return nil, fmt.Errorf("read schema_migrations: %w", err)
		default:
			if version < 0 {
				version = 0
			}
			status.Current = uint(version)
			status.Dirty = dirty
		}
	}

	for _, entry := range entries {
		if entry.Direction != "up" {
			continue
		}
		if entry.Version <= status.Current {
			status.Applied = append(status.Applied, entry.Version)
		} else {
			status.Pending = append(status.Pending, entry.Version)
		}
	}
	status.UpToDate = len(status.Pending) == 0 && !status.Dirty
	return status, nil
}

// MigrateUp applies all pending migrations.
func MigrateUp(ctx context.Context, dsn string) error {
	db, err := openSQLDB(ctx, dsn)
	if err != nil {
		return err
	}
	defer db.Close()

	driver, err := pgxmigrate.WithInstance(db, &pgxmigrate.Config{
		StatementTimeout: 30 * time.Second,
	})
	if err != nil {
		return fmt.Errorf("%w: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		return fmt.Errorf("load embedded migrations: %w", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "pgx5", driver)
	if err != nil {
		return fmt.Errorf("init migration runner: %w", err)
	}
	defer m.Close()

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("migrate up: %w", err)
	}
	return nil
}

// MigrateDown rolls back exactly one migration. The CLI requires --yes.
func MigrateDown(ctx context.Context, dsn string) error {
	db, err := openSQLDB(ctx, dsn)
	if err != nil {
		return err
	}
	defer db.Close()

	driver, err := pgxmigrate.WithInstance(db, &pgxmigrate.Config{
		StatementTimeout: 30 * time.Second,
	})
	if err != nil {
		return fmt.Errorf("%w: %s", ErrUnavailable, config.RedactDSN(err.Error()))
	}
	src, err := iofs.New(migrations.FS, ".")
	if err != nil {
		return fmt.Errorf("load embedded migrations: %w", err)
	}
	m, err := migrate.NewWithInstance("iofs", src, "pgx5", driver)
	if err != nil {
		return fmt.Errorf("init migration runner: %w", err)
	}
	defer m.Close()

	if err := m.Steps(-1); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("migrate down: %w", err)
	}
	return nil
}
