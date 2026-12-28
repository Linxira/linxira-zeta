// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

package bootstrap

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestParseOSReleaseAndIsLinxiraOSRelease(t *testing.T) {
	fields := ParseOSRelease([]byte(`# comment
NAME="Linxira OS"
PRETTY_NAME="Linxira OS Direct Arch"
ID=linxira
ID_LIKE=arch
NAME="ignored duplicate"
`))
	if fields["NAME"] != "Linxira OS" || fields["PRETTY_NAME"] != "Linxira OS Direct Arch" || fields["ID"] != "linxira" || fields["ID_LIKE"] != "arch" {
		t.Fatalf("parsed fields = %v", fields)
	}
	if !IsLinxiraOSRelease(fields) {
		t.Fatal("Linxira OS fields did not match")
	}

	cases := []struct {
		name   string
		fields map[string]string
		want   bool
	}{
		{"name quoted", map[string]string{"NAME": "Linxira OS"}, true},
		{"pretty exact", map[string]string{"PRETTY_NAME": "Linxira OS"}, true},
		{"pretty live iso", map[string]string{"PRETTY_NAME": "Linxira OS Direct Arch"}, true},
		{"arch only id", map[string]string{"NAME": "Arch Linux", "PRETTY_NAME": "Arch Linux", "ID": "arch", "ID_LIKE": "arch"}, false},
		{"arch id with no name", map[string]string{"ID": "arch", "ID_LIKE": "arch"}, false},
		{"no trailing space match", map[string]string{"PRETTY_NAME": "Linxira OSX"}, false},
		{"name variant not primary", map[string]string{"NAME": "Linxira OS Direct Arch"}, false},
		{"empty", nil, false},
	}
	for _, tc := range cases {
		if got := IsLinxiraOSRelease(tc.fields); got != tc.want {
			t.Errorf("%s: IsLinxiraOSRelease(%v) = %v, want %v", tc.name, tc.fields, got, tc.want)
		}
	}

	single := ParseOSRelease([]byte("NAME='Linxira OS'\n"))
	if single["NAME"] != "Linxira OS" {
		t.Fatalf("single-quoted NAME = %q", single["NAME"])
	}
	escaped := ParseOSRelease([]byte("PRETTY_NAME=\"Linxira OS \\\"Direct\\\"\"\n"))
	if escaped["PRETTY_NAME"] != `Linxira OS "Direct"` {
		t.Fatalf("escaped PRETTY_NAME = %q", escaped["PRETTY_NAME"])
	}
}

func TestDetectLinxiraOSInjection(t *testing.T) {
	dir := t.TempDir()
	osRelease := filepath.Join(dir, "os-release")
	if err := os.WriteFile(osRelease, []byte("NAME=\"Linxira OS\"\nPRETTY_NAME=\"Linxira OS Direct Arch\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !DetectLinxiraOS("linux", osRelease, os.ReadFile) {
		t.Fatal("Linux with Linxira OS os-release did not match")
	}
	if DetectLinxiraOS("windows", osRelease, os.ReadFile) {
		t.Fatal("Windows must never match Linxira OS")
	}
	if DetectLinxiraOS("darwin", osRelease, os.ReadFile) {
		t.Fatal("macOS must never match Linxira OS")
	}
	var gotPath string
	reader := func(path string) ([]byte, error) {
		gotPath = path
		return []byte("PRETTY_NAME=\"Linxira OS Direct Arch\"\n"), nil
	}
	if !DetectLinxiraOS("linux", osRelease, reader) || gotPath != osRelease {
		t.Fatalf("injected reader path = %q", gotPath)
	}
	if DetectLinxiraOS("linux", osRelease, func(string) ([]byte, error) { return nil, errors.New("missing") }) {
		t.Fatal("read error must not match")
	}
	if DetectLinxiraOS("linux", osRelease, func(string) ([]byte, error) {
		return []byte("NAME=\"Arch Linux\"\nID=arch\nID_LIKE=arch\n"), nil
	}) {
		t.Fatal("Arch Linux must not match Linxira OS")
	}
}
