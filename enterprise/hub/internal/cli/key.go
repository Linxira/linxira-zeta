package cli

import (
	"fmt"
	"time"

	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/keys"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newKeyCommand(a *app) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "key",
		Short: "Issue, list, rotate, and revoke hub keys",
	}
	cmd.AddCommand(
		newKeyIssueCommand(a),
		newKeyListCommand(a),
		newKeyRotateCommand(a),
		newKeyRevokeCommand(a),
	)
	return cmd
}

func newKeyIssueCommand(a *app) *cobra.Command {
	var orgSlug, principalSlug, teamSlug, label, expiresRaw string
	var teamOwned, asJSON bool
	cmd := &cobra.Command{
		Use:   "issue",
		Short: "Issue a principal or team-owned key; the secret is shown once",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			if principalSlug == "" && teamSlug == "" {
				return usageError("one of --principal or --team is required")
			}
			if principalSlug != "" && teamOwned {
				return usageError("--team-owned is only valid with --team and no --principal")
			}
			if teamSlug != "" && principalSlug == "" && !teamOwned {
				return usageError("team-owned keys require --team-owned")
			}
			if label == "" {
				return usageError("--label is required")
			}

			ttl := cfg.Auth.DefaultKeyTTL.Std()
			if expiresRaw != "" {
				parsed, err := time.ParseDuration(expiresRaw)
				if err != nil || parsed <= 0 {
					return usageError("--expires must be a positive duration such as 2160h")
				}
				ttl = parsed
			}
			expiresAt := time.Now().UTC().Add(ttl)

			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				org, err := a.resolveOrg(ctx, st, orgSlug)
				if err != nil {
					return err
				}
				req := store.KeyIssueRequest{
					OrgID:     org.ID,
					Label:     label,
					ExpiresAt: &expiresAt,
				}
				if principalSlug != "" {
					principal, err := a.resolvePrincipal(ctx, st, org.ID, principalSlug)
					if err != nil {
						return err
					}
					if principal.Status != "active" {
						return fmt.Errorf("%w: principal is disabled", store.ErrInvalid)
					}
					if teamSlug != "" {
						team, err := a.resolveTeam(ctx, st, org.ID, teamSlug)
						if err != nil {
							return err
						}
						if team.ID != principal.TeamID {
							return usageError("--team does not match the principal's team")
						}
					}
					req.TeamID = principal.TeamID
					req.PrincipalID = &principal.ID
				} else {
					team, err := a.resolveTeam(ctx, st, org.ID, teamSlug)
					if err != nil {
						return err
					}
					req.TeamID = team.ID
				}

				issued, err := st.IssueKey(ctx, actor(), req)
				if err != nil {
					return err
				}
				return printIssuedKey(a.stdout, a.stderr, asJSON, viewIssuedKey(issued))
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&principalSlug, "principal", "", "principal slug (person/service key)")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug (team-owned key or principal team check)")
	cmd.Flags().BoolVar(&teamOwned, "team-owned", false, "issue a team service key with no person attribution")
	cmd.Flags().StringVar(&label, "label", "", "key label, e.g. laptop or ci")
	cmd.Flags().StringVar(&expiresRaw, "expires", "", "key lifetime, e.g. 2160h (default: auth.default_key_ttl)")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit one JSON object including the token")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}

func newKeyListCommand(a *app) *cobra.Command {
	var orgSlug, teamSlug, principalSlug, status string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List key metadata (never secrets or hashes)",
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
				filter := store.KeyFilter{OrgID: org.ID, Status: status}
				if teamSlug != "" {
					team, err := a.resolveTeam(ctx, st, org.ID, teamSlug)
					if err != nil {
						return err
					}
					id := team.ID
					filter.TeamID = &id
				}
				if principalSlug != "" {
					principal, err := a.resolvePrincipal(ctx, st, org.ID, principalSlug)
					if err != nil {
						return err
					}
					id := principal.ID
					filter.PrincipalID = &id
				}
				listed, err := st.ListKeys(ctx, filter)
				if err != nil {
					return err
				}
				if asJSON {
					return writeJSON(a.stdout, listed)
				}
				rows := make([][]string, 0, len(listed))
				for _, k := range listed {
					expires := ""
					if k.ExpiresAt != nil {
						expires = k.ExpiresAt.UTC().Format(time.RFC3339)
					}
					rows = append(rows, []string{k.PublicID, k.Label, k.OwnerType, k.Status, expires})
				}
				return writeTable(a.stdout, []string{"PUBLIC ID", "LABEL", "OWNER", "STATUS", "EXPIRES"}, rows)
			})
		},
	}
	cmd.Flags().StringVar(&orgSlug, "org", "", "org slug")
	cmd.Flags().StringVar(&teamSlug, "team", "", "team slug")
	cmd.Flags().StringVar(&principalSlug, "principal", "", "principal slug")
	cmd.Flags().StringVar(&status, "status", "", "filter: active, revoked, or expired")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit JSON")
	_ = cmd.MarkFlagRequired("org")
	return cmd
}

func newKeyRotateCommand(a *app) *cobra.Command {
	var graceRaw string
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "rotate <public-id>",
		Short: "Issue a replacement key and expire the old one after a grace period",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			grace := 24 * time.Hour
			if graceRaw != "" {
				parsed, err := time.ParseDuration(graceRaw)
				if err != nil || parsed <= 0 {
					return usageError("--grace must be a positive duration such as 24h")
				}
				grace = parsed
			}
			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				issued, err := st.RotateKey(ctx, actor(), args[0], grace, cfg.Auth.DefaultKeyTTL.Std())
				if err != nil {
					return err
				}
				return printIssuedKey(a.stdout, a.stderr, asJSON, viewIssuedKey(issued))
			})
		},
	}
	cmd.Flags().StringVar(&graceRaw, "grace", "24h", "how long the old key stays valid")
	cmd.Flags().BoolVar(&asJSON, "json", false, "emit one JSON object including the token")
	return cmd
}

func newKeyRevokeCommand(a *app) *cobra.Command {
	var reason string
	cmd := &cobra.Command{
		Use:   "revoke <public-id>",
		Short: "Revoke a key immediately",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if !keys.ValidPublicID(args[0]) {
				return usageError("invalid public id %q", args[0])
			}
			cfg, _, err := a.loadConfig()
			if err != nil {
				return err
			}
			ctx := cmd.Context()
			return a.withStore(ctx, cfg, func(st *store.Store) error {
				if err := st.RevokeKey(ctx, actor(), args[0], reason); err != nil {
					return err
				}
				_, err := fmt.Fprintf(a.stdout, "revoked %s\n", args[0])
				return err
			})
		},
	}
	cmd.Flags().StringVar(&reason, "reason", "", "reason for the revocation (required)")
	_ = cmd.MarkFlagRequired("reason")
	return cmd
}
