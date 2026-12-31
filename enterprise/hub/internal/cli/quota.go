package cli

import (
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newQuotaCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "quota",
		Short: "Manage UTC day/month org and team quotas",
	}
	cmd.AddCommand(newQuotaSetCommand(a), newQuotaShowCommand(a))
	return cmd
}

func newQuotaSetCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, periodRaw string
	var tokens, requests int64
	var unlimited, asJSON bool
	cmd := &cobra.Command{
		Use:   "set",
		Short: "Set org or team limits (nil means unlimited)",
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
			limits := store.QuotaLimits{}
			if unlimited {
				if cmd.Flags().Changed("tokens") || cmd.Flags().Changed("requests") {
					return usageError("--unlimited cannot be combined with --tokens or --requests")
				}
			} else {
				if !cmd.Flags().Changed("tokens") && !cmd.Flags().Changed("requests") {
					return usageError("set at least one of --tokens, --requests, or --unlimited")
				}
				if cmd.Flags().Changed("tokens") {
					limits.TokenLimit = &tokens
				}
				if cmd.Flags().Changed("requests") {
					limits.RequestLimit = &requests
				}
			}

			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := a.resolveOrg(ctx, st, orgSlug)
				if err != nil {
					return err
				}
				var quota *store.Quota
				if teamSlug == "" {
					quota, err = st.SetOrgQuota(ctx, actor(), org.ID, period, limits)
				} else {
					var team *store.Team
					team, err = a.resolveTeam(ctx, st, org.ID, teamSlug)
					if err != nil {
						return err
					}
					quota, err = st.SetTeamQuota(ctx, actor(), org.ID, team.ID, period, limits)
				}
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, quota)
				}
				_, err = fmt.Fprintf(a.stdout, "%s quota for %s: tokens=%s requests=%s\n",
					quota.Period, quota.Scope, formatLimit(quota.TokenLimit), formatLimit(quota.RequestLimit))
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug (omit for an org quota)")
	cmd.Flags().StringVar(&periodRaw, "period", "month", "quota period: day or month (UTC)")
	cmd.Flags().Int64Var(&tokens, "tokens", 0, "token limit for the period")
	cmd.Flags().Int64Var(&requests, "requests", 0, "request limit for the period")
	cmd.Flags().BoolVar(&unlimited, "unlimited", false, "remove the token and request limits")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}

func newQuotaShowCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "show",
		Short: "Show org and team quotas",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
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
				quotas, err := st.GetQuotas(ctx, org.ID, teamID)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, quotas)
				}
				rows := make([][]string, 0, len(quotas))
				for _, q := range quotas {
					rows = append(rows, []string{
						q.Scope, q.Period, formatLimit(q.TokenLimit), formatLimit(q.RequestLimit),
						q.UpdatedAt.UTC().Format(time.RFC3339),
					})
				}
				return writeTable(a.stdout, []string{"SCOPE", "PERIOD", "TOKENS", "REQUESTS", "UPDATED"}, rows)
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}
