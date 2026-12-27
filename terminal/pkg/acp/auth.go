// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// SelectAuthMethod negotiates an auth method from initialize.authMethods.
// It never hardcodes "agent"; an entry's DefaultAuthMethod/AuthMethods are only
// preferences matched against what the agent advertised. An empty advertised
// list means no authenticate call is made.
func SelectAuthMethod(entry AgentCatalogEntry, advertised []AuthMethod, requested string) (*AuthMethod, error) {
	if len(advertised) == 0 {
		return nil, nil
	}
	byID := make(map[string]AuthMethod, len(advertised))
	for _, method := range advertised {
		byID[method.Id] = method
	}
	if requested != "" {
		if method, ok := byID[requested]; ok {
			copied := method
			return &copied, nil
		}
		return nil, fmt.Errorf("auth method %q is not advertised by %s", requested, entry.ID)
	}
	if entry.DefaultAuthMethod != "" {
		if method, ok := byID[entry.DefaultAuthMethod]; ok {
			copied := method
			return &copied, nil
		}
	}
	for _, preferred := range entry.AuthMethods {
		if method, ok := byID[preferred]; ok {
			copied := method
			return &copied, nil
		}
	}
	first := advertised[0]
	return &first, nil
}

// IsAuthRequired reports whether an ACP request failed because the agent
// requires authentication (code -32000).
func IsAuthRequired(err error) bool {
	var rpcErr *RPCError
	return errors.As(err, &rpcErr) && rpcErr.Code == RpcCodeAuthRequired
}

// OpenSessionWithAuth negotiates from initialize.authMethods and opens a
// session. When no credential env was injected and no auth method was
// configured, the adapter's stored login is tried first; authenticate and
// retry happen only if the agent returns auth_required. Empty advertised
// methods skip authenticate entirely.
func OpenSessionWithAuth(
	authCtx, sessionCtx context.Context,
	client *Client,
	entry AgentCatalogEntry,
	initRes *InitializeResult,
	requested string,
	hasInjectedEnv bool,
	open func(context.Context) (*SessionSetup, error),
) (*SessionSetup, string, error) {
	advertised := []AuthMethod(nil)
	if initRes != nil {
		advertised = initRes.AuthMethods
	}
	requested = strings.TrimSpace(requested)
	method, err := SelectAuthMethod(entry, advertised, requested)
	if err != nil {
		return nil, "", fmt.Errorf("authenticate failed: %w", err)
	}
	authUsed := ""
	if method != nil && (requested != "" || hasInjectedEnv) {
		if err := client.Authenticate(authCtx, method.Id); err != nil {
			return nil, "", fmt.Errorf("authenticate failed: %w", err)
		}
		authUsed = method.Id
	}
	setup, err := open(sessionCtx)
	if err != nil && authUsed == "" && method != nil && IsAuthRequired(err) {
		if authErr := client.Authenticate(authCtx, method.Id); authErr != nil {
			return nil, "", fmt.Errorf("authenticate failed: %w", authErr)
		}
		authUsed = method.Id
		setup, err = open(sessionCtx)
	}
	if err != nil {
		return nil, authUsed, fmt.Errorf("session/new failed: %w", err)
	}
	return setup, authUsed, nil
}
