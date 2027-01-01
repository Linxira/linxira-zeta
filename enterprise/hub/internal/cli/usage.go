package cli

import (
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newUsageCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "usage",
		Short: "Read body-free enterprise usage metadata",
	}
	cmd.AddCommand(newUsageSummaryCommand(a))
	cmd.AddCommand(newUsageRequestsCommand(a))
	return cmd
}

func newUsageSummaryCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, periodRaw, fromRaw, toRaw string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "summary",
		Short: "Aggregate usage events by period, model, and principal",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			period, err := policy.ParsePeriod(periodRaw)
			if err != nil {
				return usageError("%v", err)
			}
			now := time.Now().UTC()
			from := policy.PeriodStart(now, period)
			to := policy.NextBoundary(now, period)
			if fromRaw != "" {
				parsed, err := time.Parse(time.RFC3339, fromRaw)
				if err != nil {
					return usageError("--from must be RFC3339, e.g. 2026-12-01T00:00:00Z")
				}
				from = parsed.UTC()
			}
			if toRaw != "" {
				parsed, err := time.Parse(time.RFC3339, toRaw)
				if err != nil {
					return usageError("--to must be RFC3339, e.g. 2027-01-01T00:00:00Z")
				}
				to = parsed.UTC()
			}
			if !from.Before(to) {
				return usageError("--from must be before --to")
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
				summary, err := st.UsageSummary(ctx, org.ID, teamID, period, from, to)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, summary)
				}
				fmt.Fprintf(a.stdout, "scope %s %s, period %s %s .. %s\n\n",
					summary.Scope.Kind, summary.Scope.ID, summary.Period.Kind,
					time.UnixMilli(summary.Period.StartMs).UTC().Format(time.RFC3339),
					time.UnixMilli(summary.Period.EndMs).UTC().Format(time.RFC3339))
				totals := [][]string{{
					fmt.Sprintf("%d", summary.Totals.Requests),
					fmt.Sprintf("%d", summary.Totals.InputTokens),
					fmt.Sprintf("%d", summary.Totals.OutputTokens),
					fmt.Sprintf("%d", summary.Totals.CacheReadTokens),
					fmt.Sprintf("%d", summary.Totals.CacheWriteTokens),
					fmt.Sprintf("%.6f", summary.Totals.CostUsd),
					fmt.Sprintf("%d", summary.Totals.CostKnownRequests),
					fmt.Sprintf("%d", summary.Totals.TokenKnownRequests),
					fmt.Sprintf("%d", summary.Totals.NotReportedRequests),
				}}
				if err := writeTable(a.stdout,
					[]string{"REQUESTS", "INPUT", "OUTPUT", "CACHE READ", "CACHE WRITE", "COST USD", "COST KNOWN", "TOKENS KNOWN", "NOT REPORTED"},
					totals); err != nil {
					return err
				}
				if len(summary.ByModel) > 0 {
					fmt.Fprintln(a.stdout, "\nby model:")
					rows := make([][]string, 0, len(summary.ByModel))
					for _, m := range summary.ByModel {
						rows = append(rows, []string{m.Provider, m.Model, fmt.Sprintf("%d", m.Requests), fmt.Sprintf("%d", m.InputTokens), fmt.Sprintf("%d", m.OutputTokens)})
					}
					if err := writeTable(a.stdout, []string{"PROVIDER", "MODEL", "REQUESTS", "INPUT", "OUTPUT"}, rows); err != nil {
						return err
					}
				}
				if len(summary.ByPrincipal) > 0 {
					fmt.Fprintln(a.stdout, "\nby principal:")
					rows := make([][]string, 0, len(summary.ByPrincipal))
					for _, p := range summary.ByPrincipal {
						rows = append(rows, []string{p.PrincipalID, p.DisplayName, fmt.Sprintf("%d", p.Requests)})
					}
					if err := writeTable(a.stdout, []string{"PRINCIPAL ID", "NAME", "REQUESTS"}, rows); err != nil {
						return err
					}
				}
				return nil
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug")
	cmd.Flags().StringVar(&periodRaw, "period", "month", "period: day or month (UTC)")
	cmd.Flags().StringVar(&fromRaw, "from", "", "window start (RFC3339); defaults to the period start")
	cmd.Flags().StringVar(&toRaw, "to", "", "window end exclusive (RFC3339); defaults to the period end")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}

// newUsageRequestsCommand reads the request ledger. It is the operator view for
// reconciliation: a request that stays "open" was admitted but never settled.
func newUsageRequestsCommand(a *app) *cobra.Command {
	var orgSlug, statusRaw, sinceRaw string
	var limit int
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "requests",
		Short: "List request-ledger rows (one per admitted inference request)",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			switch statusRaw {
			case "", "open", "settled", "upstream_error", "client_abort", "abandoned":
			default:
				return usageError("--status must be open, settled, upstream_error, client_abort, or abandoned")
			}
			filter := store.LedgerFilter{Status: statusRaw, Limit: limit}
			if sinceRaw != "" {
				parsed, err := time.Parse(time.RFC3339, sinceRaw)
				if err != nil {
					return usageError("--since must be RFC3339, e.g. 2026-12-01T00:00:00Z")
				}
				filter.Since = parsed.UTC()
			}

			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := a.resolveOrg(ctx, st, orgSlug)
				if err != nil {
					return err
				}
				records, err := st.ListRequests(ctx, org.ID, filter)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, records)
				}
				if len(records) == 0 {
					fmt.Fprintln(a.stdout, "no requests")
					return nil
				}
				rows := make([][]string, 0, len(records))
				for _, record := range records {
					errorClass := ""
					if record.ErrorClass != nil {
						errorClass = *record.ErrorClass
					}
					rows = append(rows, []string{
						record.RequestID.String(),
						record.StartedAt.UTC().Format(time.RFC3339),
						record.Status,
						record.Protocol,
						record.Provider + "/" + record.Model,
						errorClass,
					})
				}
				return writeTable(a.stdout,
					[]string{"REQUEST ID", "STARTED", "STATUS", "PROTOCOL", "MODEL", "ERROR"}, rows)
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&statusRaw, "status", "", "filter: open, settled, upstream_error, client_abort, abandoned")
	cmd.Flags().StringVar(&sinceRaw, "since", "", "only requests started at or after this RFC3339 timestamp")
	cmd.Flags().IntVar(&limit, "limit", 100, "maximum rows (1-1000)")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}
