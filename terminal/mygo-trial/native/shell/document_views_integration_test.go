// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func TestDocumentViewsAreReachableFromDispatch(t *testing.T) {
	// Keep the Knowledge Base view's env-only client from probing a real
	// server or reading developer credentials; an invalid URL is deterministic
	// and never opens a socket.
	t.Setenv(lkbEnvURL, "not-a-url")
	t.Setenv(lkbEnvToken, "")
	t.Setenv(lkbEnvAPIToken, "")
	tests := []struct {
		name string
		view string
		want string
	}{
		{"notes", NotesViewID, "Notes"},
		{"notebook", NotebookViewID, "Notebook"},
		{"kanban", KanbanView, "Kanban"},
		{"board", BoardView, "Board"},
		{"calendar", CalendarView, "Calendar"},
		{"canvas", CanvasView, "Canvas"},
		{"database", DatabaseViewName, "Database"},
		{"knowledgebase", KnowledgeBaseView, "Knowledge Base"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			app := NewApp(nil)
			defer app.Close()
			app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
			app.Snapshot.Set(testSnapshot(tc.view, nil))
			app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
			app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
			tt := ui.NewTester(app.View, 1000, 700)
			defer tt.Close()
			tt.Frame()
			if !tt.HasText(tc.want) {
				t.Fatalf("view %q did not render %q: %v", tc.view, tc.want, tt.Texts())
			}
			if tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.ChromeUnavailableHint)) {
				t.Fatalf("view %q fell through to the generic placeholder: %v", tc.view, tt.Texts())
			}
		})
	}
}

func TestDocumentBlockMetadataAndTitles(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	snap := testSnapshot("notes", nil)
	cases := []struct {
		view string
		want string
	}{
		{NotesViewID, NotesViewID},
		{NotebookViewID, NotebookViewID},
		{KanbanView, KanbanView},
		{BoardView, BoardView},
		{CalendarView, CalendarView},
		{CanvasView, CanvasView},
		{DatabaseViewName, DatabaseViewName},
		{KnowledgeBaseView, KnowledgeBaseView},
	}
	for _, tc := range cases {
		meta := app.blockMetaForView(snap, "", tc.view)
		if got, _ := meta["view"].(string); got != tc.want {
			t.Errorf("blockMetaForView(%q) view = %q, want %q", tc.view, got, tc.want)
		}
		if got := defaultNewBlockViewFor(tc.view); got != tc.want {
			t.Errorf("defaultNewBlockViewFor(%q) = %q, want %q", tc.view, got, tc.want)
		}
	}
	if got := app.blockTitleText(testSnapshot(NotesViewID, nil), "block-1"); got != "Notes" {
		t.Fatalf("Notes title = %q", got)
	}
	if got := blockTitleText(testSnapshot(NotebookViewID, nil), "block-1"); got != "Notebook" {
		t.Fatalf("Notebook title = %q", got)
	}
	if got := blockTitleText(testSnapshot(KnowledgeBaseView, nil), "block-1"); got != "Knowledge Base" {
		t.Fatalf("Knowledge Base title = %q", got)
	}
}
