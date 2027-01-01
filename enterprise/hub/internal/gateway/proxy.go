package gateway

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Proxy forwards one inference request to the private auth-gateway and hands
// the response back untouched, so the caller can relay it byte for byte while
// it is still arriving. Provider credentials, OAuth refresh, account pools,
// protocol translation, and retries stay owned by the TypeScript gateway; the
// hub only adds authentication, entitlement, quota, and metering in front of
// it.
type Proxy struct {
	base  *url.URL
	token string
	http  *http.Client
}

// ProxyOptions configures the forwarding transport. There is deliberately no
// overall request timeout: a streamed turn may legitimately run for minutes
// and the token stream is flushed as it arrives.
type ProxyOptions struct {
	// ResponseHeaderTimeout bounds the wait for the upstream status line.
	ResponseHeaderTimeout time.Duration
	IdleConnTimeout       time.Duration
	MaxIdleConnsPerHost   int
}

// ErrTransport reports that the gateway could not be reached or the exchange
// broke before a complete response arrived.
var ErrTransport = errors.New("gateway transport")

// NewProxy builds the inference forwarder against an absolute http(s) base URL.
func NewProxy(baseURL, token string, opts ProxyOptions) (*Proxy, error) {
	u, err := url.Parse(strings.TrimRight(baseURL, "/"))
	if err != nil || u.Scheme == "" || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, fmt.Errorf("gateway URL must be an absolute http(s) URL")
	}
	transport := &http.Transport{
		// The hub must see the response bytes it meters. Transparent gzip
		// would make an SSE body opaque, so compression is negotiated by the
		// caller's headers only, never added behind its back.
		DisableCompression:    true,
		ResponseHeaderTimeout: opts.ResponseHeaderTimeout,
		IdleConnTimeout:       opts.IdleConnTimeout,
		MaxIdleConnsPerHost:   opts.MaxIdleConnsPerHost,
		ForceAttemptHTTP2:     true,
		DialContext:           (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
	}
	return &Proxy{
		base:  u,
		token: token,
		http: &http.Client{
			Transport: transport,
			// A redirect is the gateway's answer; relay it rather than
			// chasing it against a private address we do not control.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}, nil
}

// Do sends one request. header must already be the filtered set: this method
// adds only the gateway authorization and the upstream host.
func (p *Proxy) Do(ctx context.Context, method, path, rawQuery string, header http.Header, body []byte) (*http.Response, error) {
	target := *p.base
	target.Path = strings.TrimRight(p.base.Path, "/") + path
	target.RawQuery = rawQuery
	target.Fragment = ""

	var reader *bytes.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	var req *http.Request
	var err error
	if reader != nil {
		req, err = http.NewRequestWithContext(ctx, method, target.String(), reader)
	} else {
		req, err = http.NewRequestWithContext(ctx, method, target.String(), nil)
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %s", ErrTransport, err)
	}
	for name, values := range header {
		for _, value := range values {
			req.Header.Add(name, value)
		}
	}
	if p.token != "" {
		req.Header.Set("Authorization", "Bearer "+p.token)
	} else {
		req.Header.Del("Authorization")
	}

	resp, err := p.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %s", ErrTransport, err)
	}
	return resp, nil
}
