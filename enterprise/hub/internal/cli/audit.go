package cli

import (
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newAuditCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "audit",
		Short: "Read the append-only audit log",
	}
	cmd.AddCommand(newAuditListCommand(a))
	return cmd
}

func newAuditListCommand(a *app) *cobra.Command {
	var orgSlug, target, sinceRaw string
	var limit int
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List audit events for an org",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			targetKind, targetID := "", ""
			if target != "" {
				idx := strings.IndexByte(target, ':')
				if idx <= 0 || idx == len(target)-1 {
					return usageError("--target must look like key:<public-id>")
				}
				targetKind, targetID = target[:idx], target[idx+1:]
			}
			var since *time.Time
			if sinceRaw != "" {
				parsed, err := time.Parse(time.RFC3339, sinceRaw)
				if err != nil {
					return usageError("--since must be RFC3339")
				}
				since = &parsed
			}

			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := a.resolveOrg(ctx, st, orgSlug)
				if err != nil {
					return err
				}
				events, err := st.ListAudit(ctx, org.ID, targetKind, targetID, since, limit)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, events)
				}
				rows := make([][]string, 0, len(events))
				for _, e := range events {
					rows = append(rows, []string{
						e.OccurredAt.UTC().Format(time.RFC3339),
						e.Action,
						e.TargetKind + ":" + e.TargetID,
						e.ActorID,
					})
				}
				return writeTable(a.stdout, []string{"TIME", "ACTION", "TARGET", "ACTOR"}, rows)
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&target, "target", "", "filter by target, e.g. key:<public-id>")
	cmd.Flags().StringVar(&sinceRaw, "since", "", "only events at or after this RFC3339 time")
	cmd.Flags().IntVar(&limit, "limit", 200, "maximum events to return")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}
