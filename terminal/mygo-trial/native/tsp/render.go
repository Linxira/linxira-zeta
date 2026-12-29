// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"strings"
	"sync"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/thinkfx"
)

// RenderOptions configures one native TSP surface.
//
// RenderOptions is a plain value: the host copies it into the renderer and
// updates callbacks as needed. All fields are optional; a nil Emit makes the
// surface read-only, and nil hooks fall back to safe no-ops (or ui.OpenURL for
// http/https/mailto links).
type RenderOptions struct {
	// Emit receives every user interaction as a wire-shaped Event.
	Emit func(Event)
	// Blobs holds the host's decoded content-addressed blobs for image/media.
	Blobs map[string]Blob
	// Features lists the hello features the host advertised ("annotate", …).
	Features []string
	// OnOpenURL opens a link destination in the shell's browser/pane. When
	// nil, safe http/https/mailto/file links fall back to ui.OpenURL.
	OnOpenURL func(string)
	// OpenWeb asks the shell to open a live web view for a `web` node. The
	// renderer itself never embeds a page inline; without this hook the card's
	// Open button calls OnOpenURL with the node's URL.
	OpenWeb func(node *Node)
	// OpenAnnotator asks the shell to open its native image annotator for a
	// drawable blob image when the host advertised the "annotate" feature.
	OpenAnnotator func(node *Node)
	// OpenImage asks the shell to open a full-size image viewer for a
	// thumbnail/zoom image node.
	OpenImage func(node *Node)
	// FocusID is the node id named by the wire `focus` op.
	FocusID string
	// Conversation marks an inline conversation surface (`zeta.session`).
	// Consecutive non-error tool cards in its `main` region are grouped under
	// a collapsible summary, as the TS renderer does.
	Conversation bool
	// Cell is the terminal's real cell size in CSS pixels, as reported in the
	// TSP hello/reply. Zero falls back to 8×16, the size the renderer assumed
	// before the shell forwarded real metrics; every `ch` and numeric `basis`
	// resolves through it.
	Cell CellSize
	// BaseDir roots relative markdown and `el` image paths (the pane's working
	// directory). Empty means the process working directory.
	BaseDir string
	// Locale selects the native message catalog for the renderer's own chrome.
	// Empty reads as English.
	Locale string
	// OnCopy receives copied Markdown/Mermaid source text for the shell's
	// clipboard. Nil hides copy actions.
	OnCopy func(string)
	// SurfaceKey forwards an editor/input key to the guest before the local
	// widget consumes it. It returns true when the guest took the key. The
	// shell sets it only while addressed surface input (zeta-input) is
	// negotiated, so Enter in the composer submits instead of inserting a
	// newline and Escape/Tab/app chords keep their guest meaning.
	SurfaceKey func(ui.KeyEvent) bool
	// ReduceMotion lands element-effect transitions and border scenes at
	// their target without continuous animation frames. The shell forwards
	// the terminal's reduced-motion preference (desktop or setting).
	ReduceMotion bool
	// AnsiColors is the active terminal theme's 16-color palette for ANSI
	// output (SGR 30-37/90-97, 38;5;n, 38;2;r;g;b, and backgrounds). Zero
	// falls back to theme.AnsiColors (light/dark adaptive).
	AnsiColors [16]s.Color
	// Background paints the TSP surface once, with the terminal theme's
	// pane transparency already applied. Zero falls back to the palette
	// background.
	Background s.Color
	// GlassMode is window:glass (off by default). Floating pickers, modals,
	// popovers, menus and scrims may use glass; cards, terminal content and
	// the open composer stay solid.
	GlassMode theme.GlassMode
}

// DocumentEqual compares two document snapshots by identity. The host
// publishes a new *Document on every revision, so pointer identity is the
// cheapest change key for reactive mounting.
func DocumentEqual(a, b *Document) bool { return a == b }

// NewDocumentSignal returns a signal holding doc for use with RenderLive and
// Renderer. The host replaces the pointer (through SetDocument or Signal.Set)
// whenever a new host revision arrives.
func NewDocumentSignal(doc *Document) *ui.Signal[*Document] {
	return ui.NewSignalFunc(doc, DocumentEqual)
}

// Render paints doc into the current MyGo parent: call it from a view body,
// a ui.Column().Children callback, ui.Dynamic, ui.Show or ui.For. It makes no
// wrapper element and never reads a signal, so it is safe to call directly
// from a view or from a Dynamic that rebuilds the subtree when the document
// changes.
//
// Typical shell usage in a fixed, one-shot view:
//
//	doc := ui.NewSignalFunc(initial, tsp.DocumentEqual)
//	ui.Column().Style(s.Grow(1)).Children(func() {
//	    ui.DynamicOn(doc.Get, func(d *tsp.Document) {
//	        if d != nil { tsp.Render(d, opts) }
//	    })
//	})
//
// Or keep a stateful tsp.Renderer and call r.Mount() from the view body.
func Render(doc *Document, opts RenderOptions) {
	if doc == nil {
		return
	}
	rc := newRenderContext(doc, opts, newLocalStore())
	rc.renderRoots()
}

// RenderRoot returns a styled column element holding the rendered document.
// Use it when the shell wants one self-contained element to place in a pane.
func RenderRoot(doc *Document, opts RenderOptions) ui.Element {
	return ui.Column().Style(surfaceStyle(surfaceBackground(opts))).Children(func() {
		Render(doc, opts)
	})
}

func surfaceBackground(opts RenderOptions) s.Color {
	if opts.Background.IsSet() {
		return opts.Background
	}
	return s.Palette.Background
}

// RenderLive renders a document held in a signal and remakes the subtree
// whenever the signal's pointer changes. Call it from a view body.
func RenderLive(doc *ui.Signal[*Document], opts RenderOptions) {
	if doc == nil {
		return
	}
	ui.DynamicOn(doc.Get, func(d *Document) {
		if d == nil {
			return
		}
		Render(d, opts)
	})
}

// Renderer is a reactive document renderer whose node-local UI state
// (disclosures, menu popups, fold expansion, picker drafts) survives document
// revisions. Create it once in the shell, publish new documents with
// SetDocument, and call Mount from a window view.
//
// Region documents render through one dynamic boundary per region (main, dock,
// side, layer). The host shares unchanged Node pointers between revisions, so
// typing rebuilds only the dock and popup layer instead of the whole
// transcript; this is what keeps long conversations and slash completion
// responsive and keeps existing controls alive across unrelated updates.
type Renderer struct {
	doc       *ui.Signal[*Document]
	opts      RenderOptions
	loc       *localStore
	shared    *renderShared
	lastFocus string

	layout   *ui.Signal[int]
	main     *ui.Signal[*Node]
	dock     *ui.Signal[*Node]
	side     *ui.Signal[*Node]
	layer    *ui.Signal[*Node]
	start    *ui.Signal[bool]
	focusGen *ui.Signal[int]
}

const (
	layoutDocument = 0
	layoutRegions  = 1
)

type layerRenderKey struct {
	layer *Node
	dock  *Node
}

type dockRenderKey struct {
	dock  *Node
	layer *Node
}

type renderShared struct {
	composer       ui.Element
	hasComposer    bool
	anchors        map[string]ui.Element
	completionOpen bool
	nodeIDs        map[string]bool
	composerPopups []*Node
	startScreen    bool

	// Thinking-effort element effects (Off by default). fxEnabled drives the
	// border padding and DrawOver; fxBorder/fxSliders hold the Animated values
	// across region rebuilds.
	fxEnabled *ui.Signal[bool]
	fxElement thinkfx.Element
	fxFrac    float32
	fxBorder  *thinkfx.Border
	fxSliders map[string]*thinkfx.SliderState
}

func newRenderShared() *renderShared {
	return &renderShared{
		anchors:   make(map[string]ui.Element),
		fxEnabled: ui.NewSignal(false),
	}
}

// NewRenderer makes a Renderer holding initial (which may be nil).
func NewRenderer(initial *Document, opts RenderOptions) *Renderer {
	r := &Renderer{
		doc:       NewDocumentSignal(nil),
		opts:      opts,
		loc:       newLocalStore(),
		shared:    newRenderShared(),
		lastFocus: opts.FocusID,
		layout:    ui.NewSignal(layoutDocument),
		main:      ui.NewSignal[*Node](nil),
		dock:      ui.NewSignal[*Node](nil),
		side:      ui.NewSignal[*Node](nil),
		layer:     ui.NewSignal[*Node](nil),
		start:     ui.NewSignal(false),
		focusGen:  ui.NewSignal(0),
	}
	r.SetDocument(initial)
	return r
}

// Document returns the signal the host updates; setting it to a new
// *Document repaints the mounted surface.
func (r *Renderer) Document() *ui.Signal[*Document] { return r.doc }

// SetDocument publishes a new document snapshot, updating only the regions
// whose shared Node pointer changed while keeping node-local UI state.
func (r *Renderer) SetDocument(doc *Document) {
	r.doc.Set(doc)
	r.loc.resetPopovers()
	if r.shared == nil {
		r.shared = newRenderShared()
	}
	r.shared.nodeIDs = documentNodeIDs(doc)
	r.shared.completionOpen = documentHasCompletion(doc)
	r.shared.syncThinkingFx(doc)
	if r.opts.FocusID != r.lastFocus {
		r.lastFocus = r.opts.FocusID
		r.focusGen.Set(r.focusGen.Peek() + 1)
	}
	main, dock, side, layer, ok := documentRegions(doc)
	if !ok {
		r.shared.composerPopups = nil
		r.shared.startScreen = false
		r.main.Set(nil)
		r.dock.Set(nil)
		r.side.Set(nil)
		r.layer.Set(nil)
		r.start.Set(false)
		r.layout.Set(layoutDocument)
		return
	}
	start := isWelcomeOnlyMain(main) && hasVisibleChildren(dock)
	r.shared.startScreen = start
	r.shared.composerPopups = composerPopupsFromLayer(layer)
	r.main.Set(main)
	r.dock.Set(dock)
	r.side.Set(side)
	r.layer.Set(layer)
	r.start.Set(start)
	r.layout.Set(layoutRegions)
}

// SetOptions replaces the callbacks and blob/feature tables used by the next
// build.
func (r *Renderer) SetOptions(opts RenderOptions) { r.opts = opts }

// Mount builds the renderer's root element. Elements are created when Mount's
// parent Children/view runs, as MyGo requires; the returned element follows
// r.Document() through ui.DynamicOn.
func (r *Renderer) Mount() ui.Element {
	return ui.Column().Style(surfaceStyle(surfaceBackground(r.opts))).Children(func() {
		r.render()
	})
}

// Render is Mount's inner builder; call it from a view body instead of Mount
// when the shell already owns the root column.
func (r *Renderer) Render() { r.render() }

func (r *Renderer) context() *renderContext {
	return newRenderContextShared(r.doc.Peek(), r.opts, r.loc, r.shared)
}

func (r *Renderer) render() {
	ui.DynamicOn(r.focusGen.Get, func(int) {
		ui.DynamicOn(r.layout.Get, func(layout int) {
			if layout == layoutRegions {
				r.renderRegionShell()
				return
			}
			ui.DynamicOn(r.doc.Get, func(doc *Document) {
				if doc == nil {
					return
				}
				rc := r.context()
				rc.renderRoots()
			})
		})
	})
}

// renderRegionShell keeps the outer surface structure alive and lets each
// region update on its own. The start screen centers the welcome and composer
// together; normal chat pins the composer under the scrollable transcript.
func (r *Renderer) renderRegionShell() {
	ui.DynamicOn(r.shared.fxEnabled.Get, func(enabled bool) {
		border := r.shared.borderForRoot(enabled)
		style := s.Of(regionRootStyle(), s.Background(surfaceBackground(r.opts)))
		if border != nil {
			style = s.Of(style, s.Padding(thinkfx.BorderPadTop, thinkfx.BorderPadSide, thinkfx.BorderPadBottom, thinkfx.BorderPadSide))
		}
		root := ui.Column().Style(style)
		if border != nil {
			root = root.DrawOver(func(p *ui.Painter, rect ui.Rect) {
				border.Draw(p, rect, p.Now(), r.opts.ReduceMotion || p.ReduceMotion())
			})
		}
		root.Children(func() {
			r.regionShellChildren()
		})
	})
}

// regionShellChildren builds the region layout inside the surface root.
func (r *Renderer) regionShellChildren() {
	ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Stretch),
		s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.Shrink(1),
		s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
	).Children(func() {
		ui.Column().Style(
			s.Direction(s.Vertical), s.Align(s.Stretch),
			s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.Shrink(1),
			s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
		).Children(func() {
			ui.DynamicOn(r.start.Get, func(start bool) {
				if start {
					r.context().startScreenView(func() {
						ui.DynamicOn(r.main.Get, func(main *Node) {
							if main == nil {
								return
							}
							r.context().startMainColumn(main, 0)
						})
						ui.DynamicOn(func() dockRenderKey {
							return dockRenderKey{dock: r.dock.Get()}
						}, func(key dockRenderKey) {
							if key.dock == nil {
								return
							}
							r.context().startDockColumn(key.dock, 0)
						})
					})
					return
				}
				ui.DynamicOn(r.main.Get, func(main *Node) {
					if main == nil {
						return
					}
					r.context().renderMainRegion(main, 0)
				})
				ui.DynamicOn(func() dockRenderKey {
					return dockRenderKey{dock: r.dock.Get()}
				}, func(key dockRenderKey) {
					if key.dock == nil {
						return
					}
					r.context().renderDockRegion(key.dock, 0)
				})
			})
		})
		ui.DynamicOn(r.side.Get, func(side *Node) {
			if side == nil {
				return
			}
			r.context().renderSideRegion(side, 0)
		})
	})
	// The layer is built last so it paints above the content it floats over.
	// Its key includes the dock: a rebuilt composer is a new anchor element,
	// so an open popover must reattach to the live one.
	ui.DynamicOn(func() layerRenderKey {
		return layerRenderKey{layer: r.layer.Get(), dock: r.dock.Get()}
	}, func(key layerRenderKey) {
		if key.layer == nil {
			return
		}
		r.context().renderLayerRegion(key.layer, 0)
	})
}

func documentRegions(doc *Document) (main, dock, side, layer *Node, ok bool) {
	if doc == nil || len(doc.Roots) == 0 {
		return nil, nil, nil, nil, false
	}
	return splitRegions(doc.Roots[0])
}

func documentNodeIDs(doc *Document) map[string]bool {
	if doc == nil {
		return map[string]bool{}
	}
	ids := make(map[string]bool, len(doc.Nodes))
	for id := range doc.Nodes {
		ids[id] = true
	}
	return ids
}

// documentHasCompletion reports whether a visible completion surface is open,
// so editor arrow keys can reach the guest's selection handler instead of
// being consumed by the local editor widget.
func documentHasCompletion(doc *Document) bool {
	if doc == nil {
		return false
	}
	var walk func(*Node) bool
	walk = func(n *Node) bool {
		if n == nil || nodeHidden(n) {
			return false
		}
		role := asString(n.Props["role"])
		if role == "zeta.autocomplete" || role == "zetacode.mention-picker" {
			return true
		}
		for _, child := range n.Children {
			if walk(child) {
				return true
			}
		}
		return false
	}
	for _, root := range doc.Roots {
		if walk(root) {
			return true
		}
	}
	return false
}

func surfaceStyle(background s.Color) s.Attr {
	return s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.MinHeight(s.Px(0)),
		s.Gap(spaceSM), s.Padding(spaceSM), s.Background(background),
	)
}

// ── Local UI state ──────────────────────────────────────────────────────────

type localStore struct {
	bools   map[string]*ui.Signal[bool]
	strings map[string]*ui.Signal[string]
	sizes   map[string]*ui.Signal[float32]
	editors map[string]*editorModelEntry
	scrolls map[string]*ui.ScrollState
	// images caches decoded markdown/el image sources across document
	// revisions, so a streaming reply does not re-read the same file for
	// every frame. The key is the base directory and URL; loads happen on
	// markdown's own goroutine, so the map is a sync.Map.
	images sync.Map
}

func newLocalStore() *localStore {
	return &localStore{}
}

func (l *localStore) Bool(key string, initial bool) *ui.Signal[bool] {
	if l == nil {
		return ui.NewSignal(initial)
	}
	if sig, ok := l.bools[key]; ok {
		return sig
	}
	if l.bools == nil {
		l.bools = make(map[string]*ui.Signal[bool])
	}
	sig := ui.NewSignal(initial)
	l.bools[key] = sig
	return sig
}

// resetPopovers reopens locally dismissed popovers when the guest publishes a
// new document revision; the guest's own document is authoritative.
func (l *localStore) resetPopovers() {
	if l == nil {
		return
	}
	for key, sig := range l.bools {
		if strings.HasPrefix(key, "popover-open:") && !sig.Peek() {
			sig.Set(true)
		}
	}
}

func (l *localStore) Size(key string, initial float32) *ui.Signal[float32] {
	if l == nil {
		return ui.NewSignal(initial)
	}
	if sig, ok := l.sizes[key]; ok {
		return sig
	}
	if l.sizes == nil {
		l.sizes = make(map[string]*ui.Signal[float32])
	}
	sig := ui.NewSignal(initial)
	l.sizes[key] = sig
	return sig
}

// scroll returns the persistent scroll position of one container.
func (l *localStore) scroll(key string) *ui.ScrollState {
	if l == nil {
		return nil
	}
	if l.scrolls == nil {
		l.scrolls = make(map[string]*ui.ScrollState)
	}
	if st, ok := l.scrolls[key]; ok {
		return st
	}
	st := ui.NewScrollState()
	l.scrolls[key] = st
	return st
}

func (l *localStore) String(key, initial string) *ui.Signal[string] {
	if l == nil {
		return ui.NewSignal(initial)
	}
	if sig, ok := l.strings[key]; ok {
		return sig
	}
	if l.strings == nil {
		l.strings = make(map[string]*ui.Signal[string])
	}
	sig := ui.NewSignal(initial)
	l.strings[key] = sig
	return sig
}

// editor returns the persistent editing model for one node id. The entry is
// empty until the first input/editor build initializes it.
func (l *localStore) editor(id string) *editorModelEntry {
	if l == nil {
		return &editorModelEntry{}
	}
	if l.editors == nil {
		l.editors = make(map[string]*editorModelEntry)
	}
	if entry, ok := l.editors[id]; ok {
		return entry
	}
	entry := &editorModelEntry{}
	l.editors[id] = entry
	return entry
}

// ── Render context ──────────────────────────────────────────────────────────

const maxRenderDepth = 256

type renderContext struct {
	doc      *Document
	opts     RenderOptions
	blobs    map[string]Blob
	features map[string]bool
	loc      *localStore
	// cellW/cellH are the terminal's real cell size in DIPs; ch extents,
	// numeric cell bases and the side rail resolve through them.
	cellW float32
	cellH float32
	// sideCells marks a subtree inside the surface's `side` region, where a
	// numeric basis counts terminal cells (including the one-cell divider).
	sideCells bool
	// clickDepth counts clickable ancestors while rendering: text inside a
	// clickable row/chip must let the press reach that control instead of
	// claiming it for text selection.
	clickDepth int
	// composerDepth counts composer-role ancestors while rendering, so an
	// editor inside zeta.editor/zeta.composer knows Enter/Tab belong to the
	// guest's submit/completion contract.
	composerDepth int
	// autocompleteDepth counts zeta.autocomplete/mention-picker ancestors so
	// list rows inside a completion popup activate on a single click.
	autocompleteDepth int
	// shared carries cross-region facts (composer element, node anchors,
	// completion visibility) for the renderer that owns the current tree.
	shared *renderShared
}

// defaultCellWidth and defaultCellHeight are the cell metrics the renderer
// assumed before the shell forwarded the terminal's real size.
const (
	defaultCellWidth  = 8
	defaultCellHeight = 16
)

func newRenderContext(doc *Document, opts RenderOptions, loc *localStore) *renderContext {
	shared := newRenderShared()
	shared.nodeIDs = documentNodeIDs(doc)
	shared.completionOpen = documentHasCompletion(doc)
	return newRenderContextShared(doc, opts, loc, shared)
}

func newRenderContextShared(doc *Document, opts RenderOptions, loc *localStore, shared *renderShared) *renderContext {
	if loc == nil {
		loc = newLocalStore()
	}
	if shared == nil {
		shared = newRenderShared()
	}
	shared.syncThinkingFx(doc)
	feats := make(map[string]bool, len(opts.Features))
	for _, f := range opts.Features {
		feats[f] = true
	}
	cellW, cellH := float32(defaultCellWidth), float32(defaultCellHeight)
	if opts.Cell.W > 0 && opts.Cell.H > 0 {
		if w, h := float32(opts.Cell.W), float32(opts.Cell.H); w > 0 && h > 0 {
			cellW, cellH = w, h
		}
	}
	return &renderContext{
		doc:      doc,
		opts:     opts,
		blobs:    opts.Blobs,
		features: feats,
		loc:      loc,
		shared:   shared,
		cellW:    cellW,
		cellH:    cellH,
	}
}

func (rc *renderContext) renderRoots() {
	for _, root := range rc.doc.Roots {
		rc.node(root, 0)
	}
}

func (rc *renderContext) node(n *Node, depth int) {
	if n == nil {
		return
	}
	if props := n.Props; props != nil {
		if hidden, ok := asBool(props["hidden"]); ok && hidden {
			return
		}
	}
	if depth > maxRenderDepth {
		rc.unknown(n, depth)
		return
	}
	if clickActionOf(n.Props) != "" || actionProp(n.Props, "dblclick") != "" {
		rc.clickDepth++
		defer func() { rc.clickDepth-- }()
	}
	switch n.Kind {
	// Layout and containers
	case "col":
		rc.colView(n, depth)
	case "row":
		rc.rowView(n, depth)
	case "card":
		rc.cardView(n, depth)
	case "section":
		rc.sectionView(n, depth)
	case "rule":
		rc.ruleView(n)
	case "spacer":
		rc.spacerView(n)
	case "split":
		rc.splitView(n, depth)
	case "scroll":
		rc.scrollView(n, depth)
	case "carousel":
		rc.carouselView(n, depth)
	case "status":
		rc.statusView(n, depth)
	case "block":
		rc.blockView(n, depth)
	case "empty":
		rc.emptyView(n, depth)
	case "message":
		rc.messageView(n, depth)
	case "overlay":
		rc.overlayView(n, depth)
	case "toast":
		rc.toastView(n)
	case "list":
		rc.listView(n, depth)
	case "item":
		rc.itemView(n, depth)
	case "tabs":
		rc.tabsView(n)
	case "table":
		rc.tableView(n)
	case "tree":
		rc.treeView(n)
	case "buttons":
		rc.buttonsView(n, depth)
	case "menu":
		rc.menuView(n)
	case "menubar":
		rc.menubarView(n, depth)
	case "nav":
		rc.navView(n, depth)
	case "breadcrumb":
		rc.breadcrumbView(n)
	case "pager":
		rc.pagerView(n, depth)
	case "calendar":
		rc.calendarView(n)
	case "date":
		rc.dateView(n)
	case "el":
		rc.elView(n, depth)

	// Text and data
	case "text":
		rc.textView(n)
	case "md":
		rc.mdView(n)
	case "doc":
		rc.docView(n)
	case "code":
		rc.codeView(n)
	case "diff":
		rc.diffView(n)
	case "ansi":
		rc.ansiView(n)
	case "rows":
		rc.rowsView(n)
	case "math":
		rc.mathView(n)
	case "kv":
		rc.kvView(n, depth)
	case "stats":
		rc.kvView(n, depth)
	case "json":
		rc.jsonView(n)
	case "trace":
		rc.traceView(n, depth)
	case "stacktrace":
		rc.stacktraceView(n)
	case "attachment":
		rc.attachmentView(n)
	case "seg":
		rc.segView(n)
	case "badge":
		rc.badgeView(n)
	case "kbd":
		rc.kbdView(n)
	case "icon":
		rc.iconView(n)
	case "shell":
		rc.shellView(n)

	// Media, indicators and composite
	case "image":
		rc.imageView(n)
	case "media":
		rc.mediaView(n)
	case "web":
		rc.webView(n)
	case "spinner":
		rc.spinnerView(n)
	case "shimmer":
		rc.shimmerView(n)
	case "skeleton":
		rc.skeletonView(n)
	case "elapsed":
		rc.elapsedView(n)
	case "progress":
		rc.progressView(n)
	case "rate":
		rc.rateView(n)
	case "meter":
		rc.meterView(n)
	case "slider":
		rc.sliderView(n)
	case "effort":
		rc.effortView(n)
	case "chart":
		rc.chartView(n)
	case "tool":
		rc.toolView(n, depth)
	case "checklist":
		rc.checklistView(n)
	case "agent":
		rc.agentView(n, depth)
	case "avatar":
		rc.avatarView(n)
	case "avatars":
		rc.avatarsView(n)

	// Inputs and actions
	case "editor":
		rc.editorView(n)
	case "input":
		rc.inputView(n)
	case "field":
		rc.fieldView(n)
	case "otp":
		rc.otpView(n)
	case "button":
		rc.buttonView(n)
	case "switch":
		rc.switchView(n)
	case "select":
		rc.selectView(n, depth)
	case "picker":
		rc.pickerView(n, depth)
	case "prefs":
		rc.prefsView(n)
	case "suggestions":
		rc.suggestionsView(n)
	case "questions":
		rc.questionsView(n)

	default:
		rc.unknown(n, depth)
	}
}

// children renders n.Children into the current parent.
func (rc *renderContext) children(n *Node, depth int) {
	for _, child := range n.Children {
		rc.node(child, depth+1)
	}
}

// unknown renders a forward-compatible fallback for a kind this renderer does
// not know, showing a readable payload when one exists.
func (rc *renderContext) unknown(n *Node, depth int) {
	detail := ""
	for _, key := range []string{"text", "alt", "path", "url", "label"} {
		if s := asString(n.Props[key]); s != "" {
			detail = s
			break
		}
	}
	if detail == "" {
		if v, ok := n.Props["value"]; ok && v != nil {
			detail = jsonPreview(v)
		}
	}
	if len(detail) > 4000 {
		detail = detail[:4000]
	}
	ui.Column().Style(
		s.Padding(spaceSM), s.Gap(spaceXS), s.Radius(radiusMD),
		s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(s.Palette.Border), s.BorderStyle(s.Dashed),
	).Children(func() {
		ui.Text(fmt.Sprintf("Unsupported content: %s", n.Kind)).Style(mutedTextStyle)
		if detail != "" {
			ui.Text(detail).Style(monoSmallStyle)
		}
		rc.children(n, depth)
	})
}

// ── Event helpers ───────────────────────────────────────────────────────────

func (rc *renderContext) emit(ev Event) {
	if rc.opts.Emit != nil {
		rc.opts.Emit(ev)
	}
}

func (rc *renderContext) emitAction(n *Node, act string) {
	rc.emitActionChecked(n, act, "", nil)
}

func (rc *renderContext) emitActionValue(n *Node, act, value string) {
	rc.emitActionChecked(n, act, value, nil)
}

func (rc *renderContext) emitActionChecked(n *Node, act, value string, checked *bool) {
	if act == "" {
		act = "click"
	}
	mods := wireMods()
	fields := map[string]any{"id": n.ID, "act": act}
	if value != "" {
		fields["value"] = value
	}
	if checked != nil {
		fields["checked"] = *checked
	}
	if len(mods) > 0 {
		fields["mods"] = mods
	}
	rc.emit(Event{
		Ev:      "action",
		ID:      n.ID,
		Act:     act,
		Value:   valueOrNil(value),
		Checked: checked,
		Mods:    mods,
		Fields:  fields,
	})
}

func valueOrNil(v string) any {
	if v == "" {
		return nil
	}
	return v
}

func (rc *renderContext) emitSelect(n *Node, item string) {
	rc.emit(Event{Ev: "select", ID: n.ID, Item: item, Fields: map[string]any{"id": n.ID, "item": item}})
}

func (rc *renderContext) emitActivate(n *Node, item string) {
	rc.emit(Event{Ev: "activate", ID: n.ID, Item: item, Fields: map[string]any{"id": n.ID, "item": item}})
}

func (rc *renderContext) emitToggleOpen(n *Node, open bool, item string) {
	fields := map[string]any{"id": n.ID, "open": open}
	if item != "" {
		fields["item"] = item
	}
	rc.emit(Event{Ev: "toggle", ID: n.ID, Item: item, Fields: fields})
}

func (rc *renderContext) emitToggleCollapsed(n *Node, collapsed bool) {
	rc.emit(Event{Ev: "toggle", ID: n.ID, Fields: map[string]any{"id": n.ID, "collapsed": collapsed}})
}

func (rc *renderContext) emitChange(n *Node, item string, value any) {
	fields := map[string]any{"id": n.ID, "value": value}
	if item != "" {
		fields["item"] = item
	}
	rc.emit(Event{Ev: "change", ID: n.ID, Item: item, Value: value, Fields: fields})
}

func (rc *renderContext) emitFocus(n *Node) {
	rc.emit(Event{Ev: "focus", ID: n.ID, Fields: map[string]any{"id": n.ID}})
}

// emitEditorEvents reports the minimal range `edit`, the local `editor` state
// and the full-value `change` for one editor model transition.
func (rc *renderContext) emitEditorEvents(n *Node, before, after editorTextState, baseText *string) {
	for _, ev := range buildEditorTransitionEvents(n, before, after, baseText) {
		rc.emit(ev)
	}
}

func anchorPtr(has bool, anchor int) *int {
	if !has {
		return nil
	}
	a := anchor
	return &a
}

func (rc *renderContext) emitPaste(n *Node, text string, cursor, anchor int, hasSelection bool) {
	f := map[string]any{"id": n.ID, "text": text}
	if cursor >= 0 {
		f["cursor"] = cursor
	}
	if hasSelection {
		f["anchor"] = anchor
	}
	rc.emit(Event{Ev: "paste", ID: n.ID, Text: text, Cursor: ptrInt(cursor), Anchor: anchorPtr(hasSelection, anchor), Fields: f})
}

func ptrInt(v int) *int {
	if v < 0 {
		return nil
	}
	return &v
}

// ── Shared interaction wrappers ─────────────────────────────────────────────

// applyNodeMeta applies the common aria/title/tooltip and click/dblclick
// actions to an element. noClick skips actions.click for kinds that own their
// primary gesture.
func (rc *renderContext) applyNodeMeta(n *Node, el ui.Element, label string, allowClick bool) ui.Element {
	props := n.Props
	aria := label
	if label != "" {
		if a := firstString(props["aria"]); a != "" {
			aria = a
		}
	} else if allowClick {
		aria = firstString(props["aria"])
		if aria == "" && clickActionOf(props) != "" {
			aria = firstString(props["title"], "action")
		}
	}
	if aria != "" {
		el = el.Label(aria)
	}
	if title := asString(props["title"]); title != "" {
		el = el.Tooltip(title)
	}
	if allowClick {
		if act := clickActionOf(props); act != "" {
			el = el.Focusable().OnClick(func() {
				rc.emitAction(n, act)
			}).Style(s.Hover(s.Background(s.Palette.SurfaceHover)), controlMotion)
		}
		if dbl := actionProp(props, "dblclick"); dbl != "" {
			el = el.OnPointer(func(ev ui.PointerEvent) {
				if ev.Kind == ui.PointerPress && ev.Button == 0 && ev.Clicks == 2 {
					rc.emitAction(n, dbl)
				}
			})
		}
	}
	if menu := asArray(asRecord(props["actions"])["menu"]); len(menu) > 0 {
		el = el.ContextMenu(func(m *ui.Menu) {
			rc.fillContextMenu(n, m, menu)
		})
	}
	if n != nil && n.ID != "" && rc.shared != nil {
		if rc.shared.anchors == nil {
			rc.shared.anchors = make(map[string]ui.Element)
		}
		rc.shared.anchors[n.ID] = el
	}
	return el
}

func (rc *renderContext) fillContextMenu(n *Node, m *ui.Menu, entries []any) {
	for _, raw := range entries {
		switch e := raw.(type) {
		case string:
			if e == "-" {
				m.Separator()
				continue
			}
			label := e
			m.Item(label).OnClick(func() { rc.emitAction(n, label) })
		default:
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			if asString(rec["header"]) == "-" {
				m.Separator()
				continue
			}
			label := propString(rec, "label", "id")
			if label == "" {
				continue
			}
			item := m.Item(label)
			if id := propString(rec, "id", "label"); id != "" {
				item.OnClick(func() { rc.emitAction(n, id) })
			}
			if disabled, ok := asBool(rec["disabled"]); ok && disabled {
				item.Disabled(true)
			} else if reason := asString(rec["disabled"]); reason != "" {
				item.Disabled(true)
				item.Tooltip(reason)
			}
			if danger, ok := asBool(rec["danger"]); ok && danger {
				item.Danger()
			}
			if checked, ok := asBool(rec["checked"]); ok {
				item.Checked(checked)
			}
		}
	}
}

func (rc *renderContext) openURL(raw string) {
	url := safeHref(raw)
	if url == "" {
		return
	}
	if rc.opts.OnOpenURL != nil {
		rc.opts.OnOpenURL(url)
		return
	}
	if c := ui.Current(); c != nil {
		c.OpenURL(url)
	}
}

// linkText renders a clickable link-like text that routes through the host
// hook instead of opening the OS browser directly.
func (rc *renderContext) linkText(label, url string, base s.Attr) ui.Element {
	safe := safeHref(url)
	el := ui.Text(label).Style(base)
	if safe == "" {
		return el
	}
	return el.Style(s.TextColor(s.Palette.Accent), s.Underline(true), s.Cursor(s.CursorPointer)).
		OnClick(func() { rc.openURL(safe) })
}

// richText renders a TspText (plain string or span array) natively.
func (rc *renderContext) richText(v any, base s.Attr) ui.Element {
	segs, plain := normalizeText(v)
	if len(segs) == 0 {
		return ui.Text("").Style(base)
	}
	if plain && len(segs) == 1 {
		if base == (s.Attr{}) {
			return ui.Text(segs[0].Text)
		}
		return ui.Text(segs[0].Text).Style(base)
	}
	el := ui.RichText(func() {
		for _, sp := range segs {
			style := spanAttr(sp.Style)
			text := sp.Text
			if sp.FX == "shimmer" {
				style = s.Of(style, s.TextColor(s.Palette.TextMuted))
			} else if sp.FX == "pulse" {
				style = s.Of(style, s.TextColor(s.Palette.Accent))
			}
			href := safeHref(sp.Href)
			if href != "" {
				el := ui.Text(text).Style(style, s.TextColor(s.Palette.Accent), s.Underline(true), s.Cursor(s.CursorPointer))
				el.OnClick(func() { rc.openURL(href) })
				continue
			}
			if style == (s.Attr{}) {
				ui.Text(text)
			} else {
				ui.Text(text).Style(style)
			}
		}
	})
	if base != (s.Attr{}) {
		el.Style(base)
	}
	return el
}

// richTextString renders plain text from a TspText with optional fallback.
func (rc *renderContext) textOr(v any, fallback string, base s.Attr) ui.Element {
	if v == nil || plainText(v) == "" {
		return ui.Text(fallback).Style(base)
	}
	return rc.richText(v, base)
}

// styleFor returns a style bundle combining base with common layout props
// from the node, resolving cell extents at the renderer's real cell size.
func (rc *renderContext) styleFor(n *Node, base s.Attr) s.Attr {
	if n == nil {
		return base
	}
	return rc.withCommonStyle(n.Props, base)
}

// childText extracts a node's inline text props, if any.
func nodeText(n *Node) any {
	if n == nil {
		return nil
	}
	return textProp(n.Props, "text", "label", "value")
}

// ensure strings import is used in some build tags/tests.
var _ = strings.TrimSpace
