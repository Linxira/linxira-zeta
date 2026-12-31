package cli

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/policy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func (a *app) resolveOrg(ctx context.Context, st *store.Store, slug string) (*store.Org, error) {
	org, err := st.OrgBySlug(ctx, slug)
	if errors.Is(err, store.ErrNotFound) {
		return nil, fmt.Errorf("%w: org %q", store.ErrNotFound, slug)
	}
	if err != nil {
		return nil, err
	}
	return org, nil
}

func (a *app) resolveTeam(ctx context.Context, st *store.Store, orgID uuid.UUID, slug string) (*store.Team, error) {
	team, err := st.TeamBySlug(ctx, orgID, slug)
	if errors.Is(err, store.ErrNotFound) {
		return nil, fmt.Errorf("%w: team %q", store.ErrNotFound, slug)
	}
	if err != nil {
		return nil, err
	}
	return team, nil
}

func (a *app) resolvePrincipal(ctx context.Context, st *store.Store, orgID uuid.UUID, slug string) (*store.Principal, error) {
	principal, err := st.PrincipalBySlug(ctx, orgID, slug)
	if errors.Is(err, store.ErrNotFound) {
		return nil, fmt.Errorf("%w: principal %q", store.ErrNotFound, slug)
	}
	if err != nil {
		return nil, err
	}
	return principal, nil
}

func newOrgCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "org",
		Short: "Manage top-level organizations",
	}
	cmd.AddCommand(newOrgCreateCommand(a))
	return cmd
}

func newOrgCreateCommand(a *app) *cobra.Command {
	var slug, name string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "create",
		Short: "Create an org and seed its default quota",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			period, err := policy.ParsePeriod(cfg.Quota.Defaults.Org.Period)
			if err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := st.CreateOrg(ctx, actor(), slug, name, period, store.QuotaLimits{
					TokenLimit:   cfg.Quota.Defaults.Org.Tokens,
					RequestLimit: cfg.Quota.Defaults.Org.Requests,
				})
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, org)
				}
				_, err = fmt.Fprintf(a.stdout, "created org %s (%s)\n", org.Slug, org.ID)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&slug, "slug", "", "org slug (lowercase, URL-safe)")
	cmd.Flags().StringVar(&name, "name", "", "display name")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("slug")
	_ = cmd.MarkFlagRequired("name")
	return cmd
}

func newTeamCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "team",
		Short: "Manage second-level teams",
	}
	cmd.AddCommand(newTeamCreateCommand(a))
	return cmd
}

func newTeamCreateCommand(a *app) *cobra.Command {
	var orgSlug, slug, name string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "create",
		Short: "Create a team and seed its default quota",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			period, err := policy.ParsePeriod(cfg.Quota.Defaults.Team.Period)
			if err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := a.resolveOrg(ctx, st, orgSlug)
				if err != nil {
					return err
				}
				team, err := st.CreateTeam(ctx, actor(), org.ID, slug, name, period, store.QuotaLimits{
					TokenLimit:   cfg.Quota.Defaults.Team.Tokens,
					RequestLimit: cfg.Quota.Defaults.Team.Requests,
				})
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, team)
				}
				_, err = fmt.Fprintf(a.stdout, "created team %s/%s (%s)\n", org.Slug, team.Slug, team.ID)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&slug, "slug", "", "team slug")
	cmd.Flags().StringVar(&name, "name", "", "display name")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	_ = cmd.MarkFlagRequired("slug")
	_ = cmd.MarkFlagRequired("name")
	return cmd
}

func newPrincipalCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "principal",
		Short: "Manage person and service seats",
	}
	cmd.AddCommand(
		newPrincipalCreateCommand(a),
		newPrincipalMoveCommand(a),
		newPrincipalDisableCommand(a),
	)
	return cmd
}

func newPrincipalCreateCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, slug, name, email, kind string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "create",
		Short: "Create a principal in a team",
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
				team, err := a.resolveTeam(ctx, st, org.ID, teamSlug)
				if err != nil {
					return err
				}
				var emailPtr *string
				if email != "" {
					emailPtr = &email
				}
				principal, err := st.CreatePrincipal(ctx, actor(), org.ID, team.ID, slug, name, emailPtr, kind)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, principal)
				}
				_, err = fmt.Fprintf(a.stdout, "created %s principal %s/%s in team %s (%s)\n",
					principal.Kind, org.Slug, principal.Slug, team.Slug, principal.ID)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug")
	cmd.Flags().StringVar(&slug, "slug", "", "principal slug")
	cmd.Flags().StringVar(&name, "name", "", "display name")
	cmd.Flags().StringVar(&email, "email", "", "email address (optional)")
	cmd.Flags().StringVar(&kind, "kind", "", "principal kind: person or service")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	_ = cmd.MarkFlagRequired("team")
	_ = cmd.MarkFlagRequired("slug")
	_ = cmd.MarkFlagRequired("name")
	_ = cmd.MarkFlagRequired("kind")
	return cmd
}

func newPrincipalMoveCommand(a *app) *cobra.Command {
	var orgSlug, principalSlug, toTeamSlug string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "move",
		Short: "Move a principal to another team, revoking its keys",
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
				revoked, err := st.MovePrincipal(ctx, actor(), org.ID, principalSlug, toTeamSlug)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, map[string]any{
						"org": org.Slug, "principal": principalSlug, "toTeam": toTeamSlug, "revokedKeys": revoked,
					})
				}
				_, err = fmt.Fprintf(a.stdout, "moved %s to team %s; revoked %d key(s)\n", principalSlug, toTeamSlug, revoked)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&principalSlug, "principal", "", "principal slug")
	cmd.Flags().StringVar(&toTeamSlug, "to-team", "", "destination team slug")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	_ = cmd.MarkFlagRequired("principal")
	_ = cmd.MarkFlagRequired("to-team")
	return cmd
}

func newPrincipalDisableCommand(a *app) *cobra.Command {
	var orgSlug, principalSlug string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "disable",
		Short: "Disable a principal and revoke its keys",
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
				revoked, err := st.DisablePrincipal(ctx, actor(), org.ID, principalSlug)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, map[string]any{
						"org": org.Slug, "principal": principalSlug, "revokedKeys": revoked, "status": "disabled",
					})
				}
				_, err = fmt.Fprintf(a.stdout, "disabled %s; revoked %d key(s)\n", principalSlug, revoked)
				return err
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&principalSlug, "principal", "", "principal slug")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	_ = cmd.MarkFlagRequired("principal")
	return cmd
}
