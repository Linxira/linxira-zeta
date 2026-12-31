// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"os"
	"path/filepath"
	"testing"
)

func TestParseAnswerURL(t *testing.T) {
	valid := map[string]string{
		"answer://release-notes.md": "release-notes.md",
		"ANSWER://audit.html":       "audit.html",
		" answer://report.md:12 ":   "report.md",
	}
	for raw, want := range valid {
		got, ok := parseAnswerURL(raw)
		if !ok || got != want {
			t.Fatalf("parseAnswerURL(%q) = %q, %v; want %q", raw, got, ok, want)
		}
	}
	invalid := []string{
		"answer://Upper.md",
		"answer://notes.txt",
		"answer://a/b.md",
		"answer://../secret.md",
		"answer://notes.md?raw=1",
		"answer://notes.md#frag",
		"answer:///notes.md",
		"local://notes.md",
		"",
	}
	for _, raw := range invalid {
		if got, ok := parseAnswerURL(raw); ok {
			t.Fatalf("parseAnswerURL(%q) = %q, want rejection", raw, got)
		}
	}
}

func TestOpenAnswerPreviewCreatesPreviewBlock(t *testing.T) {
	app, fake := ideTestApp(t, nil)
	workdir := t.TempDir()
	answerDir := filepath.Join(workdir, answerDirName, answerSubdir)
	if err := os.MkdirAll(answerDir, 0o755); err != nil {
		t.Fatal(err)
	}
	answerPath := filepath.Join(answerDir, "notes.md")
	if err := os.WriteFile(answerPath, []byte("# Notes\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})

	if !app.openAnswerPreview("answer://notes.md") {
		t.Fatal("answer link was not routed")
	}
	waitForShellTest(t, "answer preview createblock", func() bool {
		return len(fake.callsOf("createblock")) == 1
	})
	payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
	meta := payload.BlockDef.Meta
	realAnswer, err := filepath.EvalSymlinks(answerPath)
	if err != nil {
		t.Fatal(err)
	}
	if meta["view"] != "preview" || meta["file"] != realAnswer {
		t.Fatalf("answer preview meta = %v, want preview of %q", meta, realAnswer)
	}
}

func TestOpenAnswerPreviewRejectsMissingAndEscapingFiles(t *testing.T) {
	app, fake := ideTestApp(t, nil)
	workdir := t.TempDir()
	answerDir := filepath.Join(workdir, answerDirName, answerSubdir)
	if err := os.MkdirAll(answerDir, 0o755); err != nil {
		t.Fatal(err)
	}
	app.Snapshot.Set(testSnapshot("term", map[string]any{
		"title": "Agent", "view": "term", "controller": "shell", "cmd:cwd": workdir,
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	for _, raw := range []string{
		"answer://absent.md",
		"answer://../notes.md",
		"answer://Upper.md",
		"answer://notes.txt",
	} {
		if app.openAnswerPreview(raw) {
			t.Fatalf("openAnswerPreview(%q) was routed", raw)
		}
	}
	if calls := fake.callsOf("createblock"); len(calls) != 0 {
		t.Fatalf("rejected answer links created blocks: %v", calls)
	}
}
