package meter

import (
	"strings"
	"testing"
)

func collectEvents(t *testing.T, input string, max int, chunk int) []string {
	t.Helper()
	var events []string
	scanner := newSSEScanner(max, func(data []byte) {
		events = append(events, string(data))
	})
	for start := 0; start < len(input); start += chunk {
		end := min(start+chunk, len(input))
		if _, err := scanner.Write([]byte(input[start:end])); err != nil {
			t.Fatalf("scanner write: %v", err)
		}
	}
	scanner.flush()
	return events
}

func TestSSEScannerSplitsOnAnyChunkBoundary(t *testing.T) {
	const input = ": keepalive\n\ndata: one\n\ndata: two\ndata: three\n\ndata: [DONE]\n\n"
	want := []string{"one", "two\nthree", "[DONE]"}
	for _, chunk := range []int{1, 2, 3, 7, 64} {
		got := collectEvents(t, input, 1<<10, chunk)
		if len(got) != len(want) {
			t.Fatalf("chunk %d: events = %q, want %q", chunk, got, want)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("chunk %d: event %d = %q, want %q", chunk, i, got[i], want[i])
			}
		}
	}
}

func TestSSEScannerHandlesCRLFAndMissingTrailingBlank(t *testing.T) {
	got := collectEvents(t, "data: alpha\r\n\r\ndata: omega", 1<<10, 4)
	want := []string{"alpha", "omega"}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("events = %q, want %q", got, want)
	}
}

func TestSSEScannerDropsOversizedEvent(t *testing.T) {
	big := strings.Repeat("x", 200)
	events := collectEvents(t, "data: "+big+"\n\ndata: ok\n\n", 64, 8)
	if len(events) != 1 || events[0] != "ok" {
		t.Fatalf("events = %q, want only the small event", events)
	}
}

func TestSSEScannerIgnoresOtherFields(t *testing.T) {
	events := collectEvents(t, "event: message\nid: 7\nretry: 100\ndata: payload\n\n", 1<<10, 5)
	if len(events) != 1 || events[0] != "payload" {
		t.Fatalf("events = %q", events)
	}
}
