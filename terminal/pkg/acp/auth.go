// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package acp

import (
	"context"
	"fmt"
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

// AuthenticateAdvertised performs initialize-based auth negotiation and
// authenticates only when an advertised method was selected. With an empty
// advertised list it is a no-op.
func AuthenticateAdvertised(
	ctx context.Context,
	client *Client,
	entry AgentCatalogEntry,
	initRes *InitializeResult,
	requested string,
) (string, error) {
	advertised := []AuthMethod(nil)
	if initRes != nil {
		advertised = initRes.AuthMethods
	}
	method, err := SelectAuthMethod(entry, advertised, requested)
	if err != nil {
		return "", err
	}
	if method == nil {
		return "", nil
	}
	if err := client.Authenticate(ctx, method.Id); err != nil {
		return "", err
	}
	return method.Id, nil
}
