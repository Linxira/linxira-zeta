// SPDX-License-Identifier: Apache-2.0

//go:build zeta_automation

// Package main enables MyGo's native-UI automation plugin in local
// development builds only. Build with `-tags zeta_automation` and drive the
// window with `mygo-automation`; release builds omit this tag, so the
// socket listener and its debugger surface are never linked into a shipped
// host. See https://mygo.run/zh/docs/plugins/automation.
package main

import _ "github.com/egoist/mygo/plugins/automation"
