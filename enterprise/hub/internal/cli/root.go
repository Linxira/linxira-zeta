// Package cli implements the zeta-hub command line.
package cli

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/user"
	"strings"

	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/config"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

// Version is the binary version. The Makefile overrides it with the VERSION
// file; a test keeps the default in sync.
var Version = "0.1.0-dev"

// Exit codes documented in enterprise/hub/README.md.
const (
	ExitOK          = 0
	ExitGeneric     = 1
	ExitUsage       = 2
	ExitNotFound    = 3
	ExitConflict    = 4
	ExitPermission  = 5
	ExitUnavailable = 6
)

// ExitError carries an explicit exit code.
type ExitError struct {
	Code int
	Err  error
}

func (e *ExitError) Error() string {
	if e.Err == nil {
		return fmt.Sprintf("exit code %d", e.Code)
	}
	return e.Err.Error()
}

func (e *ExitError) Unwrap() error { return e.Err }

func usageError(format string, args ...any) error {
	return &ExitError{Code: ExitUsage, Err: fmt.Errorf(format, args...)}
}

type app struct {
	stdout, stderr io.Writer
	configPath     string
}

// Execute runs the CLI and returns the process exit code.
func Execute(args []string, stdout, stderr io.Writer) int {
	root := newRoot(stdout, stderr)
	root.SetArgs(args)
	err := root.Execute()
	if err == nil {
		return ExitOK
	}

	var exitErr *ExitError
	if errors.As(err, &exitErr) {
		if exitErr.Err != nil {
			fmt.Fprintf(stderr, "zeta-hub: %v\n", exitErr.Err)
		}
		return exitErr.Code
	}

	code := exitCodeFor(err)
	fmt.Fprintf(stderr, "zeta-hub: %v\n", err)
	return code
}

func exitCodeFor(err error) int {
	switch {
	case errors.Is(err, store.ErrNotFound):
		return ExitNotFound
	case errors.Is(err, store.ErrConflict):
		return ExitConflict
	case errors.Is(err, store.ErrInvalid):
		return ExitUsage
	case errors.Is(err, store.ErrUnauthorized):
		return ExitPermission
	case errors.Is(err, store.ErrUnavailable), errors.Is(err, context.DeadlineExceeded):
		return ExitUnavailable
	}
	if strings.Contains(err.Error(), "unknown command") || strings.Contains(err.Error(), "unknown flag") {
		return ExitUsage
	}
	return ExitGeneric
}

func newRoot(stdout, stderr io.Writer) *cobra.Command {
	a := &app{stdout: stdout, stderr: stderr}
	root := &cobra.Command{
		Use:   "zeta-hub",
		Short: "Zeta enterprise hub: entitlements, quotas, and a metered inference edge",
		Long: `zeta-hub is a standalone enterprise gateway for Zeta.

It authenticates hub keys (zhk_...), enforces org/team model entitlements and
UTC quota limits, and records body-free usage metadata in PostgreSQL. Provider
credentials and provider protocol handling stay in the TypeScript
auth-gateway; this foundation slice ships no inference proxy yet.

Admin commands talk to PostgreSQL directly. This binary is not used by
zetacode serve, Zeta Terminal, npm packages, or local profiles.`,
		SilenceUsage:  true,
		SilenceErrors: true,
		Args:          cobra.ArbitraryArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			if len(args) == 0 {
				return cmd.Help()
			}
			return usageError("unknown command %q", args[0])
		},
		CompletionOptions: cobra.CompletionOptions{
			DisableDefaultCmd: true,
		},
	}
	root.SetOut(stdout)
	root.SetErr(stderr)
	root.PersistentFlags().StringVar(&a.configPath, "config", "",
		"config file (default: ./zeta-hub.yml, $XDG_CONFIG_HOME/zeta-hub/config.yml, /etc/zeta-hub/config.yml)")
	root.SetFlagErrorFunc(func(_ *cobra.Command, err error) error {
		return &ExitError{Code: ExitUsage, Err: err}
	})

	root.AddCommand(
		newVersionCommand(a),
		newMigrateCommand(a),
		newDoctorCommand(a),
		newServeCommand(a),
		newOrgCommand(a),
		newTeamCommand(a),
		newPrincipalCommand(a),
		newGrantCommand(a),
		newQuotaCommand(a),
		newKeyCommand(a),
		newUsageCommand(a),
		newSnapshotCommand(a),
		newAuditCommand(a),
	)
	return root
}

func (a *app) loadConfig() (*config.Config, string, error) {
	cfg, path, err := config.Load(a.configPath)
	if err != nil {
		return nil, "", &ExitError{Code: ExitUsage, Err: err}
	}
	return cfg, path, nil
}

func (a *app) openStore(ctx context.Context, cfg *config.Config) (*store.Store, error) {
	if err := cfg.ValidateDatabase(); err != nil {
		return nil, &ExitError{Code: ExitUsage, Err: err}
	}
	st, err := store.Open(ctx, store.Options{
		DSN:              cfg.Database.URL,
		MaxConns:         cfg.Database.MaxConns,
		MinConns:         cfg.Database.MinConns,
		ConnectTimeout:   cfg.Database.ConnectTimeout.Std(),
		StatementTimeout: cfg.Database.StatementTimeout.Std(),
	})
	if err != nil {
		return nil, err
	}
	return st, nil
}

func (a *app) withStore(ctx context.Context, cfg *config.Config, fn func(*store.Store) error) error {
	st, err := a.openStore(ctx, cfg)
	if err != nil {
		return err
	}
	defer st.Close()
	return fn(st)
}

func actor() string {
	name := "unknown"
	if u, err := user.Current(); err == nil && u.Username != "" {
		name = u.Username
	}
	host, err := os.Hostname()
	if err != nil || host == "" {
		host = "unknown"
	}
	return store.NewCLIActor(name, host)
}
