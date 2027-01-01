// Package server serves the hub data plane: the public inference surface and
// the admin health/readiness/metrics listener.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

// Config is the runtime listener configuration.
type Config struct {
	PublicAddr        string
	AdminAddr         string
	TLSCertFile       string
	TLSKeyFile        string
	ReadHeaderTimeout time.Duration
	IdleTimeout       time.Duration
	ShutdownTimeout   time.Duration
	MaxHeaderBytes    int
	MaxInflight       int
	TrustProxyHeaders bool
	Version           string
	// Inference serves the public /v1/* surface. A nil value keeps the
	// foundation behavior: every public path answers 404.
	Inference Inference
	// Collectors are extra metrics registered on the admin listener.
	Collectors []prometheus.Collector
}

// Inference is the public inference plane. The server owns the transport
// concerns — tracing id, in-flight cap, request metrics, graceful shutdown —
// and hands the implementation the request id so its own durable records can
// be correlated with a log line.
type Inference interface {
	ServeInference(w http.ResponseWriter, r *http.Request, requestID string)
}

// ReadyFunc reports whether the hub can serve traffic. An error means 503.
type ReadyFunc func(ctx context.Context) error

// Server owns both listeners and the metrics registry.
type Server struct {
	cfg      Config
	log      *slog.Logger
	ready    ReadyFunc
	metrics  *prometheus.Registry
	inflight chan struct{}

	readyGauge prometheus.Gauge
	requests   *prometheus.CounterVec

	public *http.Server
	admin  *http.Server
}

// New builds both HTTP servers. It does not listen.
func New(cfg Config, ready ReadyFunc, log *slog.Logger) *Server {
	if cfg.MaxInflight < 1 {
		cfg.MaxInflight = 1
	}
	if cfg.ShutdownTimeout <= 0 {
		cfg.ShutdownTimeout = 30 * time.Second
	}
	registry := prometheus.NewRegistry()
	buildInfo := prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "zeta_hub_build_info",
		Help: "Build information for the zeta-hub binary.",
	}, []string{"version"})
	readyGauge := prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "zeta_hub_ready",
		Help: "Whether the hub currently reports ready (1) or not (0).",
	})
	requests := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "zeta_hub_http_requests_total",
		Help: "HTTP requests by listener plane, method, and status code.",
	}, []string{"plane", "method", "status"})
	registry.MustRegister(buildInfo, readyGauge, requests)
	for _, collector := range cfg.Collectors {
		registry.MustRegister(collector)
	}
	buildInfo.WithLabelValues(cfg.Version).Set(1)

	s := &Server{
		cfg:        cfg,
		log:        log,
		ready:      ready,
		metrics:    registry,
		inflight:   make(chan struct{}, cfg.MaxInflight),
		readyGauge: readyGauge,
		requests:   requests,
	}
	s.public = &http.Server{
		Addr:              cfg.PublicAddr,
		Handler:           s.publicHandler(),
		ReadHeaderTimeout: cfg.ReadHeaderTimeout,
		IdleTimeout:       cfg.IdleTimeout,
		MaxHeaderBytes:    cfg.MaxHeaderBytes,
	}
	s.admin = &http.Server{
		Addr:              cfg.AdminAddr,
		Handler:           s.adminHandler(),
		ReadHeaderTimeout: cfg.ReadHeaderTimeout,
		IdleTimeout:       cfg.IdleTimeout,
		MaxHeaderBytes:    cfg.MaxHeaderBytes,
	}
	return s
}

// Run starts both listeners and blocks until ctx is canceled or a listener
// fails. Shutdown is graceful up to ShutdownTimeout.
func (s *Server) Run(ctx context.Context) error {
	errCh := make(chan error, 2)
	var wg sync.WaitGroup

	wg.Add(1)
	go func() {
		defer wg.Done()
		var err error
		if s.cfg.TLSCertFile != "" {
			err = s.public.ListenAndServeTLS(s.cfg.TLSCertFile, s.cfg.TLSKeyFile)
		} else {
			err = s.public.ListenAndServe()
		}
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- fmt.Errorf("public listener: %w", err)
		}
	}()

	wg.Add(1)
	go func() {
		defer wg.Done()
		if err := s.admin.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- fmt.Errorf("admin listener: %w", err)
		}
	}()

	var runErr error
	select {
	case <-ctx.Done():
	case runErr = <-errCh:
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), s.cfg.ShutdownTimeout)
	defer cancel()
	var shutdownWG sync.WaitGroup
	for _, srv := range []*http.Server{s.public, s.admin} {
		shutdownWG.Add(1)
		go func(srv *http.Server) {
			defer shutdownWG.Done()
			if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, context.Canceled) {
				s.log.Warn("shutdown", "error", err)
			}
		}(srv)
	}
	shutdownWG.Wait()
	wg.Wait()
	return runErr
}

func (s *Server) publicHandler() http.Handler {
	mux := http.NewServeMux()
	if s.cfg.Inference == nil {
		mux.HandleFunc("/", s.handleNotFound)
	} else {
		inference := s.cfg.Inference
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			inference.ServeInference(w, r, requestIDFrom(r.Context()))
		})
	}
	return s.observe("public", s.limitInflight(mux))
}

func (s *Server) adminHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", s.handleHealth)
	mux.HandleFunc("/readyz", s.handleReady)
	mux.Handle("/metrics", promhttp.HandlerFor(s.metrics, promhttp.HandlerOpts{}))
	return s.observe("admin", mux)
}

func (s *Server) handleNotFound(w http.ResponseWriter, r *http.Request) {
	writeJSONError(w, http.StatusNotFound, "not_found", "not found")
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if s.ready == nil {
		s.readyGauge.Set(1)
		writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
		return
	}
	if err := s.ready(ctx); err != nil {
		s.readyGauge.Set(0)
		s.log.Warn("readiness failed", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "not_ready"})
		return
	}
	s.readyGauge.Set(1)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func (s *Server) limitInflight(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case s.inflight <- struct{}{}:
			defer func() { <-s.inflight }()
			next.ServeHTTP(w, r)
		default:
			w.Header().Set("Retry-After", "1")
			writeJSONError(w, http.StatusServiceUnavailable, "overloaded", "hub is at its in-flight limit")
		}
	})
}

func (s *Server) observe(plane string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		requestID := uuid.NewString()
		w.Header().Set("x-zeta-request-id", requestID)

		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r.WithContext(context.WithValue(r.Context(), requestIDKey{}, requestID)))

		s.requests.WithLabelValues(plane, r.Method, fmt.Sprintf("%d", rec.status)).Inc()
		s.log.Info("http request",
			"plane", plane,
			"method", r.Method,
			"path", r.URL.Path,
			"status", rec.status,
			"duration_ms", time.Since(start).Milliseconds(),
			"request_id", requestID,
		)
	})
}

type requestIDKey struct{}

// requestIDFrom returns the trace id the observing middleware minted, so a
// durable record and the log line above name the same request.
func requestIDFrom(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

// statusRecorder records the status code and keeps the underlying writer's
// streaming capabilities reachable: an inference response is flushed chunk by
// chunk, and a wrapper that hides http.Flusher would silently buffer SSE.
type statusRecorder struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
}

func (r *statusRecorder) WriteHeader(code int) {
	if r.wroteHeader {
		return
	}
	r.status = code
	r.wroteHeader = true
	r.ResponseWriter.WriteHeader(code)
}

func (r *statusRecorder) Write(p []byte) (int, error) {
	if !r.wroteHeader {
		r.WriteHeader(http.StatusOK)
	}
	return r.ResponseWriter.Write(p)
}

// Flush sends buffered bytes to the client immediately.
func (r *statusRecorder) Flush() {
	if !r.wroteHeader {
		r.WriteHeader(http.StatusOK)
	}
	if flusher, ok := r.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

// Unwrap exposes the original writer to http.ResponseController.
func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func writeJSONError(w http.ResponseWriter, status int, kind, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{"type": kind, "message": message},
	})
}
