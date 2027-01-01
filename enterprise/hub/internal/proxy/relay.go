package proxy

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/meter"
	"github.com/Linxira-OS/linxira-zeta/enterprise/hub/internal/store"
)

// Response relay and settlement: the part of the pipeline that runs after the
// upstream has answered.

// settleInput is what the relay learned about one response.
type settleInput struct {
	statusCode int
	errorClass string
	observer   meter.Observer
	clientGone bool
	broken     bool
}

// settle writes the usage event, counters, ledger status, and key last use in
// one transaction.
//
// Settlement is synchronous and the ledger row is the durable record: if it
// fails, the row stays open for reconciliation and a metric fires. There is no
// in-process queue, so no unbilled work accumulates in memory and the hub does
// not have to stop serving.
func (h *Handler) settle(call *call, in settleInput) {
	usage := meter.Usage{CostSource: meter.CostSourceUnknown, UsageStatus: meter.UsageNotReported}
	if in.observer != nil {
		usage = in.observer.Result()
	}

	// Billable means "the upstream accepted this request and produced a
	// response", not "the client received all of it". Token counts stay zero
	// and usage_status stays not_reported when nothing was observed, so a
	// counted request never invents tokens.
	status := store.LedgerSettled
	errorClass := in.errorClass
	billable := in.statusCode >= 200 && in.statusCode < 300
	switch {
	case in.clientGone:
		status, errorClass = store.LedgerClientAbort, "client_abort"
	case in.broken:
		status, errorClass = store.LedgerUpstreamError, "upstream_stream"
	case !billable:
		status = store.LedgerUpstreamError
		if errorClass == "" {
			errorClass = "upstream_status_" + strconv.Itoa(in.statusCode)
		}
	}
	if status != store.LedgerSettled && usage.UsageStatus == meter.UsageReported {
		// The provider reported tokens, so the turn was billed even though the
		// client did not get a clean answer.
		billable = true
	}
	if billable {
		if usage.UsageStatus != meter.UsageReported {
			usage.UsageStatus = meter.UsageNotReported
			h.notReported.WithLabelValues(call.spec.protocol).Inc()
		}
	} else {
		usage.UsageStatus = meter.UsageNotApplicable
		usage = meter.Usage{UsageStatus: meter.UsageNotApplicable, CostSource: meter.CostSourceUnknown}
	}

	requests := 0
	if billable {
		requests = 1
	}
	finished := h.opts.Now().UTC()
	rec := store.SettleRecord{
		RequestID:  call.id,
		OccurredAt: call.started,
		FinishedAt: finished,
		OrgID:      call.auth.Org.ID,
		TeamID:     call.auth.Team.ID,
		KeyID:      call.auth.Key.PublicID,
		OwnerType:  call.auth.Key.OwnerType,
		Provider:   call.provider,
		Model:      call.model,
		Kind:       call.spec.kind,
		Protocol:   call.spec.protocol,
		Stream:     call.stream,
		StatusCode: in.statusCode,
		Status:     status,
		ErrorClass: errorClass,
		Billable:   billable,
		DurationMs: finished.Sub(call.started).Milliseconds(),
		Client:     call.client,
		Usage: store.UsageRecord{
			Requests:         requests,
			InputTokens:      usage.InputTokens,
			OutputTokens:     usage.OutputTokens,
			CacheReadTokens:  usage.CacheReadTokens,
			CacheWriteTokens: usage.CacheWriteTokens,
			CostMicrousd:     usage.CostMicroUSD(),
			CostSource:       string(usage.CostSource),
			UsageStatus:      string(usage.UsageStatus),
		},
	}
	if call.auth.Principal != nil {
		principalID := call.auth.Principal.ID
		rec.PrincipalID = &principalID
	}

	ctx, cancel := context.WithTimeout(context.WithoutCancel(call.ctx), h.opts.SettleTimeout)
	defer cancel()
	if err := h.repo.SettleRequest(ctx, rec); err != nil {
		h.settleFailures.Inc()
		h.log.Error("usage settlement failed; the request ledger row stays open",
			"request_id", call.id, "status", status, "error", err)
	}
}

// relayOutcome is what copying the upstream body observed.
type relayOutcome struct {
	clientGone bool
	broken     bool
}

func (o relayOutcome) label(stream bool) string {
	switch {
	case o.clientGone:
		return "client_abort"
	case o.broken:
		return "upstream_error"
	case stream:
		return "streamed"
	default:
		return "settled"
	}
}

// copyResponse relays the upstream body unchanged, flushing every chunk so the
// client sees the same latency it would see from the gateway. Metering is a
// tee: a metering failure never interrupts the response.
//
// A read error after the caller's request context is done is a client abort:
// the hub cancels the upstream call when the client disappears, so the broken
// read is a consequence, not an upstream failure.
func copyResponse(ctx context.Context, w http.ResponseWriter, body io.Reader, obs meter.Observer) relayOutcome {
	buf := make([]byte, 32<<10)
	flusher, _ := w.(http.Flusher)
	for {
		n, rerr := body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return relayOutcome{clientGone: true}
			}
			if obs != nil {
				_, _ = obs.Write(buf[:n])
			}
			if flusher != nil {
				flusher.Flush()
			}
		}
		if errors.Is(rerr, io.EOF) {
			return relayOutcome{}
		}
		if rerr != nil {
			if ctx.Err() != nil {
				return relayOutcome{clientGone: true}
			}
			return relayOutcome{broken: true}
		}
	}
}

func flush(w http.ResponseWriter) {
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
}

func drain(body io.Reader) {
	_, _ = io.Copy(io.Discard, io.LimitReader(body, 64<<10))
}
