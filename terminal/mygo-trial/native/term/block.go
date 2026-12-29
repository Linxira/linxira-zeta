// SPDX-License-Identifier: Apache-2.0

package term

import (
	"slices"
	"sync"

	"github.com/egoist/mygo/plugins/terminal"
	"github.com/egoist/mygo/ui"
)

// Font aliases MyGo's terminal font configuration.
type Font = terminal.Font

// CursorStyle aliases MyGo's terminal cursor shape.
type CursorStyle = terminal.CursorStyle

// Cursor shapes exposed by the pinned MyGo terminal plugin.
const (
	CursorBlock     = terminal.CursorBlock
	CursorBar       = terminal.CursorBar
	CursorUnderline = terminal.CursorUnderline
)

// BlockOptions configure a native terminal block connected to a wavesrv PTY.
type BlockOptions struct {
	Conn *Conn
	// Font configures the terminal text; zero uses MyGo's default.
	Font Font
	// Cursor is the cursor shape; invalid values fall back to CursorBlock.
	Cursor CursorStyle
	// CursorBlink lets the cursor blink unless a program changes it; false
	// keeps the default cursor steady, matching term:cursorblink's default.
	CursorBlink bool
	// Scrollback is the scrollback size; zero uses MyGo's default.
	Scrollback int
	// DisableInlineImages refuses terminal inline images (Kitty/SIXEL/iTerm2).
	DisableInlineImages bool
	// NoExitMessage suppresses the plugin's exit line when the host shows it.
	NoExitMessage bool
	// FollowsTheme lets the terminal use the light/dark window theme.
	FollowsTheme bool
	// Theme overrides MyGo's default terminal colors with a resolved terminal
	// theme (termthemes.json). Nil keeps MyGo's light/dark defaults.
	Theme *terminal.Theme
	// Transparent leaves the terminal's background undrawn so the block
	// container's theme background (with pane transparency) shows through.
	Transparent bool
	// ShellIntegration is for local shell OSC 133 only; with Conn it must be false.
	ShellIntegration bool
	// CopyOnSelect copies pointer selections to the clipboard as they end.
	CopyOnSelect bool
	// Keybinds override MyGo's default terminal keybindings for matching keys.
	Keybinds []terminal.Keybind
	// OnKey sees a key before MyGo's keybinds and terminal encoding; returning
	// true consumes it.
	OnKey func(mods ui.Modifiers, key ui.Key) bool
	// OnTitle reports the program's title (OSC 0/2).
	OnTitle func(title string)
	// OnBell reports a BEL from the terminal program.
	OnBell func()
	// OnExit reports the connected PTY ending or disconnecting.
	OnExit func(code int)
	// OnResize reports the final grid size the terminal view is using.
	OnResize func(cols, rows int)
}

// Keybind aliases MyGo's terminal keybinding for callers configuring a block.
type Keybind = terminal.Keybind

// Action aliases MyGo's terminal keybinding action.
type Action = terminal.Action

// Terminal keybinding actions exposed by the pinned MyGo terminal plugin.
const (
	ActionNone        = terminal.ActionNone
	ActionCopy        = terminal.ActionCopy
	ActionPaste       = terminal.ActionPaste
	ActionSelectAll   = terminal.ActionSelectAll
	ActionClearScreen = terminal.ActionClearScreen
)

// Capabilities reports which terminal interactions the pinned MyGo terminal
// plugin exposes to native callers. Callers should gate UI on these flags
// instead of assuming browser-terminal APIs exist.
type Capabilities struct {
	// SelectionText is false: the pinned MyGo terminal keeps selection
	// inside its VT layer without an exported text accessor, so Selection
	// and HasSelection cannot report real state.
	SelectionText bool
	// CopySelection is false: copying a selection programmatically is not
	// exported. The plugin's own copy keybindings and context menu still work.
	CopySelection bool
	// ClipboardMenu reports the plugin's built-in right-click menu (Copy,
	// Paste, Select All, Clear) and default clipboard keybindings.
	ClipboardMenu bool
	// Paste reports whether Paste(text) forwards text through bracketed or
	// clipboard pasting to the connected PTY.
	Paste bool
	// Clear reports whether Clear() clears the scrollback and screen above
	// the cursor line (full-screen programs are left alone).
	Clear bool
	// CopyOnSelect reports whether CopyOnSelect/SetCopyOnSelect is available.
	CopyOnSelect bool
	// TrimTrailingWhitespace is false: copy happens inside the plugin with
	// no pre-copy text transform hook, so term:trimtrailingwhitespace cannot
	// be applied honestly yet.
	TrimTrailingWhitespace bool
}

// Block owns a MyGo native terminal attached to one wavesrv block.
type Block struct {
	mu   sync.Mutex
	term *terminal.Terminal
	conn *Conn
	opts BlockOptions
}

func normalizeCursorStyle(cursor CursorStyle) CursorStyle {
	switch cursor {
	case CursorBar, CursorUnderline:
		return cursor
	default:
		return CursorBlock
	}
}

func cloneFont(font Font) Font {
	font.Features = append([]string(nil), font.Features...)
	return font
}

func fontsEqual(a, b Font) bool {
	return a.Family == b.Family &&
		a.Size == b.Size &&
		a.Weight == b.Weight &&
		slices.Equal(a.Features, b.Features) &&
		a.CellWidth == b.CellWidth &&
		a.LineHeight == b.LineHeight &&
		a.Thicken == b.Thicken &&
		a.Antialiased == b.Antialiased
}

// NewBlock creates a terminal view wrapper around a Conn.
func NewBlock(opts BlockOptions) (*Block, error) {
	if opts.Conn == nil {
		return nil, errNilConn
	}
	opts.Font = cloneFont(opts.Font)
	opts.Cursor = normalizeCursorStyle(opts.Cursor)
	topts := terminal.Options{
		Conn:             opts.Conn,
		Font:             opts.Font,
		Theme:            opts.Theme,
		Transparent:      opts.Transparent,
		Cursor:           opts.Cursor,
		NoBlink:          !opts.CursorBlink,
		Scrollback:       opts.Scrollback,
		NoExitMessage:    opts.NoExitMessage,
		ShellIntegration: false,
		ResizeByConn:     false,
		Keybinds:         opts.Keybinds,
		OnKey:            opts.OnKey,
		OnTitle:          opts.OnTitle,
		OnBell:           opts.OnBell,
		OnExit:           opts.OnExit,
		OnResize:         opts.OnResize,
	}
	if opts.CopyOnSelect {
		topts.CopyOnSelect = terminal.CopyOnSelectClipboard
	}
	if opts.DisableInlineImages {
		// MyGo documents a negative ImageLimit as refusing images; the VT
		// library starts at a zero limit, so leaving it unset refuses them.
		topts.ImageLimit = -1
	}
	t, err := terminal.New(topts)
	if err != nil {
		return nil, err
	}
	return &Block{term: t, conn: opts.Conn, opts: opts}, nil
}

// Options returns the options the block was created with, including runtime
// font updates. The returned font owns its features slice.
func (b *Block) Options() BlockOptions {
	if b == nil {
		return BlockOptions{}
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	opts := b.opts
	opts.Font = cloneFont(opts.Font)
	return opts
}

// SetFont changes the terminal font in place, keeping the view, connection,
// PTY session and scrollback. It reports whether the font changed.
//
// Pinned MyGo exports no live cursor setter, so cursor shape and blink remain
// creation-time options applied by NewBlock.
func (b *Block) SetFont(font Font) bool {
	if b == nil {
		return false
	}
	font = cloneFont(font)
	b.mu.Lock()
	if b.term == nil || fontsEqual(b.opts.Font, font) {
		b.mu.Unlock()
		return false
	}
	b.opts.Font = font
	b.mu.Unlock()
	b.term.SetFont(cloneFont(font))
	return true
}

// SetTheme changes the terminal colors in place, keeping the view, connection,
// PTY session and scrollback. It reports whether the theme changed.
func (b *Block) SetTheme(theme *terminal.Theme) bool {
	if b == nil {
		return false
	}
	b.mu.Lock()
	if b.term == nil || b.opts.Theme == theme {
		b.mu.Unlock()
		return false
	}
	b.opts.Theme = theme
	b.mu.Unlock()
	b.term.SetTheme(theme, nil)
	return true
}

// View returns the native terminal element. It must be placed inside a
// MyGo view (Column/Row/Box) and sized by its caller.
func (b *Block) View() ui.Element {
	return terminal.View(b.term)
}

// Terminal exposes the underlying plugin terminal.
func (b *Block) Terminal() *terminal.Terminal {
	if b == nil {
		return nil
	}
	return b.term
}

// Conn exposes the wavesrv connection.
func (b *Block) Conn() *Conn { return b.conn }

// Capabilities reports the terminal interactions the pinned MyGo plugin
// supports. Unsupported browser-terminal APIs are reported false rather
// than faked.
func (b *Block) Capabilities() Capabilities {
	if b == nil {
		return Capabilities{}
	}
	return Capabilities{
		ClipboardMenu: true,
		Paste:         true,
		Clear:         true,
		CopyOnSelect:  true,
	}
}

// Selection returns the selected terminal text and whether a selection
// exists. The pinned MyGo terminal plugin exports no selection text accessor,
// so this honest wrapper reports false; Capabilities().SelectionText is false.
func (b *Block) Selection() (string, bool) { return "", false }

// HasSelection reports whether the terminal has a selection. The pinned MyGo
// terminal does not expose selection state, so this always returns false.
func (b *Block) HasSelection() bool { return false }

// CopySelection copies the current selection to the system clipboard and
// reports whether it copied. Programmatic copy is not exported by the pinned
// MyGo terminal; its default copy keybindings and built-in context menu copy
// with a focused view, so this returns false rather than faking success.
func (b *Block) CopySelection() bool { return false }

// Paste sends text through MyGo's terminal paste path. Programs that enable
// bracketed paste (mode 2004) receive it bracketed; mode 5522 clipboard
// readers are offered the text.
func (b *Block) Paste(text string) {
	if b == nil || b.term == nil || text == "" {
		return
	}
	b.term.Paste(text)
}

// Send writes raw input to the program as if typed (for example "\n" for
// Shift+Enter newline handling).
func (b *Block) Send(data []byte) {
	if b == nil || b.term == nil || len(data) == 0 {
		return
	}
	b.term.Send(data)
}

// Clear clears the scrollback and the screen above the cursor line, matching
// the plugin's clear action. It reports whether it cleared; full-screen
// programs are left alone.
func (b *Block) Clear() bool {
	if b == nil || b.term == nil {
		return false
	}
	return b.term.ClearScreen()
}

// SetCopyOnSelect toggles copy-on-select at runtime.
func (b *Block) SetCopyOnSelect(enabled bool) {
	if b == nil {
		return
	}
	b.mu.Lock()
	if b.term == nil || b.opts.CopyOnSelect == enabled {
		b.mu.Unlock()
		return
	}
	b.opts.CopyOnSelect = enabled
	b.mu.Unlock()
	if enabled {
		b.term.SetCopyOnSelect(terminal.CopyOnSelectClipboard)
		return
	}
	b.term.SetCopyOnSelect(terminal.CopyOnSelectNone)
}

// Close releases the terminal and connection.
func (b *Block) Close() error {
	var err error
	if b.term != nil {
		if terr := b.term.Close(); terr != nil {
			err = terr
		}
	}
	if b.conn != nil {
		if cerr := b.conn.Close(); cerr != nil && err == nil {
			err = cerr
		}
	}
	return err
}

var errNilConn = errString("term: nil Conn")

type errString string

func (e errString) Error() string { return string(e) }
