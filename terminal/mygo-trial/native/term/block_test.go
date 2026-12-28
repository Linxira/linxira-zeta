// SPDX-License-Identifier: Apache-2.0

package term

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/plugins/terminal"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func TestBlockPassesScrollbackImageLimitAndOnExit(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
	}))
	defer server.Close()

	conn, err := NewConn(ConnConfig{
		HTTPClient:    server.Client(),
		FileURL:       server.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:       "block-1",
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 2 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	exited := make(chan int, 1)
	bells := 0
	block, err := NewBlock(BlockOptions{
		Conn:                conn,
		Scrollback:          4321,
		DisableInlineImages: true,
		NoExitMessage:       true,
		OnBell:              func() { bells++ },
		OnExit:              func(code int) { exited <- code },
	})
	if err != nil {
		_ = conn.Close()
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatal(err)
	}
	defer block.Close()
	options := block.Options()
	if options.Scrollback != 4321 {
		t.Errorf("Scrollback = %d, want 4321", options.Scrollback)
	}
	if !options.DisableInlineImages {
		t.Error("DisableInlineImages not kept in block options")
	}
	if options.OnBell == nil || bells != 0 {
		t.Errorf("OnBell not kept without a bell: nil=%v bells=%d", options.OnBell == nil, bells)
	}
	select {
	case code := <-exited:
		if code != 0 {
			t.Errorf("exit code = %d, want 0 for a Conn disconnect", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("OnExit was not called when the Conn failed")
	}
}

func TestBlockCapabilitiesAreHonestAboutPinnedMyGoAPI(t *testing.T) {
	var nilBlock *Block
	if caps := nilBlock.Capabilities(); caps.ClipboardMenu || caps.Paste || caps.Clear || caps.CopyOnSelect {
		t.Fatalf("nil block capabilities = %+v, want all false", caps)
	}
	block := &Block{}
	caps := block.Capabilities()
	if !caps.ClipboardMenu || !caps.Paste || !caps.Clear || !caps.CopyOnSelect {
		t.Fatalf("supported capabilities = %+v, want clipboard menu/paste/clear/copy-on-select", caps)
	}
	if caps.SelectionText || caps.CopySelection {
		t.Fatalf("selection capabilities = %+v, want false: pinned MyGo exports no selection accessor", caps)
	}
	if caps.TrimTrailingWhitespace {
		t.Fatalf("TrimTrailingWhitespace = true, want false: plugin copy has no transform hook")
	}
	if text, ok := block.Selection(); ok || text != "" {
		t.Fatalf("Selection = %q, %v; want empty/false", text, ok)
	}
	if block.HasSelection() {
		t.Fatal("HasSelection = true, want false without MyGo selection API")
	}
	if block.CopySelection() {
		t.Fatal("CopySelection = true, want false without MyGo copy API")
	}
	// Unsupported operations must stay safe to call with no terminal or view.
	block.Paste("ignored")
	block.Send([]byte("ignored"))
	block.SetCopyOnSelect(true)
	if block.Clear() {
		t.Fatal("Clear on a block without a terminal returned true")
	}
}

func TestBlockPasteSendClearAndOptionsWithVT(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()

	rpc := &fakeRPC{}
	conn, err := NewConn(ConnConfig{
		HTTPClient:    server.Client(),
		FileURL:       server.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:       "block-1",
		RPC:           rpc,
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 2 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	keybinds := []Keybind{{Mods: ui.Ctrl | ui.Shift, Key: ui.KeyC, Action: ActionCopy}}
	block, err := NewBlock(BlockOptions{
		Conn:          conn,
		CopyOnSelect:  true,
		Keybinds:      keybinds,
		NoExitMessage: true,
		OnKey: func(mods ui.Modifiers, key ui.Key) bool {
			return mods == ui.Shift && key == ui.KeyEnter
		},
	})
	if err != nil {
		_ = conn.Close()
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatal(err)
	}
	defer block.Close()
	if opts := block.Options(); !opts.CopyOnSelect || len(opts.Keybinds) != 1 || opts.OnKey == nil {
		t.Fatalf("block options lost user interaction settings: %+v", opts)
	}
	if !block.Capabilities().Paste || !block.Capabilities().Clear {
		t.Fatalf("unexpected capabilities: %+v", block.Capabilities())
	}
	waitInput := func(want string) {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			rpc.mu.Lock()
			got := string(rpc.inputs)
			rpc.mu.Unlock()
			if strings.Contains(got, want) {
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
		rpc.mu.Lock()
		got := string(rpc.inputs)
		rpc.mu.Unlock()
		t.Fatalf("terminal input %q never contained %q", got, want)
	}

	block.Paste("hello")
	waitInput("hello")
	block.Send([]byte("\n"))
	waitInput("\n")
	if !block.Clear() {
		t.Fatal("Clear on a main-screen terminal returned false")
	}
	block.SetCopyOnSelect(false)
}

func TestBlockFontHelpersAndNilSafety(t *testing.T) {
	var nilBlock *Block
	if got := nilBlock.SetFont(Font{Size: 16}); got {
		t.Fatal("nil SetFont reported a change")
	}
	nilBlock.SetCopyOnSelect(true)
	if opts := nilBlock.Options(); opts.Font.Size != 0 || opts.Cursor != 0 {
		t.Fatalf("nil Options = %+v, want zero", opts)
	}

	base := Font{Family: "monospace", Size: 12, Features: []string{"calt"}}
	if !fontsEqual(base, cloneFont(base)) {
		t.Fatal("cloneFont changed font equality")
	}
	changed := cloneFont(base)
	changed.Features[0] = "ss01"
	if fontsEqual(base, changed) {
		t.Fatal("fontsEqual ignored feature changes")
	}

	block := &Block{opts: BlockOptions{Font: cloneFont(base), Cursor: CursorBar}}
	block.SetFont(Font{Size: 20})
	if got := block.SetFont(Font{Size: 20}); got {
		t.Fatal("SetFont without a terminal reported a change")
	}
	opts := block.Options()
	if opts.Font.Size != 12 || len(opts.Font.Features) != 1 || opts.Font.Features[0] != "calt" {
		t.Fatalf("unsafe-terminal SetFont mutated options: %+v", opts.Font)
	}
	opts.Font.Features[0] = "mutated"
	if fresh := block.Options(); fresh.Font.Features[0] != "calt" {
		t.Fatalf("Options leaked its features slice: %+v", fresh.Font)
	}

	for _, tc := range []struct {
		in   CursorStyle
		want CursorStyle
	}{
		{CursorBlock, CursorBlock},
		{CursorBar, CursorBar},
		{CursorUnderline, CursorUnderline},
		{CursorStyle(99), CursorBlock},
		{CursorStyle(-1), CursorBlock},
	} {
		if got := normalizeCursorStyle(tc.in); got != tc.want {
			t.Errorf("normalizeCursorStyle(%d) = %d, want %d", tc.in, got, tc.want)
		}
	}
}

func TestBlockAppliesFontCursorAndLiveFontUpdateWithVT(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()

	var cellMu sync.Mutex
	var cellW, cellH int
	conn, err := NewConn(ConnConfig{
		HTTPClient: server.Client(),
		FileURL:    server.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:    "block-1",
		OnCellSize: func(_, _, w, h int) {
			cellMu.Lock()
			cellW, cellH = w, h
			cellMu.Unlock()
		},
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 2 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	block, err := NewBlock(BlockOptions{
		Conn:          conn,
		Font:          Font{Family: "monospace", Size: 10},
		Cursor:        CursorBar,
		CursorBlink:   true,
		NoExitMessage: true,
	})
	if err != nil {
		_ = conn.Close()
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
			t.Skipf("native VT library unavailable: %v", err)
		}
		t.Fatal(err)
	}
	defer block.Close()

	var paintMu sync.Mutex
	var gotStyle terminal.CursorStyle
	var gotBlinking, sawPaint bool
	block.Terminal().SetCursorPainter(func(_ *ui.Painter, c terminal.CursorPaint) {
		paintMu.Lock()
		gotStyle, gotBlinking, sawPaint = c.Style, c.Blinking, true
		paintMu.Unlock()
	})

	tt := ui.NewTester(func() {
		el := block.View().Style(s.Of(s.Width(s.Fill), s.Height(s.Fill)))
		el.Focus()
	}, 500, 300)
	defer tt.Close()
	tt.Frame()
	tt.Frame()

	paintMu.Lock()
	style, blinking, painted := gotStyle, gotBlinking, sawPaint
	paintMu.Unlock()
	if !painted {
		t.Fatal("cursor painter was never called")
	}
	if style != CursorBar || !blinking {
		t.Fatalf("painted cursor style/blinking = %v/%v, want %v/true", style, blinking, CursorBar)
	}

	initialCols, _ := block.Terminal().Size()
	cellMu.Lock()
	initialCellW, initialCellH := cellW, cellH
	cellMu.Unlock()
	if initialCellW <= 0 || initialCellH <= 0 {
		// Font/cell metrics can arrive after the first frames on a cold Windows
		// runner (native VT library download/initialisation). Wait briefly before
		// treating a zero cell as a product failure.
		deadline := time.Now().Add(3 * time.Second)
		for (initialCellW <= 0 || initialCellH <= 0) && time.Now().Before(deadline) {
			time.Sleep(10 * time.Millisecond)
			tt.Frame()
			cellMu.Lock()
			initialCellW, initialCellH = cellW, cellH
			cellMu.Unlock()
		}
	}
	if initialCellW <= 0 || initialCellH <= 0 {
		t.Fatalf("initial cell size = %dx%d, want positive", initialCellW, initialCellH)
	}
	termBefore := block.Terminal()
	connBefore := block.Conn()

	font := Font{Family: "monospace", Size: 24, Features: []string{"calt"}}
	if !block.SetFont(font) {
		t.Fatal("SetFont reported no change for a distinct font")
	}
	if block.Options().Font.Family != "monospace" || block.Options().Font.Size != 24 {
		t.Fatalf("Options after SetFont = %+v", block.Options().Font)
	}
	font.Features[0] = "ss01"
	if got := block.Options().Font.Features; len(got) != 1 || got[0] != "calt" {
		t.Fatalf("SetFont retained caller features slice: %v", got)
	}
	if block.SetFont(Font{Family: "monospace", Size: 24, Features: []string{"calt"}}) {
		t.Fatal("SetFont reapplied an unchanged font")
	}
	if block.Terminal() != termBefore || block.Conn() != connBefore {
		t.Fatal("SetFont replaced the terminal or connection")
	}

	deadline := time.Now().Add(2 * time.Second)
	for {
		tt.Frame()
		cols, _ := block.Terminal().Size()
		cellMu.Lock()
		currentCellH := cellH
		cellMu.Unlock()
		if cols > 0 && cols < initialCols && currentCellH > initialCellH {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("live font update did not resize grid/cells: cols=%d (was %d), cellH=%d (was %d)",
				cols, initialCols, currentCellH, initialCellH)
		}
		time.Sleep(5 * time.Millisecond)
	}

	block.SetCopyOnSelect(true)
	if !block.Options().CopyOnSelect {
		t.Fatal("SetCopyOnSelect(true) not reflected in Options")
	}
	block.SetCopyOnSelect(true)
	block.SetCopyOnSelect(false)
	if block.Options().CopyOnSelect {
		t.Fatal("SetCopyOnSelect(false) not reflected in Options")
	}
}

func TestBlockCursorStylesAndBlinkMappingWithVT(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()

	for _, tc := range []struct {
		name   string
		cursor CursorStyle
		blink  bool
	}{
		{"block steady", CursorBlock, false},
		{"bar blinking", CursorBar, true},
		{"underline steady", CursorUnderline, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, err := NewConn(ConnConfig{
				HTTPClient:    server.Client(),
				FileURL:       server.URL + "/wave/file?name=term&zoneid=block-1",
				BlockID:       "block-1",
				PollDelay:     time.Millisecond,
				RetryDelay:    time.Millisecond,
				MaxRetryDelay: 2 * time.Millisecond,
			})
			if err != nil {
				t.Fatal(err)
			}
			block, err := NewBlock(BlockOptions{
				Conn:          conn,
				Cursor:        tc.cursor,
				CursorBlink:   tc.blink,
				NoExitMessage: true,
			})
			if err != nil {
				_ = conn.Close()
				lower := strings.ToLower(err.Error())
				if strings.Contains(lower, "ghostty") || strings.Contains(lower, "natives") || strings.Contains(lower, "not supported") {
					t.Skipf("native VT library unavailable: %v", err)
				}
				t.Fatal(err)
			}
			defer block.Close()

			var mu sync.Mutex
			var gotStyle terminal.CursorStyle
			var gotBlinking, painted bool
			block.Terminal().SetCursorPainter(func(_ *ui.Painter, c terminal.CursorPaint) {
				mu.Lock()
				gotStyle, gotBlinking, painted = c.Style, c.Blinking, true
				mu.Unlock()
			})
			tt := ui.NewTester(func() {
				el := block.View().Style(s.Of(s.Width(s.Fill), s.Height(s.Fill)))
				el.Focus()
			}, 400, 200)
			defer tt.Close()
			tt.Frame()
			tt.Frame()

			mu.Lock()
			style, blinking, saw := gotStyle, gotBlinking, painted
			mu.Unlock()
			if !saw {
				t.Fatal("cursor painter was never called")
			}
			if style != tc.cursor || blinking != tc.blink {
				t.Fatalf("painted cursor style/blinking = %v/%v, want %v/%v",
					style, blinking, tc.cursor, tc.blink)
			}
		})
	}
}
