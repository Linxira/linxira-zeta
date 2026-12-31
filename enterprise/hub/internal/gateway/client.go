// Package gateway is the typed boundary to the TypeScript auth-gateway.
//
// Foundations only implement health and catalog probes, which doctor uses.
// Provider proxying stays in the TypeScript gateway; Forwarder is the contract
// Stage 1c will implement in this package. No provider credential is ever read
// or stored by the hub.
package gateway

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Client talks to the private auth-gateway control surface.
type Client struct {
	base  *url.URL
	token string
	http  *http.Client
}

// New builds a gateway client. The base URL must be absolute http(s).
func New(baseURL, token string, timeout time.Duration) (*Client, error) {
	u, err := url.Parse(strings.TrimRight(baseURL, "/"))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return nil, fmt.Errorf("gateway URL must be an absolute http(s) URL")
	}
	return &Client{
		base:  u,
		token: token,
		http:  &http.Client{Timeout: timeout},
	}, nil
}

func (c *Client) authorize(req *http.Request) {
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
}

// Health probes the gateway health endpoint.
func (c *Client) Health(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base.JoinPath("healthz").String(), nil)
	if err != nil {
		return err
	}
	c.authorize(req)
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("gateway health: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4<<10))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("gateway health: status %d", resp.StatusCode)
	}
	return nil
}

// Catalog returns the provider-qualified model ids the gateway advertises.
func (c *Client) Catalog(ctx context.Context) ([]string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base.JoinPath("v1", "models").String(), nil)
	if err != nil {
		return nil, err
	}
	c.authorize(req)
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("gateway catalog: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4<<10))
		return nil, fmt.Errorf("gateway catalog: status %d", resp.StatusCode)
	}
	var body struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("gateway catalog: decode: %w", err)
	}
	ids := make([]string, 0, len(body.Data))
	for _, model := range body.Data {
		if model.ID != "" {
			ids = append(ids, model.ID)
		}
	}
	return ids, nil
}

// Route is the normalized route metadata for one inference request.
type Route struct {
	Kind     string
	Protocol string
}

// Forwarder is the Stage 1c proxy boundary. Foundations ship no
// implementation on purpose: provider protocol handling, OAuth refresh, and
// account pools remain owned by the TypeScript auth-gateway.
type Forwarder interface {
	Forward(ctx context.Context, route Route, req *http.Request) (*http.Response, error)
}
