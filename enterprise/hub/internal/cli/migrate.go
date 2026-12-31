package cli

import (
	"context"
	"fmt"
	"time"

	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newMigrateCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "migrate",
		Short: "Apply or inspect hub schema migrations",
	}
	cmd.AddCommand(
		newMigrateUpCommand(a),
		newMigrateStatusCommand(a),
		newMigrateDownCommand(a),
	)
	return cmd
}

func (a *app) migrationContext() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 2*time.Minute)
}

func newMigrateUpCommand(a *app) *cobra.Command {
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "up",
		Short: "Apply all pending migrations",
		Args:  cobra.NoArgs,
		RunE: func(_ *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			if err := cfg.ValidateDatabase(); err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			ctx, cancel := a.migrationContext()
			defer cancel()

			if err := store.MigrateUp(ctx, cfg.Database.URL); err != nil {
				return err
			}
			status, err := store.MigrationStatus(ctx, cfg.Database.URL)
			if err != nil {
				return err
			}
			if asJSON {
				return writeJSON(a.stdout, status)
			}
			_, err = fmt.Fprintf(a.stdout, "migrations applied; schema version %d (latest %d)\n", status.Current, status.Latest)
			return err
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	return cmd
}

func newMigrateStatusCommand(a *app) *cobra.Command {
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "status",
		Short: "Show applied and pending migrations",
		Args:  cobra.NoArgs,
		RunE: func(_ *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			if err := cfg.ValidateDatabase(); err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			ctx, cancel := a.migrationContext()
			defer cancel()

			status, err := store.MigrationStatus(ctx, cfg.Database.URL)
			if err != nil {
				return err
			}
			if asJSON {
				return writeJSON(a.stdout, status)
			}
			dirty := ""
			if status.Dirty {
				dirty = " (DIRTY: resolve manually before continuing)"
			}
			if _, err := fmt.Fprintf(a.stdout, "current %d, latest %d, applied %v, pending %v%s\n",
				status.Current, status.Latest, status.Applied, status.Pending, dirty); err != nil {
				return err
			}
			if status.Dirty {
				return &ExitError{Code: ExitUnavailable, Err: fmt.Errorf("schema_migrations is dirty")}
			}
			return nil
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	return cmd
}

func newMigrateDownCommand(a *app) *cobra.Command {
	var yes bool
	cmd := &cobra.Command{
		Use:   "down",
		Short: "Roll back exactly one migration (development only)",
		Args:  cobra.NoArgs,
		RunE: func(_ *cobra.Command, _ []string) error {
			if !yes {
				return usageError("migrate down requires --yes; it destroys data and is for development only")
			}
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			if err := cfg.ValidateDatabase(); err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			ctx, cancel := a.migrationContext()
			defer cancel()
			if err := store.MigrateDown(ctx, cfg.Database.URL); err != nil {
				return err
			}
			_, err = fmt.Fprintln(a.stdout, "rolled back one migration")
			return err
		},
	}
	cmd.Flags().BoolVar(&yes, "yes", false, "confirm the destructive rollback")
	return cmd
}
