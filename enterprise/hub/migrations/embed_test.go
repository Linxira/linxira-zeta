package migrations

import (
	"io/fs"
	"testing"
)

func TestEntries(t *testing.T) {
	entries, err := Entries()
	if err != nil {
		t.Fatalf("Entries: %v", err)
	}
	if len(entries) != 4 {
		t.Fatalf("entries = %+v, want up+down for versions 1 and 2", entries)
	}
	seen := map[string]bool{}
	versions := map[uint]string{}
	for _, entry := range entries {
		versions[entry.Version] = entry.Name
		seen[entry.Direction] = true
		raw, err := fs.ReadFile(FS, entry.Path)
		if err != nil {
			t.Fatalf("read %s: %v", entry.Path, err)
		}
		if len(raw) == 0 {
			t.Fatalf("%s is empty", entry.Path)
		}
	}
	if !seen["up"] || !seen["down"] {
		t.Fatalf("missing direction: %+v", seen)
	}
	if versions[1] != "core" || versions[2] != "reporting" {
		t.Fatalf("versions = %+v", versions)
	}
	if latest := LatestVersion(); latest != 2 {
		t.Fatalf("LatestVersion = %d, want 2", latest)
	}
}
