package cli

import (
	"fmt"
	"strconv"

	"github.com/google/uuid"
	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newGrantCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "grant",
		Short: "Manage org caps and team model grants",
	}
	cmd.AddCommand(
		newGrantAddCommand(a),
		newGrantRemoveCommand(a),
		newGrantListCommand(a),
	)
	return cmd
}

func newGrantAddCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, model, kind string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "add",
		Short: "Add an org cap or a team grant covered by an org cap",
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
				var created bool
				var scope string
				if teamSlug == "" {
					created, err = st.AddOrgGrant(ctx, actor(), org.ID, model, kind)
					scope = "org " + org.Slug
				} else {
					var team *store.Team
					team, err = a.resolveTeam(ctx, st, org.ID, teamSlug)
					if err != nil {
						return err
					}
					created, err = st.AddTeamGrant(ctx, actor(), org.ID, team.ID, model, kind)
					scope = "team " + org.Slug + "/" + team.Slug
				}
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, map[string]any{
						"scope": scope, "modelPattern": model, "modelKind": kind, "created": created,
					})
				}
				state := "already present"
				if created {
					state = "created"
				}
				_, err = fmt.Fprintf(a.stdout, "grant %s: %s (%s) for %s\n", state, model, kind, scope)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug (omit for an org cap)")
	cmd.Flags().StringVar(&model, "model", "", "model pattern: provider/* or provider/model-id")
	cmd.Flags().StringVar(&kind, "kind", "chat", "route kind: "+kindList())
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	_ = cmd.MarkFlagRequired("model")
	return cmd
}

func newGrantRemoveCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, model, kind string
	cmd := &cobra.Command{
		Use:   "remove",
		Short: "Remove an org cap or team grant",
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
				if teamSlug == "" {
					if err := st.RemoveOrgGrant(ctx, actor(), org.ID, model, kind); err != nil {
						return err
					}
					_, err = fmt.Fprintf(a.stdout, "removed org grant %s (%s) from %s\n", model, kind, org.Slug)
					return err
				}
				team, err := a.resolveTeam(ctx, st, org.ID, teamSlug)
				if err != nil {
					return err
				}
				if err := st.RemoveTeamGrant(ctx, actor(), org.ID, team.ID, model, kind); err != nil {
					return err
				}
				_, err = fmt.Fprintf(a.stdout, "removed team grant %s (%s) from %s/%s\n", model, kind, org.Slug, team.Slug)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug (omit for an org cap)")
	cmd.Flags().StringVar(&model, "model", "", "model pattern")
	cmd.Flags().StringVar(&kind, "kind", "chat", "route kind: "+kindList())
	_ = cmd.MarkFlagRequired("org")
	_ = cmd.MarkFlagRequired("model")
	return cmd
}

func newGrantListCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List org caps and team grants",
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
				grants, err := st.ListGrants(ctx, org.ID, teamID)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, grants)
				}
				rows := make([][]string, 0, len(grants))
				for _, g := range grants {
					rows = append(rows, []string{g.Scope, g.ModelPattern, g.ModelKind, g.GrantedBy, g.GrantedAt.UTC().Format(timeLayout)})
				}
				return writeTable(a.stdout, []string{"SCOPE", "PATTERN", "KIND", "GRANTED BY", "GRANTED"}, rows)
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug (also lists team grants)")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}

func kindList() string {
	out := ""
	for i, kind := range policy.Kinds {
		if i > 0 {
			out += ", "
		}
		out += kind
	}
	return out
}

const timeLayout = "2006-01-02 15:04:05Z"

// int64Flag renders a nullable limit.
func formatLimit(limit *int64) string {
	if limit == nil {
		return "unlimited"
	}
	return strconv.FormatInt(*limit, 10)
}
