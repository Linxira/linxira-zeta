package cli

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/spf13/cobra"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/gateway"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/observability"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/proxy"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/server"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

func newServeCommand(a *app) *cobra.Command {
	var insecureHTTP bool
	cmd := &cobra.Command{
		Use:   "serve",
		Short: "Run the public inference and admin listeners",
		Long: `Run the hub data plane.

The public listener serves the pinned inference surface — POST /v1/pi/stream,
GET /v1/pi/models, POST /v1/chat/completions, GET /v1/models — behind hub key
authentication, org/team entitlements, quota admission, a body-free request
ledger, and usage settlement. Every other public path answers 404.

The admin listener serves /healthz, /readyz, and /metrics only. The hub refuses
to start against an outdated schema; run ` + "`zeta-hub migrate up`" + ` first.`,
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, source, err := a.loadConfig()
			if err != nil {
				return err
			}
			if err := cfg.ValidateServe(insecureHTTP); err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			logger, err := observability.NewLogger(cfg.Logging.Level, cfg.Logging.Format, a.stderr)
			if err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}

			ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt, syscall.SIGTERM)
			defer stop()

			st, err := a.openStore(ctx, cfg)
			if err != nil {
				return err
			}
			defer st.Close()

			statusCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
			status, err := store.MigrationStatus(statusCtx, cfg.Database.URL)
			cancel()
			if err != nil {
				return err
			}
			if status.Dirty || !status.UpToDate {
				return &ExitError{Code: ExitUnavailable, Err: fmt.Errorf(
					"database schema is not up to date (current %d, latest %d, dirty %t); run `zeta-hub migrate up`",
					status.Current, status.Latest, status.Dirty)}
			}

			token, err := cfg.GatewayTokenValue()
			if err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			upstream, err := gateway.NewProxy(cfg.Upstream.GatewayURL, token, gateway.ProxyOptions{
				ResponseHeaderTimeout: cfg.Upstream.ResponseHeaderTimeout.Std(),
				IdleConnTimeout:       cfg.Upstream.IdleConnTimeout.Std(),
				MaxIdleConnsPerHost:   cfg.Upstream.MaxIdleConnsPerHost,
			})
			if err != nil {
				return &ExitError{Code: ExitUsage, Err: err}
			}
			inferenceHandler := proxy.New(proxy.Options{
				MaxBodyBytes:         cfg.Metering.MaxBodyBytes,
				MaxResponseScanBytes: cfg.Metering.MaxResponseScanBytes,
				StoreClientInstallID: cfg.Metering.StoreClientInstallID,
				StoreHostname:        cfg.Metering.StoreHostname,
				SettleTimeout:        10 * time.Second,
			}, st, upstream, logger)

			srv := server.New(server.Config{
				PublicAddr:        cfg.Server.Bind,
				AdminAddr:         cfg.Server.AdminBind,
				TLSCertFile:       cfg.Server.TLS.CertFile,
				TLSKeyFile:        cfg.Server.TLS.KeyFile,
				ReadHeaderTimeout: cfg.Server.ReadHeaderTimeout.Std(),
				IdleTimeout:       cfg.Server.IdleTimeout.Std(),
				ShutdownTimeout:   cfg.Server.ShutdownTimeout.Std(),
				MaxHeaderBytes:    cfg.Server.MaxHeaderBytes,
				MaxInflight:       cfg.Server.MaxInflight,
				TrustProxyHeaders: cfg.Server.TrustProxyHeaders,
				Version:           Version,
				Inference:         inferenceHandler,
				Collectors:        inferenceHandler.Collectors(),
			}, st.Ping, logger)

			logger.Info("starting zeta-hub",
				"version", Version,
				"config", source,
				"public", cfg.Server.Bind,
				"admin", cfg.Server.AdminBind,
			)
			if err := srv.Run(ctx); err != nil {
				return err
			}
			logger.Info("zeta-hub stopped")
			return nil
		},
	}
	cmd.Flags().BoolVar(&insecureHTTP, "insecure-http", false,
		"allow plaintext on a non-loopback bind (only when a TLS proxy is in front)")
	return cmd
}
