package meter

import "bytes"

// sseScanner splits a byte stream into server-sent events while the stream is
// still being proxied to the client. It never buffers more than max bytes: a
// single line or event that exceeds the cap is dropped instead of growing
// without bound, so a hostile or runaway upstream cannot exhaust hub memory.
//
// Only the fields the hub needs are interpreted: `data` accumulates an event
// payload per the SSE specification, blank lines dispatch it, comments and
// other fields are ignored.
type sseScanner struct {
	max     int
	onEvent func(data []byte)

	line       []byte
	lineFull   bool
	data       []byte
	dataFull   bool
	dispatched bool
}

func newSSEScanner(max int, onEvent func(data []byte)) *sseScanner {
	if max <= 0 {
		max = 1 << 20
	}
	return &sseScanner{max: max, onEvent: onEvent}
}

// Write consumes response bytes. It always accepts the whole slice: the
// scanner is an observer, never the source of truth for the response.
func (s *sseScanner) Write(p []byte) (int, error) {
	total := len(p)
	for len(p) > 0 {
		idx := bytes.IndexByte(p, '\n')
		if idx < 0 {
			s.appendLine(p)
			break
		}
		s.appendLine(p[:idx])
		s.endLine()
		p = p[idx+1:]
	}
	return total, nil
}

// flush dispatches a trailing event that was not terminated by a blank line.
// The pinned pi-native and OpenAI chat encoders always terminate their events,
// so this only matters for a truncated response.
func (s *sseScanner) flush() {
	if len(s.line) > 0 || s.lineFull {
		s.endLine()
	}
	if len(s.data) > 0 && !s.dataFull {
		s.dispatch()
	}
}

func (s *sseScanner) appendLine(chunk []byte) {
	if s.lineFull {
		return
	}
	if len(s.line)+len(chunk) > s.max {
		s.lineFull = true
		s.line = s.line[:0]
		return
	}
	s.line = append(s.line, chunk...)
}

func (s *sseScanner) endLine() {
	line := s.line
	if len(line) > 0 && line[len(line)-1] == '\r' {
		line = line[:len(line)-1]
	}
	switch {
	case s.lineFull:
		// An over-long line cannot be attributed to a field; drop the whole
		// pending event rather than emit a half-parsed payload.
		s.lineFull = false
		s.dataFull = true
		s.data = s.data[:0]
	case len(line) == 0:
		if len(s.data) > 0 && !s.dataFull {
			s.dispatch()
		}
		s.data = s.data[:0]
		s.dataFull = false
	case hasField(line, "data"):
		if s.dataFull {
			break
		}
		value := fieldValue(line, "data")
		extra := len(value)
		if len(s.data) > 0 {
			extra++ // the newline joining multi-line data fields
		}
		if len(s.data)+extra > s.max {
			s.dataFull = true
			s.data = s.data[:0]
			break
		}
		if len(s.data) > 0 {
			s.data = append(s.data, '\n')
		}
		s.data = append(s.data, value...)
	}
	s.line = s.line[:0]
}

func (s *sseScanner) dispatch() {
	s.dispatched = true
	if s.onEvent != nil {
		s.onEvent(s.data)
	}
	s.data = s.data[:0]
	s.dataFull = false
}

// hasField reports whether line starts the named SSE field.
func hasField(line []byte, name string) bool {
	if len(line) < len(name) || string(line[:len(name)]) != name {
		return false
	}
	return len(line) == len(name) || line[len(name)] == ':'
}

// fieldValue returns the value of a `field: value` line. SSE strips exactly one
// leading space after the colon.
func fieldValue(line []byte, name string) []byte {
	rest := line[len(name):]
	if len(rest) == 0 {
		return nil
	}
	rest = rest[1:] // the colon
	if len(rest) > 0 && rest[0] == ' ' {
		rest = rest[1:]
	}
	return rest
}
