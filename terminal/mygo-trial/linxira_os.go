// SPDX-License-Identifier: Apache-2.0

package main

import (
	"os"
	"runtime"
	"strings"
)

const osReleasePath = "/etc/os-release"

// parseOSRelease parses the shell-style KEY=VALUE lines of an os-release
// document. The first assignment for each key wins, matching systemd's
// os-release semantics.
func parseOSRelease(data []byte) map[string]string {
	fields := make(map[string]string)
	for _, rawLine := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		if key == "" {
			continue
		}
		if _, exists := fields[key]; exists {
			continue
		}
		fields[key] = unquoteOSReleaseValue(strings.TrimSpace(value))
	}
	return fields
}

func unquoteOSReleaseValue(raw string) string {
	if len(raw) < 2 {
		return raw
	}
	quote := raw[0]
	if (quote != '"' && quote != '\'') || raw[len(raw)-1] != quote {
		return raw
	}
	inner := raw[1 : len(raw)-1]
	if quote == '\'' {
		return inner
	}
	var b strings.Builder
	b.Grow(len(inner))
	escaped := false
	for i := range len(inner) {
		c := inner[i]
		if escaped {
			b.WriteByte(c)
			escaped = false
			continue
		}
		if c == '\\' && i+1 < len(inner) {
			escaped = true
			continue
		}
		b.WriteByte(c)
	}
	if escaped {
		b.WriteByte('\\')
	}
	return b.String()
}

// isLinxiraOSRelease reports whether parsed os-release fields identify Linxira
// OS. NAME="Linxira OS" is primary; PRETTY_NAME equal to "Linxira OS" or
// starting with "Linxira OS " (for example the live ISO "Linxira OS Direct
// Arch") is also accepted. ID=arch or ID_LIKE=arch alone never matches.
func isLinxiraOSRelease(fields map[string]string) bool {
	if len(fields) == 0 {
		return false
	}
	if strings.TrimSpace(fields["NAME"]) == "Linxira OS" {
		return true
	}
	pretty := strings.TrimSpace(fields["PRETTY_NAME"])
	return pretty == "Linxira OS" || strings.HasPrefix(pretty, "Linxira OS ")
}

// detectLinxiraOS is the injectable detection helper. It matches only on
// Linux; goos, path and readFile are parameters so tests can use temporary
// files or fake readers without touching /etc/os-release.
func detectLinxiraOS(goos string, path string, readFile func(string) ([]byte, error)) bool {
	if goos != "linux" {
		return false
	}
	if path == "" {
		path = osReleasePath
	}
	if readFile == nil {
		readFile = os.ReadFile
	}
	data, err := readFile(path)
	if err != nil {
		return false
	}
	return isLinxiraOSRelease(parseOSRelease(data))
}

func isLinxiraOS() bool {
	return detectLinxiraOS(runtime.GOOS, osReleasePath, os.ReadFile)
}
