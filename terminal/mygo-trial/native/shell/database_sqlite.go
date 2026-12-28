// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	sqlite "modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

const (
	// databaseDriverName is the pure-Go SQLite database/sql driver registered
	// by modernc.org/sqlite upstream.
	databaseDriverName = "sqlite"
	// databaseQueryTimeout is the ADR-0188 hard limit for one embedded SQLite
	// statement (schema listing or user query).
	databaseQueryTimeout = 5 * time.Second
	// databaseMaxOutputBytes bounds the result content retained for display.
	databaseMaxOutputBytes = 1 << 20
	// databasePreviewRows is the LIMIT used when clicking a table.
	databasePreviewRows = 200
	// databaseErrorDetailLimit bounds an inline driver error message.
	databaseErrorDetailLimit = 2000
)

const databaseSchemaSQL = `SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;`

var (
	// ErrDatabasePath means the chosen path is not an existing regular local
	// file. The Database view never opens URLs, directories or devices.
	ErrDatabasePath = errors.New("database path must be an existing regular local file")
	// ErrDatabaseTimeout means a SQLite statement exceeded its hard limit.
	ErrDatabaseTimeout = errors.New("database query timed out")
	// ErrDatabaseInvalid means SQLite rejected the file header, for example a
	// corrupt, non-SQLite or encrypted file.
	ErrDatabaseInvalid = errors.New("database file is not a valid SQLite database")
	// ErrDatabaseUnreadable means SQLite could not read or open the file.
	ErrDatabaseUnreadable = errors.New("database file is unreadable")
)

// ResolveDatabasePath accepts only an existing regular local file. Relative
// paths resolve against baseDir; URLs and Windows UNC paths are refused so a
// database block never reaches a network or device path.
func ResolveDatabasePath(baseDir, raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", fmt.Errorf("%w: empty path", ErrDatabasePath)
	}
	if strings.Contains(raw, "://") {
		return "", fmt.Errorf("%w: URLs are not supported", ErrDatabasePath)
	}
	if runtime.GOOS == "windows" && strings.HasPrefix(raw, `\\`) {
		return "", fmt.Errorf("%w: network paths are not supported", ErrDatabasePath)
	}
	if !filepath.IsAbs(raw) {
		if strings.TrimSpace(baseDir) == "" {
			baseDir, _ = os.Getwd()
		}
		raw = filepath.Join(baseDir, raw)
	}
	path, err := filepath.Abs(raw)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrDatabasePath, err)
	}
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return "", fmt.Errorf("%w: file does not exist", ErrDatabasePath)
		}
		return "", fmt.Errorf("%w: %v", ErrDatabasePath, err)
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("%w: not a regular file", ErrDatabasePath)
	}
	return path, nil
}

func validateDatabaseFile(path string) error {
	if strings.TrimSpace(path) == "" {
		return fmt.Errorf("%w: empty path", ErrDatabasePath)
	}
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("%w: file does not exist", ErrDatabasePath)
		}
		return fmt.Errorf("%w: %v", ErrDatabasePath, err)
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%w: not a regular file", ErrDatabasePath)
	}
	return nil
}

// databaseDSN builds a SQLite URI for a local absolute path. mode=ro opens the
// database read-only, immutable=1 keeps SQLite from creating rollback journal,
// WAL or shared-memory side files, and query_only plus defensive mode harden
// the connection independently of ValidateDatabaseQuery.
func databaseDSN(path string) string {
	// Escape only the characters that would terminate or split the URI path;
	// keep slashes and the Windows drive colon literal so SQLite resolves the
	// path. The driver parses the query part after the first '?'.
	escaped := strings.NewReplacer("%", "%25", "?", "%3F", "#", "%23").Replace(filepath.ToSlash(path))
	return "file:" + escaped + "?mode=ro&immutable=1&_query_only=1&_defensive=1&_error_rc=1"
}

type databaseTable struct {
	Name string
	Kind string // "table" or "view"
}

func databaseTablesFromRows(rows [][]string) []databaseTable {
	tables := make([]databaseTable, 0, len(rows))
	for _, row := range rows {
		if len(row) < 2 {
			continue
		}
		name := strings.TrimSpace(row[0])
		kind := strings.ToLower(strings.TrimSpace(row[1]))
		if name == "" || (kind != "table" && kind != "view") {
			continue
		}
		tables = append(tables, databaseTable{Name: name, Kind: kind})
	}
	return tables
}

type databaseQueryResult struct {
	Columns   []string
	Rows      [][]string
	Bytes     int
	Duration  time.Duration
	Truncated bool
	TimedOut  bool
	Err       error
}

type databaseLoadResult struct {
	Path            string
	Tables          []databaseTable
	Opened          bool
	SchemaTruncated bool
	Query           *databaseQueryResult
	TimedOut        bool
	Err             error
}

// databaseValueText converts one scanned SQLite value to the text shown in
// the result table.
func databaseValueText(value any) string {
	switch v := value.(type) {
	case nil:
		return ""
	case string:
		return v
	case []byte:
		return string(v)
	case int64:
		return strconv.FormatInt(v, 10)
	case float64:
		return strconv.FormatFloat(v, 'g', -1, 64)
	case bool:
		if v {
			return "1"
		}
		return "0"
	case time.Time:
		return v.Format(time.RFC3339Nano)
	default:
		return fmt.Sprint(v)
	}
}

// databaseExecError maps a driver error to the bounded error contract the UI
// localizes. A context deadline becomes ErrDatabaseTimeout; caller
// cancellation stays context.Canceled.
func databaseExecError(ctx context.Context, err error) (error, bool) {
	if err == nil {
		return nil, false
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		return ErrDatabaseTimeout, true
	}
	if ctxErr := ctx.Err(); ctxErr != nil {
		return ctxErr, false
	}
	if errors.Is(err, context.Canceled) {
		return context.Canceled, false
	}
	return databaseClassifyError(err), false
}

// databaseClassifyError maps common SQLite file errors to sentinel errors so
// the view can show a localized explanation instead of raw driver text.
func databaseClassifyError(err error) error {
	var sqliteErr *sqlite.Error
	if !errors.As(err, &sqliteErr) {
		return err
	}
	switch sqliteErr.Code() & 0xff {
	case sqlite3.SQLITE_NOTADB, sqlite3.SQLITE_CORRUPT:
		return fmt.Errorf("%w: %v", ErrDatabaseInvalid, err)
	case sqlite3.SQLITE_CANTOPEN, sqlite3.SQLITE_PERM, sqlite3.SQLITE_IOERR:
		return fmt.Errorf("%w: %v", ErrDatabaseUnreadable, err)
	default:
		return err
	}
}

// executeDatabaseQuery runs one SQLite statement on a read-only embedded
// connection and collects at most maxRows rows, databaseMaxColumns columns and
// databaseMaxOutputBytes of cell text. The caller must validate user SQL first.
func executeDatabaseQuery(ctx context.Context, path, query string, maxRows int) (outcome databaseQueryResult) {
	start := time.Now()
	defer func() { outcome.Duration = time.Since(start) }()

	if maxRows <= 0 || maxRows > databaseMaxSchemaRows {
		maxRows = databaseMaxRows
	}
	if strings.TrimSpace(path) == "" || strings.TrimSpace(query) == "" {
		outcome.Err = errors.New("empty database request")
		return outcome
	}

	queryCtx, cancel := context.WithTimeout(ctx, databaseQueryTimeout)
	defer cancel()

	db, err := sql.Open(databaseDriverName, databaseDSN(path))
	if err != nil {
		outcome.Err, outcome.TimedOut = databaseExecError(queryCtx, err)
		return outcome
	}
	db.SetMaxOpenConns(1)
	defer db.Close()

	rows, err := db.QueryContext(queryCtx, query)
	if err != nil {
		outcome.Err, outcome.TimedOut = databaseExecError(queryCtx, err)
		return outcome
	}
	defer rows.Close()

	allColumns, err := rows.Columns()
	if err != nil {
		outcome.Err, outcome.TimedOut = databaseExecError(queryCtx, err)
		return outcome
	}
	totalColumns := len(allColumns)
	columns := allColumns
	if len(columns) > databaseMaxColumns {
		columns = columns[:databaseMaxColumns]
		outcome.Truncated = true
	}
	outcome.Columns = append([]string(nil), columns...)
	for _, name := range outcome.Columns {
		outcome.Bytes += len(name)
	}

	values := make([]any, totalColumns)
	dest := make([]any, totalColumns)
	for i := range values {
		dest[i] = &values[i]
	}
	kept := len(outcome.Columns)

	for rows.Next() {
		if len(outcome.Rows) >= maxRows {
			outcome.Truncated = true
			break
		}
		if ctxErr := queryCtx.Err(); ctxErr != nil {
			outcome.Err, outcome.TimedOut = databaseExecError(queryCtx, ctxErr)
			return outcome
		}
		for i := range values {
			values[i] = nil
		}
		if err := rows.Scan(dest...); err != nil {
			outcome.Err, outcome.TimedOut = databaseExecError(queryCtx, err)
			return outcome
		}
		cells := make([]string, kept)
		rowBytes := 0
		for i := range kept {
			cell := databaseValueText(values[i])
			cells[i] = cell
			rowBytes += len(cell)
		}
		if outcome.Bytes+rowBytes > databaseMaxOutputBytes {
			outcome.Truncated = true
			break
		}
		outcome.Rows = append(outcome.Rows, cells)
		outcome.Bytes += rowBytes
	}
	if err := rows.Err(); err != nil {
		err, timedOut := databaseExecError(queryCtx, err)
		if outcome.Err == nil {
			outcome.Err = err
			outcome.TimedOut = timedOut
		}
	}
	return outcome
}

// loadDatabase lists tables/views and optionally runs the last read-only
// query. The UI calls it off the render thread.
func loadDatabase(ctx context.Context, baseDir, rawPath, query string) databaseLoadResult {
	path, err := ResolveDatabasePath(baseDir, rawPath)
	if err != nil {
		return databaseLoadResult{Err: err}
	}
	result := databaseLoadResult{Path: path}
	schema := executeDatabaseQuery(ctx, path, databaseSchemaSQL, databaseMaxSchemaRows)
	if schema.TimedOut {
		result.TimedOut = true
		result.Err = ErrDatabaseTimeout
		return result
	}
	if schema.Err != nil {
		result.Err = schema.Err
		return result
	}
	result.SchemaTruncated = schema.Truncated
	result.Tables = databaseTablesFromRows(schema.Rows)
	result.Opened = true
	if strings.TrimSpace(query) != "" {
		outcome := runDatabaseQuery(ctx, path, query)
		result.Query = &outcome
	}
	return result
}

func runDatabaseQuery(ctx context.Context, path, query string) databaseQueryResult {
	if err := ValidateDatabaseQuery(query); err != nil {
		return databaseQueryResult{Err: err}
	}
	if err := validateDatabaseFile(path); err != nil {
		return databaseQueryResult{Err: err}
	}
	return executeDatabaseQuery(ctx, path, query, databaseMaxRows)
}

func databaseTableQuery(name string) string {
	return fmt.Sprintf("SELECT * FROM %s LIMIT %d;", databaseQuoteIdentifier(name), databasePreviewRows)
}

func databaseQuoteIdentifier(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}
