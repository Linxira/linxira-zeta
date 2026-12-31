package cli

import (
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/reporting"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newSnapshotCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "snapshot",
		Short: "Build zero-token daily/weekly report snapshots for the /factory view",
	}
	cmd.AddCommand(newSnapshotGenerateCommand(a), newSnapshotListCommand(a))
	return cmd
}

func newSnapshotGenerateCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, periodRaw, atRaw string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "generate",
		Short: "Aggregate board progress, worker status, and usage without a model call",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			period, err := reporting.ParsePeriod(periodRaw)
			if err != nil {
				return usageError("%v", err)
			}
			at := time.Now().UTC()
			if atRaw != "" {
				parsed, err := time.Parse(time.RFC3339, atRaw)
				if err != nil {
					return usageError("--at must be RFC3339")
				}
				at = parsed.UTC()
			}
			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := a.resolveOrg(ctx, st, orgSlug)
				if err != nil {
					return err
				}
				var teamID *uuid.UUID
				if teamSlug != "" {
					team, err := a.resolveTeam(ctx, st, org.ID, teamSlug)
					if err != nil {
						return err
					}
					id := team.ID
					teamID = &id
				}
				snapshot, err := st.GenerateSnapshot(ctx, org.ID, teamID, period, at)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, snapshot)
				}
				_, err = fmt.Fprintf(a.stdout,
					"generated %s snapshot %s: requests=%d tokens=%d workers=%d board events=%d\n",
					snapshot.PeriodKind, snapshot.ID, snapshot.Totals.Requests,
					snapshotTokenTotal(snapshot.Totals), snapshot.Workers.Workers, snapshot.Board.Events)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug (omit for an org-wide snapshot)")
	cmd.Flags().StringVar(&periodRaw, "period", "day", "reporting period: day or week (Monday UTC)")
	cmd.Flags().StringVar(&atRaw, "at", "", "window anchor (RFC3339); defaults to now")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}

func newSnapshotListCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, periodRaw string
	var limit int
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List stored report snapshots",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			var period *reporting.Period
			if periodRaw != "" {
				parsed, err := reporting.ParsePeriod(periodRaw)
				if err != nil {
					return usageError("%v", err)
				}
				period = &parsed
			}
			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := a.resolveOrg(ctx, st, orgSlug)
				if err != nil {
					return err
				}
				var teamID *uuid.UUID
				if teamSlug != "" {
					team, err := a.resolveTeam(ctx, st, org.ID, teamSlug)
					if err != nil {
						return err
					}
					id := team.ID
					teamID = &id
				}
				snapshots, err := st.ListSnapshots(ctx, org.ID, teamID, period, limit)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, snapshots)
				}
				rows := make([][]string, 0, len(snapshots))
				for _, snapshot := range snapshots {
					rows = append(rows, []string{
						string(snapshot.PeriodKind),
						time.UnixMilli(snapshot.PeriodStartMs).UTC().Format(time.RFC3339),
						time.UnixMilli(snapshot.GeneratedAtMs).UTC().Format(time.RFC3339),
						fmt.Sprintf("%d", snapshot.Totals.Requests),
						fmt.Sprintf("%d", snapshotTokenTotal(snapshot.Totals)),
						fmt.Sprintf("%d", snapshot.Workers.Workers),
					})
				}
				return writeTable(a.stdout, []string{"PERIOD", "START", "GENERATED", "REQUESTS", "TOKENS", "WORKERS"}, rows)
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug")
	cmd.Flags().StringVar(&periodRaw, "period", "", "filter: day or week")
	cmd.Flags().IntVar(&limit, "limit", 50, "maximum snapshots to return")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}

func snapshotTokenTotal(totals reporting.SnapshotTotals) int64 {
	return totals.InputTokens + totals.OutputTokens + totals.CacheReadTokens + totals.CacheWriteTokens
}
