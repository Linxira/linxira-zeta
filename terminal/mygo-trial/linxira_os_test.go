// SPDX-License-Identifier: Apache-2.0

package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestLinxiraOSDetectionInjection(t *testing.T) {
	dir := t.TempDir()
	osRelease := filepath.Join(dir, "os-release")
	if err := os.WriteFile(osRelease, []byte("NAME=\"Linxira OS\"\nPRETTY_NAME=\"Linxira OS Direct Arch\"\nID=linxira\nID_LIKE=arch\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !detectLinxiraOS("linux", osRelease, os.ReadFile) {
		t.Fatal("Linux with Linxira OS os-release did not match")
	}
	if detectLinxiraOS("windows", osRelease, os.ReadFile) || detectLinxiraOS("darwin", osRelease, os.ReadFile) {
		t.Fatal("non-Linux must never match Linxira OS")
	}
	if detectLinxiraOS("linux", osRelease, func(string) ([]byte, error) { return nil, errors.New("missing") }) {
		t.Fatal("read error must not match")
	}
	archOnly := []byte("NAME=\"Arch Linux\"\nPRETTY_NAME=\"Arch Linux\"\nID=arch\nID_LIKE=arch\n")
	if detectLinxiraOS("linux", osRelease, func(string) ([]byte, error) { return archOnly, nil }) {
		t.Fatal("Arch Linux must not match Linxira OS")
	}
	liveISO := []byte("PRETTY_NAME=\"Linxira OS Direct Arch\"\n")
	if !detectLinxiraOS("linux", osRelease, func(string) ([]byte, error) { return liveISO, nil }) {
		t.Fatal("live ISO PRETTY_NAME did not match Linxira OS")
	}
	exactPretty := []byte("PRETTY_NAME=\"Linxira OS\"\n")
	if !detectLinxiraOS("linux", osRelease, func(string) ([]byte, error) { return exactPretty, nil }) {
		t.Fatal("exact PRETTY_NAME did not match Linxira OS")
	}
	osx := []byte("PRETTY_NAME=\"Linxira OSX\"\n")
	if detectLinxiraOS("linux", osRelease, func(string) ([]byte, error) { return osx, nil }) {
		t.Fatal("Linxira OSX must not match Linxira OS")
	}
	var gotPath string
	if !detectLinxiraOS("linux", osRelease, func(path string) ([]byte, error) {
		gotPath = path
		return []byte("NAME=\"Linxira OS\"\n"), nil
	}) || gotPath != osRelease {
		t.Fatalf("injected reader path = %q", gotPath)
	}
}
