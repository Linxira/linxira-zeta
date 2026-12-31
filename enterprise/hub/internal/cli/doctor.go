package cli

import (
	"context"
	"fmt"
	"time"

	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/config"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/gateway"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

type doctorCheck struct {
	Name   string `json:"name"`
	Status string `json:"status"` // ok, warn, fail, skip
	Detail string `json:"detail,omitempty"`
}

type doctorReport struct {
	OK        bool             `json:"ok"`
	Version   string           `json:"version"`
	Config    string           `json:"config,omitempty"`
	Checks    []doctorCheck    `json:"checks"`
	Inventory *store.Inventory `json:"inventory,omitempty"`
	Warnings  []string         `json:"warnings,omitempty"`
}

func newDoctorCommand(a *app) *cobra.Command {
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "doctor",
		Short: "Diagnose config, database, migrations, and gateway reachability",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, source, err := a.loadConfig()
			if err != nil {
				return err
			}
			report := runDoctor(cmd.Context(), cfg, source)
			if asJSON {
				if err := writeJSON(a.stdout, report); err != nil {
					return err
				}
			} else {
				printDoctorHuman(a, report)
			}
			if !report.OK {
				return &ExitError{Code: ExitUnavailable}
			}
			return nil
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	return cmd
}

func runDoctor(parent context.Context, cfg *config.Config, source string) doctorReport {
	report := doctorReport{OK: true, Version: Version, Config: source, Checks: []doctorCheck{}}
	if source == "" {
		report.Config = "defaults+environment"
	}
	report.Checks = append(report.Checks, doctorCheck{Name: "config", Status: "ok", Detail: "parsed " + report.Config})

	// Database and migrations.
	ctx, cancel := context.WithTimeout(parent, 8*time.Second)
	defer cancel()
	if err := cfg.ValidateDatabase(); err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "database", Status: "fail", Detail: err.Error()})
		report.OK = false
		report.Checks = append(report.Checks,
			doctorCheck{Name: "migrations", Status: "skip", Detail: "database unavailable"},
			doctorCheck{Name: "inventory", Status: "skip", Detail: "database unavailable"},
		)
	} else {
		st, err := store.Open(ctx, store.Options{
			DSN:              cfg.Database.URL,
			MaxConns:         cfg.Database.MaxConns,
			MinConns:         cfg.Database.MinConns,
			ConnectTimeout:   cfg.Database.ConnectTimeout.Std(),
			StatementTimeout: cfg.Database.StatementTimeout.Std(),
		})
		if err != nil {
			report.Checks = append(report.Checks, doctorCheck{Name: "database", Status: "fail", Detail: err.Error()})
			report.OK = false
		} else {
			defer st.Close()
			checkMigrations(&report, ctx, cfg)
			checkInventory(&report, ctx, st)
		}
	}

	checkGateway(&report, parent, cfg)
	for _, check := range report.Checks {
		if check.Status == "fail" {
			report.OK = false
		}
	}
	return report
}

func checkMigrations(report *doctorReport, ctx context.Context, cfg *config.Config) {
	status, err := store.MigrationStatus(ctx, cfg.Database.URL)
	if err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "migrations", Status: "fail", Detail: err.Error()})
		return
	}
	switch {
	case status.Dirty:
		report.Checks = append(report.Checks, doctorCheck{Name: "migrations", Status: "fail",
			Detail: fmt.Sprintf("schema_migrations is dirty at version %d", status.Current)})
	case !status.UpToDate:
		report.Checks = append(report.Checks, doctorCheck{Name: "migrations", Status: "warn",
			Detail: fmt.Sprintf("current %d, pending %v; run `zeta-hub migrate up`", status.Current, status.Pending)})
	default:
		report.Checks = append(report.Checks, doctorCheck{Name: "migrations", Status: "ok",
			Detail: fmt.Sprintf("schema version %d", status.Current)})
	}
}

func checkInventory(report *doctorReport, ctx context.Context, st *store.Store) {
	inventory, err := st.Inventory(ctx)
	if err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "inventory", Status: "fail", Detail: err.Error()})
		return
	}
	report.Inventory = &inventory
	report.Checks = append(report.Checks, doctorCheck{Name: "inventory", Status: "ok",
		Detail: fmt.Sprintf("%d org(s), %d team(s), %d principal(s), %d active key(s)",
			inventory.Orgs, inventory.Teams, inventory.Principals, inventory.ActiveKeys)})

	warnings, err := st.DoctorWarnings(ctx)
	if err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "grants", Status: "fail", Detail: err.Error()})
		return
	}
	report.Warnings = warnings
	status := "ok"
	if len(warnings) > 0 {
		status = "warn"
	}
	report.Checks = append(report.Checks, doctorCheck{Name: "grants", Status: status,
		Detail: fmt.Sprintf("%d warning(s)", len(warnings))})
}

func checkGateway(report *doctorReport, parent context.Context, cfg *config.Config) {
	if cfg.Upstream.GatewayURL == "" {
		report.Checks = append(report.Checks, doctorCheck{Name: "gateway", Status: "fail", Detail: "upstream.gateway_url is not configured"})
		return
	}
	token, err := cfg.GatewayTokenValue()
	if err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "gateway_token", Status: "fail", Detail: err.Error()})
		return
	}
	if token == "" && !cfg.Upstream.AllowNoAuth {
		report.Checks = append(report.Checks, doctorCheck{Name: "gateway_token", Status: "fail",
			Detail: "no gateway token configured (set ZETA_HUB_GATEWAY_TOKEN or upstream.gateway_token_file)"})
	}

	client, err := gateway.New(cfg.Upstream.GatewayURL, token, cfg.Upstream.ResponseHeaderTimeout.Std())
	if err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "gateway", Status: "fail", Detail: err.Error()})
		return
	}

	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	if err := client.Health(ctx); err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "gateway", Status: "fail", Detail: err.Error()})
	} else {
		report.Checks = append(report.Checks, doctorCheck{Name: "gateway", Status: "ok", Detail: "healthz reachable"})
	}

	catalogCtx, catalogCancel := context.WithTimeout(parent, 10*time.Second)
	defer catalogCancel()
	models, err := client.Catalog(catalogCtx)
	if err != nil {
		report.Checks = append(report.Checks, doctorCheck{Name: "catalog", Status: "fail", Detail: err.Error()})
		return
	}
	report.Checks = append(report.Checks, doctorCheck{Name: "catalog", Status: "ok", Detail: fmt.Sprintf("%d model(s) advertised", len(models))})
}

func printDoctorHuman(a *app, report doctorReport) {
	fmt.Fprintf(a.stdout, "zeta-hub doctor %s\n\n", report.Version)
	rows := make([][]string, 0, len(report.Checks))
	for _, check := range report.Checks {
		rows = append(rows, []string{check.Status, check.Name, check.Detail})
	}
	_ = writeTable(a.stdout, []string{"STATUS", "CHECK", "DETAIL"}, rows)
	if report.Inventory != nil {
		fmt.Fprintf(a.stdout, "\ninventory: %d org(s), %d team(s), %d principal(s), %d active key(s), %d grant(s)\n",
			report.Inventory.Orgs, report.Inventory.Teams, report.Inventory.Principals,
			report.Inventory.ActiveKeys, report.Inventory.Grants)
	}
	for _, warning := range report.Warnings {
		fmt.Fprintf(a.stdout, "warning: %s\n", warning)
	}
	if report.OK {
		fmt.Fprintln(a.stdout, "\nok")
	} else {
		fmt.Fprintln(a.stdout, "\nfailed")
	}
}
