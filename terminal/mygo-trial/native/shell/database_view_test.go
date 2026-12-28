// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestValidateDatabaseQueryAllowsOnlyReadOnlyStatements(t *testing.T) {
	allowed := []string{
		"SELECT * FROM users",
		"select 1;",
		"/* leading comment */ SELECT 1",
		"-- leading comment\nSELECT 1",
		"SELECT 'a;b' AS value",
		"SELECT 1; -- trailing comment",
		"SELECT 1;;",
		"PRAGMA table_info(users)",
		"PRAGMA main.table_info(users);",
		"PRAGMA user_version",
		"PRAGMA journal_mode",
		"PRAGMA foreign_key_list(orders)",
		"PRAGMA integrity_check",
		"EXPLAIN SELECT * FROM users",
		"EXPLAIN QUERY PLAN SELECT * FROM users",
		"WITH x AS (SELECT 1) SELECT * FROM x",
		"WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x + 1 FROM n WHERE x < 3) SELECT x FROM n",
		"EXPLAIN WITH x AS (SELECT 1) SELECT * FROM x",
	}
	for _, query := range allowed {
		if err := ValidateDatabaseQuery(query); err != nil {
			t.Errorf("ValidateDatabaseQuery(%q) = %v, want allowed", query, err)
		}
	}

	rejected := []string{
		"",
		"   ",
		"INSERT INTO users VALUES (1)",
		"UPDATE users SET name = 'x'",
		"DELETE FROM users",
		"CREATE TABLE t (a)",
		"DROP TABLE users",
		"ALTER TABLE users ADD COLUMN b",
		"ATTACH DATABASE 'other.db' AS other",
		"SELECT 1; SELECT 2",
		"SELECT 1; DROP TABLE users",
		"PRAGMA journal_mode=WAL",
		"PRAGMA user_version = 3",
		"PRAGMA journal_mode(WAL)",
		"PRAGMA table_info(users); SELECT 1",
		"PRAGMA writable_schema=ON",
		"PRAGMA optimize",
		"PRAGMA temp_store_directory='/tmp'",
		"PRAGMA nonexistent_readonly",
		"EXPLAIN INSERT INTO users VALUES (1)",
		"EXPLAIN QUERY PLAN DELETE FROM users",
		"SELECT readfile('/etc/passwd')",
		"SELECT writefile('/tmp/x', 'y')",
		"SELECT load_extension('evil')",
		"SELECT \"readfile\"('/etc/passwd')",
		"SELECT [writefile]('/tmp/x', 'y')",
		"SELECT `load_extension`('evil')",
		"SELECT 1\n.shell calc",
		".tables",
		"WITH x AS (SELECT 1) DELETE FROM users",
		"WITH x AS (SELECT 1) INSERT INTO users VALUES (1)",
		"SELECT 1\x00",
	}
	for _, query := range rejected {
		err := ValidateDatabaseQuery(query)
		if err == nil {
			t.Errorf("ValidateDatabaseQuery(%q) allowed a writable/unsupported statement", query)
			continue
		}
		if !errors.Is(err, ErrDatabaseQueryRejected) {
			t.Errorf("ValidateDatabaseQuery(%q) error = %v, want ErrDatabaseQueryRejected", query, err)
		}
	}
}

func TestResolveDatabasePathRejectsNonRegularFiles(t *testing.T) {
	dir := t.TempDir()
	if _, err := ResolveDatabasePath(dir, ""); !errors.Is(err, ErrDatabasePath) {
		t.Fatalf("empty error = %v, want ErrDatabasePath", err)
	}
	if _, err := ResolveDatabasePath(dir, "."); !errors.Is(err, ErrDatabasePath) {
		t.Fatalf("directory error = %v, want ErrDatabasePath", err)
	}
	if _, err := ResolveDatabasePath(dir, "missing.db"); !errors.Is(err, ErrDatabasePath) {
		t.Fatalf("missing error = %v, want ErrDatabasePath", err)
	}
	if _, err := ResolveDatabasePath(dir, "https://example.com/app.db"); !errors.Is(err, ErrDatabasePath) {
		t.Fatalf("URL error = %v, want ErrDatabasePath", err)
	}
	if runtime.GOOS == "windows" {
		if _, err := ResolveDatabasePath(dir, `\\server\share\app.db`); !errors.Is(err, ErrDatabasePath) {
			t.Fatalf("UNC error = %v, want ErrDatabasePath", err)
		}
	}
	file := filepath.Join(dir, "app.db")
	if err := os.WriteFile(file, []byte("sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolved, err := ResolveDatabasePath(dir, "app.db")
	if err != nil {
		t.Fatalf("relative regular file: %v", err)
	}
	absolute, _ := filepath.Abs(file)
	if resolved != absolute {
		t.Fatalf("resolved = %q, want %q", resolved, absolute)
	}
}

// newDatabaseFixture creates a probe database through the embedded driver and
// returns its absolute path. Each statement runs separately so multi-statement
// shells are not required.
func newDatabaseFixture(t *testing.T, statements ...string) string {
	t.Helper()
	return newDatabaseFixtureAt(t, filepath.Join(t.TempDir(), "app.db"), statements...)
}

func newDatabaseFixtureAt(t *testing.T, path string, statements ...string) string {
	t.Helper()
	db, err := sql.Open(databaseDriverName, path)
	if err != nil {
		t.Fatalf("open fixture: %v", err)
	}
	tx, err := db.Begin()
	if err != nil {
		_ = db.Close()
		t.Fatalf("begin fixture: %v", err)
	}
	for _, statement := range statements {
		if _, err := tx.Exec(statement); err != nil {
			_ = tx.Rollback()
			_ = db.Close()
			t.Fatalf("create fixture %q: %v", statement, err)
		}
	}
	if err := tx.Commit(); err != nil {
		_ = db.Close()
		t.Fatalf("commit fixture: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("close fixture: %v", err)
	}
	return path
}

func databaseFileDigest(t *testing.T, path string) [32]byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read database bytes: %v", err)
	}
	return sha256.Sum256(data)
}

func directoryEntries(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read database directory: %v", err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	return names
}

func TestLoadDatabaseReadsSchemaQueryAndUTF8(t *testing.T) {
	dir := t.TempDir()
	file := newDatabaseFixtureAt(t, filepath.Join(dir, "app.db"),
		`CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, note TEXT)`,
		`INSERT INTO users(name, note) VALUES ('Ada', 'pioneer'), ('Grace, Hopper', 'quoted'), ('张三', '中文内容 🚀')`,
		`INSERT INTO users(name, note) VALUES ('李四', '多行`+"\n"+`第二行')`,
		`CREATE VIEW active_users AS SELECT id, name FROM users WHERE id <= 2`,
	)
	before := databaseFileDigest(t, file)
	beforeEntries := directoryEntries(t, dir)

	result := loadDatabase(context.Background(), dir, "app.db", "SELECT id, name, note FROM users ORDER BY id;")
	if result.Err != nil || !result.Opened {
		t.Fatalf("load result = %+v", result)
	}
	if result.Path != file {
		t.Fatalf("path = %q, want %q", result.Path, file)
	}
	wantTables := []databaseTable{{Name: "users", Kind: "table"}, {Name: "active_users", Kind: "view"}}
	if !reflect.DeepEqual(result.Tables, wantTables) {
		t.Fatalf("tables = %#v, want %#v", result.Tables, wantTables)
	}
	if result.SchemaTruncated {
		t.Fatal("small schema marked truncated")
	}
	query := result.Query
	if query == nil || query.Err != nil || query.TimedOut || query.Truncated {
		t.Fatalf("query = %+v", query)
	}
	if !reflect.DeepEqual(query.Columns, []string{"id", "name", "note"}) {
		t.Fatalf("columns = %#v", query.Columns)
	}
	wantRows := [][]string{
		{"1", "Ada", "pioneer"},
		{"2", "Grace, Hopper", "quoted"},
		{"3", "张三", "中文内容 🚀"},
		{"4", "李四", "多行\n第二行"},
	}
	if !reflect.DeepEqual(query.Rows, wantRows) {
		t.Fatalf("rows = %#v, want %#v", query.Rows, wantRows)
	}
	if query.Bytes <= 0 || query.Duration <= 0 {
		t.Fatalf("query metadata bytes=%d duration=%v", query.Bytes, query.Duration)
	}
	if after := databaseFileDigest(t, file); after != before {
		t.Fatal("read-only query changed database bytes")
	}
	if afterEntries := directoryEntries(t, dir); !reflect.DeepEqual(afterEntries, beforeEntries) {
		t.Fatalf("read-only query created side files: %v -> %v", beforeEntries, afterEntries)
	}

	// Table-click preview uses a quoted identifier and stays bounded.
	preview := runDatabaseQuery(context.Background(), file, databaseTableQuery("users"))
	if preview.Err != nil || len(preview.Rows) != 4 {
		t.Fatalf("table preview = %+v", preview)
	}

	// A table name with a double quote must be quoted again for preview SQL.
	oddDir := t.TempDir()
	odd := newDatabaseFixtureAt(t, filepath.Join(oddDir, "odd.db"),
		`CREATE TABLE "odd""name"(x TEXT)`,
		`INSERT INTO "odd""name"(x) VALUES ('ok')`,
	)
	oddPreview := runDatabaseQuery(context.Background(), odd, databaseTableQuery(`odd"name`))
	if oddPreview.Err != nil || len(oddPreview.Rows) != 1 || oddPreview.Rows[0][0] != "ok" {
		t.Fatalf("quoted table preview = %+v", oddPreview)
	}
}

func TestLoadDatabasePRAGMAAndExplain(t *testing.T) {
	file := newDatabaseFixture(t,
		`CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)`,
		`INSERT INTO users(name) VALUES ('Ada')`,
	)

	for _, tc := range []struct {
		name        string
		query       string
		wantColumns int
		wantRows    int
	}{
		{"table_info", "PRAGMA table_info(users);", 6, 2},
		{"integrity_check", "PRAGMA integrity_check;", 1, 1},
		{"query_only", "PRAGMA query_only;", 1, 1},
		{"explain", "EXPLAIN SELECT * FROM users;", 8, 0},
		{"explain_plan", "EXPLAIN QUERY PLAN SELECT * FROM users WHERE id = 1;", 4, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result := runDatabaseQuery(context.Background(), file, tc.query)
			if result.Err != nil || result.TimedOut {
				t.Fatalf("query = %+v", result)
			}
			if len(result.Columns) < tc.wantColumns {
				t.Fatalf("columns = %#v, want at least %d", result.Columns, tc.wantColumns)
			}
			if tc.wantRows > 0 && len(result.Rows) != tc.wantRows {
				t.Fatalf("rows = %#v, want %d", result.Rows, tc.wantRows)
			}
			if tc.wantRows == 0 && len(result.Rows) == 0 {
				t.Fatal("EXPLAIN returned no rows")
			}
		})
	}

	queryOnly := runDatabaseQuery(context.Background(), file, "PRAGMA query_only;")
	if queryOnly.Err != nil || len(queryOnly.Rows) != 1 || queryOnly.Rows[0][0] != "1" {
		t.Fatalf("PRAGMA query_only = %+v", queryOnly)
	}
	integrity := runDatabaseQuery(context.Background(), file, "PRAGMA integrity_check;")
	if integrity.Err != nil || len(integrity.Rows) != 1 || integrity.Rows[0][0] != "ok" {
		t.Fatalf("PRAGMA integrity_check = %+v", integrity)
	}
	info := runDatabaseQuery(context.Background(), file, "PRAGMA table_info(users);")
	if info.Err != nil {
		t.Fatalf("PRAGMA table_info = %+v", info)
	}
	foundName := false
	for _, row := range info.Rows {
		if len(row) > 1 && row[1] == "name" {
			foundName = true
		}
	}
	if !foundName {
		t.Fatalf("PRAGMA table_info rows = %#v", info.Rows)
	}
}

func TestDatabaseReadOnlyRejectsWritesAndKeepsBytesUnchanged(t *testing.T) {
	dir := t.TempDir()
	file := newDatabaseFixtureAt(t, filepath.Join(dir, "app.db"),
		`CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)`,
		`INSERT INTO users(name) VALUES ('Ada'), ('Grace')`,
	)
	before := databaseFileDigest(t, file)
	beforeEntries := directoryEntries(t, dir)

	if result := runDatabaseQuery(context.Background(), file, "DELETE FROM users;"); !errors.Is(result.Err, ErrDatabaseQueryRejected) {
		t.Fatalf("validated DELETE error = %v, want ErrDatabaseQueryRejected", result.Err)
	}
	if result := runDatabaseQuery(context.Background(), file, "SELECT 1; SELECT 2"); !errors.Is(result.Err, ErrDatabaseQueryRejected) {
		t.Fatalf("multiple statement error = %v, want ErrDatabaseQueryRejected", result.Err)
	}

	// Even bypassing ValidateDatabaseQuery, mode=ro, immutable and query_only
	// must reject every write attempt.
	if result := executeDatabaseQuery(context.Background(), file, "DELETE FROM users;", databaseMaxRows); result.Err == nil {
		t.Fatal("embedded read-only connection accepted a DELETE")
	}
	if result := executeDatabaseQuery(context.Background(), file, "CREATE TABLE t(a);", databaseMaxRows); result.Err == nil {
		t.Fatal("embedded read-only connection accepted a CREATE TABLE")
	}
	if result := executeDatabaseQuery(context.Background(), file, "PRAGMA journal_mode=WAL;", databaseMaxRows); result.Err == nil {
		// SQLite may report the unchanged mode instead of an error on an
		// immutable read-only connection; the byte/side-file checks below
		// prove the database did not change.
		for _, row := range result.Rows {
			if len(row) > 0 && strings.EqualFold(row[0], "wal") {
				t.Fatalf("read-only connection switched to WAL: %#v", result.Rows)
			}
		}
	}

	loaded := loadDatabase(context.Background(), dir, "app.db", "SELECT id, name FROM users ORDER BY id;")
	if loaded.Err != nil || loaded.Query == nil || loaded.Query.Err != nil {
		t.Fatalf("load after rejected writes = %+v", loaded)
	}
	if len(loaded.Query.Rows) != 2 || loaded.Query.Rows[0][1] != "Ada" || loaded.Query.Rows[1][1] != "Grace" {
		t.Fatalf("rows after rejected writes = %#v", loaded.Query.Rows)
	}
	if after := databaseFileDigest(t, file); after != before {
		t.Fatal("rejected writes changed database bytes")
	}
	if afterEntries := directoryEntries(t, dir); !reflect.DeepEqual(afterEntries, beforeEntries) {
		t.Fatalf("rejected writes created side files: %v -> %v", beforeEntries, afterEntries)
	}
}

func TestLoadDatabaseWALModeReadOnly(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "wal.db")
	db, err := sql.Open(databaseDriverName, file)
	if err != nil {
		t.Fatal(err)
	}
	var mode string
	if err := db.QueryRow("PRAGMA journal_mode=WAL;").Scan(&mode); err != nil {
		_ = db.Close()
		t.Fatalf("enable WAL: %v", err)
	}
	if !strings.EqualFold(mode, "wal") {
		_ = db.Close()
		t.Skipf("driver did not enable WAL mode: %q", mode)
	}
	for _, statement := range []string{
		`CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)`,
		`INSERT INTO users(name) VALUES ('Ada'), ('张三')`,
	} {
		if _, err := db.Exec(statement); err != nil {
			_ = db.Close()
			t.Fatal(err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	before := databaseFileDigest(t, file)
	beforeEntries := directoryEntries(t, dir)

	result := loadDatabase(context.Background(), dir, "wal.db", "SELECT name FROM users ORDER BY id;")
	if result.Err != nil || result.Query == nil || result.Query.Err != nil {
		t.Fatalf("WAL load = %+v", result)
	}
	if len(result.Query.Rows) != 2 || result.Query.Rows[0][0] != "Ada" || result.Query.Rows[1][0] != "张三" {
		t.Fatalf("WAL rows = %#v", result.Query.Rows)
	}
	if len(result.Tables) != 1 || result.Tables[0].Name != "users" {
		t.Fatalf("WAL tables = %#v", result.Tables)
	}
	if after := databaseFileDigest(t, file); after != before {
		t.Fatal("WAL read-only query changed database bytes")
	}
	if afterEntries := directoryEntries(t, dir); !reflect.DeepEqual(afterEntries, beforeEntries) {
		t.Fatalf("WAL read-only query created side files: %v -> %v", beforeEntries, afterEntries)
	}
}

func TestLoadDatabasePathWithSpecialCharacters(t *testing.T) {
	dir := t.TempDir()
	name := "测试 #1% 数据库.db"
	file := newDatabaseFixtureAt(t, filepath.Join(dir, name),
		`CREATE TABLE t(x TEXT)`,
		`INSERT INTO t(x) VALUES ('值')`,
	)
	result := loadDatabase(context.Background(), dir, name, "SELECT x FROM t;")
	if result.Err != nil || result.Query == nil || result.Query.Err != nil {
		t.Fatalf("special path load = %+v", result)
	}
	if result.Path != file {
		t.Fatalf("special path = %q, want %q", result.Path, file)
	}
	if len(result.Query.Rows) != 1 || result.Query.Rows[0][0] != "值" {
		t.Fatalf("special path rows = %#v", result.Query.Rows)
	}
}

func TestLoadDatabaseInvalidAndMissingFiles(t *testing.T) {
	dir := t.TempDir()

	notSQLite := filepath.Join(dir, "not.db")
	if err := os.WriteFile(notSQLite, []byte("this is not a sqlite database"), 0o644); err != nil {
		t.Fatal(err)
	}
	invalid := loadDatabase(context.Background(), dir, "not.db", "SELECT 1;")
	if invalid.Err == nil || !errors.Is(invalid.Err, ErrDatabaseInvalid) {
		t.Fatalf("non-SQLite error = %v, want ErrDatabaseInvalid", invalid.Err)
	}
	if invalid.Opened {
		t.Fatal("non-SQLite file marked opened")
	}
	queryInvalid := runDatabaseQuery(context.Background(), notSQLite, "SELECT 1;")
	if !errors.Is(queryInvalid.Err, ErrDatabaseInvalid) {
		t.Fatalf("non-SQLite query error = %v, want ErrDatabaseInvalid", queryInvalid.Err)
	}

	encrypted := filepath.Join(dir, "encrypted.db")
	random := make([]byte, 256)
	for i := range random {
		random[i] = byte(i*37 + 11)
	}
	if err := os.WriteFile(encrypted, random, 0o644); err != nil {
		t.Fatal(err)
	}
	if result := loadDatabase(context.Background(), dir, "encrypted.db", ""); !errors.Is(result.Err, ErrDatabaseInvalid) {
		t.Fatalf("encrypted/fake file error = %v, want ErrDatabaseInvalid", result.Err)
	}

	// A truncated copy of a real database must fail gracefully as an invalid
	// file instead of panicking or returning stale rows.
	valid := newDatabaseFixture(t,
		`CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)`,
		`INSERT INTO users(name) VALUES ('Ada')`,
	)
	validBytes, err := os.ReadFile(valid)
	if err != nil {
		t.Fatal(err)
	}
	corruptPath := filepath.Join(dir, "corrupt.db")
	if err := os.WriteFile(corruptPath, validBytes[:64], 0o644); err != nil {
		t.Fatal(err)
	}
	corrupt := loadDatabase(context.Background(), dir, "corrupt.db", "")
	if corrupt.Err == nil || !errors.Is(corrupt.Err, ErrDatabaseInvalid) {
		t.Fatalf("truncated database error = %v, want ErrDatabaseInvalid", corrupt.Err)
	}

	if result := loadDatabase(context.Background(), dir, "missing.db", ""); !errors.Is(result.Err, ErrDatabasePath) {
		t.Fatalf("missing error = %v, want ErrDatabasePath", result.Err)
	}
	if result := loadDatabase(context.Background(), dir, ".", ""); !errors.Is(result.Err, ErrDatabasePath) {
		t.Fatalf("directory error = %v, want ErrDatabasePath", result.Err)
	}
}

func TestDatabaseResultBounds(t *testing.T) {
	file := newDatabaseFixture(t, `CREATE TABLE seed(x INTEGER)`)

	t.Run("rows", func(t *testing.T) {
		result := runDatabaseQuery(context.Background(), file,
			"WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 505) SELECT x FROM n;")
		if result.Err != nil || !result.Truncated {
			t.Fatalf("row bound result = %+v", result)
		}
		if len(result.Rows) != databaseMaxRows {
			t.Fatalf("rows = %d, want %d", len(result.Rows), databaseMaxRows)
		}
		if result.Rows[0][0] != "1" || result.Rows[len(result.Rows)-1][0] != "500" {
			t.Fatalf("row bounds = first %q last %q", result.Rows[0][0], result.Rows[len(result.Rows)-1][0])
		}
	})

	t.Run("columns", func(t *testing.T) {
		parts := make([]string, databaseMaxColumns+5)
		for i := range parts {
			parts[i] = fmt.Sprintf("%d AS c%d", i+1, i+1)
		}
		result := runDatabaseQuery(context.Background(), file, "SELECT "+strings.Join(parts, ", "))
		if result.Err != nil || !result.Truncated {
			t.Fatalf("column bound result = %+v", result)
		}
		if len(result.Columns) != databaseMaxColumns || len(result.Rows) != 1 || len(result.Rows[0]) != databaseMaxColumns {
			t.Fatalf("column bounds = %d cols, row %d cols", len(result.Columns), len(result.Rows[0]))
		}
	})

	t.Run("output", func(t *testing.T) {
		result := runDatabaseQuery(context.Background(), file,
			"WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x <= 100) "+
				"SELECT x, replace(hex(zeroblob(10000)), '0', 'x') AS payload FROM n;")
		if result.Err != nil || !result.Truncated {
			t.Fatalf("output bound result err=%v truncated=%v rows=%d bytes=%d", result.Err, result.Truncated, len(result.Rows), result.Bytes)
		}
		if len(result.Rows) == 0 || len(result.Rows) >= 100 {
			t.Fatalf("output bound rows = %d, want partial result", len(result.Rows))
		}
		if result.Bytes > databaseMaxOutputBytes {
			t.Fatalf("output bytes = %d, want <= %d", result.Bytes, databaseMaxOutputBytes)
		}

		huge := runDatabaseQuery(context.Background(), file,
			"SELECT replace(hex(zeroblob(600000)), '0', 'x') AS big;")
		if huge.Err != nil || !huge.Truncated || len(huge.Rows) != 0 {
			t.Fatalf("single huge row = err %v truncated=%v rows=%d", huge.Err, huge.Truncated, len(huge.Rows))
		}
	})

	t.Run("schema", func(t *testing.T) {
		statements := make([]string, 0, databaseMaxSchemaRows+5)
		for i := range databaseMaxSchemaRows + 5 {
			statements = append(statements, fmt.Sprintf("CREATE TABLE t%04d(x INTEGER)", i))
		}
		tablesPath := newDatabaseFixture(t, statements...)
		result := loadDatabase(context.Background(), filepath.Dir(tablesPath), filepath.Base(tablesPath), "")
		if result.Err != nil || !result.Opened || !result.SchemaTruncated {
			t.Fatalf("schema bound result err=%v opened=%v truncated=%v", result.Err, result.Opened, result.SchemaTruncated)
		}
		if len(result.Tables) != databaseMaxSchemaRows {
			t.Fatalf("schema tables = %d, want %d", len(result.Tables), databaseMaxSchemaRows)
		}
	})
}

func TestDatabaseTimeoutAndCancellation(t *testing.T) {
	file := newDatabaseFixture(t, `CREATE TABLE seed(x INTEGER)`)
	heavy := "WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 1000000000) SELECT sum(x) FROM cnt;"

	runWithDeadline := func(t *testing.T, ctx context.Context) databaseQueryResult {
		t.Helper()
		done := make(chan databaseQueryResult, 1)
		go func() { done <- runDatabaseQuery(ctx, file, heavy) }()
		select {
		case result := <-done:
			return result
		case <-time.After(4 * time.Second):
			t.Fatal("query did not honor timeout/cancellation")
			return databaseQueryResult{}
		}
	}

	t.Run("timeout", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
		defer cancel()
		start := time.Now()
		result := runWithDeadline(t, ctx)
		if !result.TimedOut || !errors.Is(result.Err, ErrDatabaseTimeout) {
			t.Fatalf("timeout result = %+v", result)
		}
		if elapsed := time.Since(start); elapsed > 3*time.Second {
			t.Fatalf("timeout took %v", elapsed)
		}
	})

	t.Run("cancellation", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		go func() {
			time.Sleep(30 * time.Millisecond)
			cancel()
		}()
		start := time.Now()
		result := runWithDeadline(t, ctx)
		cancel()
		if result.TimedOut || !errors.Is(result.Err, context.Canceled) {
			t.Fatalf("cancellation result = %+v", result)
		}
		if elapsed := time.Since(start); elapsed > 3*time.Second {
			t.Fatalf("cancellation took %v", elapsed)
		}
	})

	t.Run("pre-canceled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		result := runDatabaseQuery(ctx, file, "SELECT 1;")
		if !errors.Is(result.Err, context.Canceled) || result.TimedOut {
			t.Fatalf("pre-canceled result = %+v", result)
		}
	})
}

func TestDatabaseBoundedTextSanitizesUTF8(t *testing.T) {
	if got := databaseBoundedText("bad\xffutf8\x00 text", 0); got != "bad\uFFFDutf8 text" {
		t.Fatalf("bounded text = %q", got)
	}
	if got := databaseBoundedText(strings.Repeat("中", 20), 10); !strings.HasSuffix(got, "…") {
		t.Fatalf("bounded CJK truncation = %q", got)
	}
	if got := databaseCellText("a\nb\tc"); got != "a ⏎ b c" {
		t.Fatalf("cell text = %q", got)
	}
}

func TestDatabaseMetaHelpers(t *testing.T) {
	meta := DatabaseMeta("/tmp/app.db", "SELECT 1;")
	if meta["view"] != DatabaseViewName || meta[DatabaseMetaFileKey] != "/tmp/app.db" || meta[DatabaseMetaQueryKey] != "SELECT 1;" {
		t.Fatalf("meta = %#v", meta)
	}
	empty := DatabaseMeta("", "")
	if _, ok := empty[DatabaseMetaFileKey]; ok {
		t.Fatalf("empty meta stored a file: %#v", empty)
	}
	if _, ok := empty[DatabaseMetaQueryKey]; ok {
		t.Fatalf("empty meta stored a query: %#v", empty)
	}
	block := &wavesrv.Block{Meta: meta}
	file, query := DatabaseMetaFromBlock(block)
	if file != "/tmp/app.db" || query != "SELECT 1;" {
		t.Fatalf("block meta = %q, %q", file, query)
	}
	if file, query := DatabaseMetaFromBlock(nil); file != "" || query != "" {
		t.Fatalf("nil block meta = %q, %q", file, query)
	}
}

func TestDatabaseViewRendersReadOnlyResultsAndLocalizes(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.Snapshot.Set(testSnapshot(DatabaseViewName, map[string]any{
		DatabaseMetaFileKey:  "/tmp/app.db",
		DatabaseMetaQueryKey: "SELECT id, name FROM users;",
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})

	state := app.databaseState("block-1")
	state.mu.Lock()
	state.started = true
	state.mu.Unlock()
	state.openedSig.Set(true)
	state.tablesSig.Set([]databaseTable{{Name: "users", Kind: "table"}, {Name: "active_users", Kind: "view"}})
	state.columnsSig.Set([]string{"id", "name"})
	state.rowsSig.Set([]databaseRow{{Index: 1, Cells: []string{"1", "Ada"}}})
	state.statusSig.Set(databaseResultMeta{
		HasResult: true, Rows: 1, Bytes: 24, Duration: 12 * time.Millisecond,
		TableCount: 1, ViewCount: 1,
	})

	view := func() {
		snap := app.Snapshot.Peek()
		app.RenderDatabaseBlock(snap, snap.Blocks["block-1"])
	}
	tester := ui.NewTester(view, 1200, 800)
	tester.Frame()
	for _, want := range []string{"Database", "Read-only", "Tables & views", "users", "active_users", "Ada"} {
		if !tester.HasText(want) {
			t.Errorf("English database view missing %q; texts=%v", want, tester.Texts())
		}
	}
	if i18n.T("en", i18n.DatabaseNoFileHint) == "" {
		t.Fatal("English database hint missing")
	}

	tester.Close()

	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	zhTester := ui.NewTester(view, 1200, 800)
	defer zhTester.Close()
	zhTester.Frame()
	for _, want := range []string{"数据库", "只读", "表与视图", "users", "Ada"} {
		if !zhTester.HasText(want) {
			t.Errorf("Chinese database view missing %q; texts=%v", want, zhTester.Texts())
		}
	}
}

func TestDatabaseViewRendersLocalizedErrors(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	dir := t.TempDir()
	badFile := filepath.Join(dir, "bad.db")
	if err := os.WriteFile(badFile, []byte("not a database"), 0o644); err != nil {
		t.Fatal(err)
	}
	app.Snapshot.Set(testSnapshot(DatabaseViewName, map[string]any{
		DatabaseMetaFileKey: badFile,
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})

	view := func() {
		snap := app.Snapshot.Peek()
		app.RenderDatabaseBlock(snap, snap.Blocks["block-1"])
	}

	state := app.databaseState("block-1")
	state.mu.Lock()
	state.started = true
	state.mu.Unlock()
	result := loadDatabase(context.Background(), dir, "bad.db", "")
	if !errors.Is(result.Err, ErrDatabaseInvalid) {
		t.Fatalf("bad database error = %v, want ErrDatabaseInvalid", result.Err)
	}
	app.applyDatabaseLoad(state, "", result)

	tester := ui.NewTester(view, 1200, 800)
	tester.Frame()
	for _, want := range []string{"Database error", "not a readable SQLite database", "corrupt or encrypted"} {
		if !tester.HasText(want) {
			t.Errorf("English invalid-file error missing %q; texts=%v", want, tester.Texts())
		}
	}
	tester.Close()

	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	zhTester := ui.NewTester(view, 1200, 800)
	defer zhTester.Close()
	zhTester.Frame()
	for _, want := range []string{"数据库错误", "不是可读的 SQLite 数据库", "损坏或加密"} {
		if !zhTester.HasText(want) {
			t.Errorf("Chinese invalid-file error missing %q; texts=%v", want, zhTester.Texts())
		}
	}

	// Path, timeout, unreadable and rejected-query states all localize.
	checks := []struct {
		err  error
		kind databaseErrorKind
		en   string
		zh   string
	}{
		{ErrDatabasePath, databaseErrorPath, "existing regular file", "现有的普通文件"},
		{ErrDatabaseTimeout, databaseErrorTimeout, "5 seconds", "5 秒"},
		{ErrDatabaseUnreadable, databaseErrorUnreadable, "readable local file", "可读的本地文件"},
		{ValidateDatabaseQuery("DELETE FROM users"), databaseErrorUnsupported, "read-only SELECT", "只读的 SELECT"},
	}
	for _, check := range checks {
		got := databaseErrorStateFor(check.err, databaseErrorOpen)
		if got.Kind != check.kind {
			t.Errorf("error state for %v = %+v, want kind %d", check.err, got, check.kind)
		}
		app.setLocale("en")
		if enText := app.databaseErrorText(got); !strings.Contains(enText, check.en) {
			t.Errorf("English error text %q missing %q", enText, check.en)
		}
		app.setLocale("zh-CN")
		if zhText := app.databaseErrorText(got); !strings.Contains(zhText, check.zh) {
			t.Errorf("Chinese error text %q missing %q", zhText, check.zh)
		}
	}
}
