// Package migrations embeds the hub SQL migrations so the binary can migrate
// without a migrations directory on disk.
package migrations

import (
	"embed"
	"fmt"
	"io/fs"
	"path"
	"sort"
	"strconv"
	"strings"
)

//go:embed *.sql
var embedded embed.FS

// FS is the embedded migration tree, rooted at the migration directory.
var FS fs.FS = embedded

// Entry is one migration file.
type Entry struct {
	Version   uint
	Name      string
	Direction string // "up" or "down"
	Path      string
}

// Entries returns every embedded migration file, ordered by version and then
// direction (down before up for the same version, which is irrelevant because
// versions must be unique).
func Entries() ([]Entry, error) {
	names, err := fs.Glob(FS, "*.sql")
	if err != nil {
		return nil, err
	}
	entries := make([]Entry, 0, len(names))
	for _, name := range names {
		base := strings.TrimSuffix(name, ".sql")
		var direction string
		switch {
		case strings.HasSuffix(base, ".up"):
			direction = "up"
			base = strings.TrimSuffix(base, ".up")
		case strings.HasSuffix(base, ".down"):
			direction = "down"
			base = strings.TrimSuffix(base, ".down")
		default:
			return nil, fmt.Errorf("migration %q: expected .up.sql or .down.sql", name)
		}
		versionPart, migrationName, found := strings.Cut(base, "_")
		if !found || migrationName == "" {
			return nil, fmt.Errorf("migration %q: expected <version>_<name>.<direction>.sql", name)
		}
		version, err := strconv.ParseUint(versionPart, 10, 32)
		if err != nil {
			return nil, fmt.Errorf("migration %q: bad version: %w", name, err)
		}
		entries = append(entries, Entry{
			Version:   uint(version),
			Name:      migrationName,
			Direction: direction,
			Path:      path.Clean(name),
		})
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Version != entries[j].Version {
			return entries[i].Version < entries[j].Version
		}
		return entries[i].Direction < entries[j].Direction
	})
	return entries, nil
}

// LatestVersion returns the highest embedded migration version.
func LatestVersion() uint {
	entries, err := Entries()
	if err != nil {
		return 0
	}
	var latest uint
	for _, e := range entries {
		if e.Version > latest {
			latest = e.Version
		}
	}
	return latest
}
