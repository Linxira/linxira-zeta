// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"math"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/thinkfx"
)

// Surface regions. A guest document describes its screen as region columns
// (`main`, `dock`, `side`, `layer`) that are children of the surface root.
// Stacking them as plain flow makes a long transcript grow the surface and
// push the composer below the pane, and parks inline overlays at the bottom
// edge, so the regions are laid out as a surface: `main` scrolls in the room
// the pinned `dock` leaves, `side` is a fixed rail, and `layer` floats.
const (
	regionMain  = "main"
	regionDock  = "dock"
	regionSide  = "side"
	regionLayer = "layer"

	// welcomeMaxWidth is the readable measure of the start screen's welcome
	// hero; longer pane widths keep the hero centered instead of stretching.
	welcomeMaxWidth = 880
	// dockMaxWidth is the chat column width of the pinned dock, matching the
	// frontend conversation measure while staying safe on narrow panes.
	dockMaxWidth = 736
	// conversationMaxWidth is the transcript column measure used by the web
	// TSP renderer (`--tsp-conversation-width`), keeping wide panes readable
	// instead of stretching messages edge to edge.
	conversationMaxWidth = 760
)

// nodeHidden reports whether n is absent from the rendered tree.
func nodeHidden(n *Node) bool {
	if n == nil {
		return true
	}
	hidden, ok := asBool(n.Props["hidden"])
	return ok && hidden
}

// visibleChildren returns n's non-nil, visible children.
func visibleChildren(n *Node) []*Node {
	if n == nil || len(n.Children) == 0 {
		return nil
	}
	out := make([]*Node, 0, len(n.Children))
	for _, child := range n.Children {
		if !nodeHidden(child) {
			out = append(out, child)
		}
	}
	return out
}

// hasVisibleChildren reports whether n renders at least one visible child.
func hasVisibleChildren(n *Node) bool {
	return len(visibleChildren(n)) > 0
}

// isWelcomeOnlyMain reports whether the conversation's main region holds no
// real transcript content: it is empty, or only the welcome hero (possibly
// through the older welcome block wrapper) and spacers.
func isWelcomeOnlyMain(main *Node) bool {
	if main == nil {
		return true
	}
	hasContent := false
	var visit func(*Node) bool
	visit = func(n *Node) bool {
		if nodeHidden(n) {
			return true
		}
		if n.Kind == "spacer" {
			return true
		}
		if n.Kind == "card" && asString(n.Props["role"]) == "zeta.welcome" {
			return true
		}
		switch n.Kind {
		case "col", "row", "block":
			for _, child := range n.Children {
				if !visit(child) {
					return false
				}
			}
			if len(n.Children) == 0 && plainText(nodeText(n)) != "" {
				return false
			}
			return true
		}
		return false
	}
	for _, child := range main.Children {
		if !visit(child) {
			hasContent = true
			break
		}
	}
	return !hasContent
}

// isRegionID reports whether an id names a surface region column.
func isRegionID(id string) bool {
	return id == regionMain || id == regionDock || id == regionSide || id == regionLayer
}

// splitRegions separates a region root's children into the regions it holds.
// It reports false when they are not a region set, so an ordinary document
// keeps the flat rendering it had.
func splitRegions(n *Node) (main, dock, side, layer *Node, ok bool) {
	if n == nil || len(n.Children) == 0 {
		return nil, nil, nil, nil, false
	}
	count := 0
	for _, child := range n.Children {
		if child == nil || !isRegionID(child.ID) {
			continue
		}
		count++
		switch child.ID {
		case regionMain:
			main = child
		case regionDock:
			dock = child
		case regionSide:
			// The reconciler always emits a side column, even when the guest
			// has no rail; an empty (or hidden-only) rail must not reserve
			// width next to the transcript.
			if hasVisibleChildren(child) {
				side = child
			} else {
				side = nil
			}
		case regionLayer:
			layer = child
		}
	}
	// A real surface root holds several regions (`main` with its `dock` and
	// often a `layer`); one lone child named `main` is an ordinary page node,
	// so at least two regions are required to take over the layout.
	ok = count >= 2
	return main, dock, side, layer, ok
}

// renderRegionRoot lays out a surface root that holds regions: the scrollable
// main region above the pinned dock, an optional fixed side rail, and the
// layer floating over them. The surface fills its parent and clips, so no
// region can grow it or scroll the outer shell. A new conversation centers the
// welcome hero and composer together instead of pinning the composer to the
// bottom edge.
func (rc *renderContext) renderRegionRoot(n *Node, depth int, main, dock, side, layer *Node) {
	start := isWelcomeOnlyMain(main) && hasVisibleChildren(dock)
	if rc.shared != nil {
		rc.shared.startScreen = start
		rc.prepareLayer(layer)
	}
	style := s.Of(regionRootStyle(), s.Background(surfaceBackground(rc.opts)))
	var border *thinkfx.Border
	if rc.shared != nil && rc.shared.fxEnabled.Peek() {
		border = rc.shared.borderForRoot(true)
		if border != nil {
			style = s.Of(style, s.Padding(thinkfx.BorderPadTop, thinkfx.BorderPadSide, thinkfx.BorderPadBottom, thinkfx.BorderPadSide))
		}
	}
	root := ui.Column().Style(style)
	if border != nil {
		root = root.DrawOver(func(p *ui.Painter, rect ui.Rect) {
			border.Draw(p, rect, p.Now(), rc.opts.ReduceMotion || p.ReduceMotion())
		})
	}
	root.Children(func() {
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
				if start {
					rc.renderStartScreen(main, dock, depth)
					return
				}
				rc.renderMainRegion(main, depth)
				rc.renderDockRegion(dock, depth)
			})
			rc.renderSideRegion(side, depth)
		})
		// The layer is built last so it paints above the content it floats over.
		rc.renderLayerRegion(layer, depth)
	})
}

// renderStartScreen centers the new-conversation hero and composer as one
// stack, matching the TUI first screen and upstream's TSP start surface.
func (rc *renderContext) renderStartScreen(main, dock *Node, depth int) {
	rc.startScreenView(func() {
		rc.startMainColumn(main, depth)
		rc.startDockColumn(dock, depth)
	})
}

// startScreenView builds the centered scroll frame. build runs inside the
// centered column, so the reactive renderer can give the welcome hero and the
// composer independent dynamic boundaries (typing does not rebuild the hero).
func (rc *renderContext) startScreenView(build func()) ui.Element {
	state := rc.loc.scroll("surface:main")
	view := ui.ScrollView().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Grow(1), s.Basis(s.Px(0)), s.Shrink(1), s.Width(s.Fill),
		s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
	)
	if state != nil {
		view = view.TrackScroll(state)
	}
	view.Children(func() {
		ui.Column().Style(
			s.Direction(s.Vertical), s.Align(s.Center), s.Justify(s.Center),
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Fill),
			s.Padding(spaceMD), s.Gap(spaceLG),
		).Children(build)
	})
	return view
}

func (rc *renderContext) startMainColumn(main *Node, depth int) {
	if main == nil {
		return
	}
	gap := gapValue(nodeGapProps(main), spaceSM)
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Center),
		s.Width(s.Fill), s.MaxWidth(s.Px(welcomeMaxWidth)), s.MinWidth(s.Px(0)),
		s.Gap(gap),
	).Children(func() {
		rc.regionChildren(main, depth+1)
	})
}

func (rc *renderContext) startDockColumn(dock *Node, depth int) {
	if dock == nil {
		return
	}
	gap := gapValue(nodeGapProps(dock), spaceNone)
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Width(s.Fill), s.MaxWidth(s.Px(dockMaxWidth)), s.MinWidth(s.Px(0)),
		s.Gap(gap),
	).Children(func() {
		rc.regionChildren(dock, depth+1)
	})
}

func nodeGapProps(n *Node) map[string]any {
	if n == nil {
		return nil
	}
	return n.Props
}

// renderMainRegion scrolls the transcript in the room the dock leaves. The
// scroll position lives in the renderer's local store, so a scrolled
// transcript stays where the reader left it while the guest streams.
func (rc *renderContext) renderMainRegion(main *Node, depth int) {
	if main == nil {
		return
	}
	state := rc.loc.scroll("surface:main")
	view := ui.ScrollView().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Grow(1), s.Basis(s.Px(0)), s.Shrink(1), s.Width(s.Fill),
		s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
	)
	if state != nil {
		view = view.TrackScroll(state)
	}
	centered := isWelcomeOnlyMain(main)
	gap := gapValue(main.Props["gap"], spaceSM)
	view.Children(func() {
		if centered {
			// A new conversation has no transcript yet: center the welcome
			// hero in the main area instead of pinning it to the top. MinHeight
			// Fill keeps it centered in the viewport while still allowing the
			// hero to scroll when a pane is shorter than it.
			ui.Column().Style(
				s.Direction(s.Vertical), s.Align(s.Center), s.Justify(s.Center),
				s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Fill),
				s.Padding(spaceMD), s.Gap(gap),
			).Children(func() {
				ui.Column().Style(
					s.Direction(s.Vertical), s.Align(s.Center),
					s.Width(s.Fill), s.MaxWidth(s.Px(welcomeMaxWidth)), s.MinWidth(s.Px(0)),
					s.Gap(gap),
				).Children(func() {
					rc.regionChildren(main, depth+1)
				})
			})
			return
		}
		// The inner column takes no grow: inside a scroll view it would
		// stretch to the scrollport and hide the overflow it must show.
		// Center it at the same readable measure as the web renderer so a
		// wide pane does not stretch messages edge to edge.
		ui.Column().Style(
			s.Direction(s.Vertical), s.Align(s.Center), s.Width(s.Fill), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(
				s.Direction(s.Vertical), s.Align(s.Stretch), s.Width(s.Fill),
				s.MaxWidth(s.Px(conversationMaxWidth)), s.MinWidth(s.Px(0)),
				s.Gap(gap),
			).Children(func() {
				rc.regionChildren(main, depth+1)
			})
		})
	})
	if state != nil && !centered {
		stickScrollToEnd(state)
	}
}

// stickScrollToEnd shows the end of a scroll view that was already at (or
// within a row of) its end, as a chat follows new output, and leaves a
// transcript the reader scrolled up where it is.
func stickScrollToEnd(state *ui.ScrollState) {
	atEnd := state.MaxY() <= 0 || state.Y() >= state.MaxY()-1
	if !atEnd {
		return
	}
	if _, y, moving := state.Target(); moving && y >= math.MaxFloat32/2 {
		return
	}
	state.ScrollTo(0, math.MaxFloat32)
}

// renderDockRegion pins the dock under the main region: the composer and the
// status rows stay on screen whatever the transcript does.
func (rc *renderContext) renderDockRegion(dock *Node, depth int) {
	if dock == nil || !hasVisibleChildren(dock) {
		return
	}
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Center), s.Width(s.Fill),
		s.NoShrink(true), s.MinWidth(s.Px(0)),
	).Children(func() {
		ui.Column().Style(
			s.Direction(s.Vertical), s.Align(s.Stretch),
			s.Width(s.Fill), s.MaxWidth(s.Px(dockMaxWidth)), s.MinWidth(s.Px(0)),
			s.Gap(gapValue(dock.Props["gap"], spaceNone)),
		).Children(func() {
			rc.regionChildren(dock, depth+1)
		})
	})
}

// sideMaxWidthPercent caps the hosted side rail at the share of the pane the
// TS renderer allows (42vw), so a wide rail never eats the transcript.
const sideMaxWidthPercent = 42

// renderSideRegion draws the fixed right rail a guest asked for.
func (rc *renderContext) renderSideRegion(side *Node, depth int) {
	if side == nil || !hasVisibleChildren(side) {
		return
	}
	width := float32(280)
	if px, ok := rc.regionExtentPx(side.Props["width"]); ok {
		width = px
	} else if cells := sideRailCells(side); cells > 0 {
		// The rail asks in terminal cells (`basis: 36` on the rail inside the
		// region). Resolve it at the renderer's real cell width and add the
		// 1px edge border the region itself draws: a 36-column rail in a 9px
		// cell is 324px + 1px, exactly the room its inner rail fills, so the
		// last column is never clipped by the border.
		width = rc.cells(float64(cells)) + 1
	}
	prevCells := rc.sideCells
	rc.sideCells = true
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Width(width), s.MaxWidth(s.Percent(sideMaxWidthPercent)),
		s.NoShrink(true), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
		s.Background(s.Palette.Surface),
		s.BorderWidth(0, 0, 0, 1), s.BorderColor(s.Palette.Border),
	).Children(func() {
		rc.regionChildren(side, depth+1)
	})
	rc.sideCells = prevCells
}

// sideRailCells is the first numeric rail extent in a side region, in terminal
// cells. The guest puts `basis: 36` on the rail node it nests in the region,
// not on the region itself.
func sideRailCells(n *Node) int {
	if n == nil {
		return 0
	}
	if cells, ok := asNumber(n.Props["basis"]); ok && cells > 0 {
		return int(cells)
	}
	for _, child := range n.Children {
		if cells := sideRailCells(child); cells > 0 {
			return cells
		}
	}
	return 0
}

// renderLayerRegion floats the layer's children above the surface: a modal
// child centres over a backdrop, an anchored child attaches to its target
// (composer, caret or named node), and everything else centres.
func (rc *renderContext) renderLayerRegion(layer *Node, depth int) {
	if layer == nil || len(layer.Children) == 0 {
		return
	}
	visible := make([]*Node, 0, len(layer.Children))
	for _, child := range layer.Children {
		if nodeHidden(child) || isComposerPopup(child) {
			continue
		}
		visible = append(visible, child)
	}
	if len(visible) == 0 {
		return
	}
	// The layer is a local absolute child of the surface root, clipped by the
	// root's Overflow(Clip). MyGo's ui.Overlay/Dialog layers attach to the
	// window root and would cover the Terminal tab bar and right rail. The
	// container itself passes the pointer through so hidden or empty layer
	// space never swallows clicks meant for the main surface.
	ui.Column().Style(
		s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
		s.Direction(s.Vertical), s.Align(s.Stretch),
	).PassThrough(true).Children(func() {
		for _, child := range visible {
			rc.layerChild(child, depth+1)
		}
	})
}

// regionChildren renders a region's children with the conversation grouping
// the inline `main` column gets, so a region document keeps collapsed tool
// runs.
func (rc *renderContext) regionChildren(n *Node, depth int) {
	if rc.opts.Conversation && n.ID == regionMain {
		rc.conversationChildren(n, depth)
		return
	}
	rc.children(n, depth)
}

// regionRootStyle bounds the surface to the room its parent gives it: the
// percentage height keeps it from measuring as its content under an
// auto-height wrapper, and the clip keeps a region from scrolling the shell.
func regionRootStyle() s.Attr {
	return s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Position(s.Relative),
		s.Width(s.Fill), s.Height(s.Percent(100)), s.MaxHeight(s.Fill),
		s.Grow(1), s.Shrink(1),
		s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
	)
}

// regionExtentPx resolves a region extent to DIPs for a fixed rail: a number
// is DIPs, and "240px"/"18ch"/"9rem" parse as the renderer's extents do,
// with `ch` resolved at the terminal's real cell width. Percentages have no
// base in a fixed rail and are ignored.
func (rc *renderContext) regionExtentPx(v any) (float32, bool) {
	if f, ok := asNumber(v); ok && f > 0 {
		return float32(f), true
	}
	str, ok := v.(string)
	if !ok {
		return 0, false
	}
	str = strings.TrimSpace(str)
	if str == "" || strings.HasSuffix(str, "%") {
		return 0, false
	}
	if l, ok := parseExtentWithCell(str, rc.cellW); ok {
		if px, ok := l.Resolve(0); ok && px > 0 {
			return px, true
		}
	}
	return 0, false
}

// layerChild floats one non-composer layer child inside the local layer.
// Pickers own their full sheet (modal/screen); overlays use the local modal
// panel; any other child centres as a quiet panel.
func (rc *renderContext) layerChild(n *Node, depth int) {
	if n == nil || nodeHidden(n) || isComposerPopup(n) {
		return
	}
	switch n.Kind {
	case "picker":
		rc.pickerModalView(n, depth)
		return
	case "overlay":
		rc.overlayLayerView(n, depth)
		return
	}
	width := rc.layerPanelWidth(n)
	anchor := layerAnchorName(n.Props["anchor"])
	align := s.Center
	switch anchor {
	case "top":
		align = s.Start
	case "bottom":
		align = s.End
	}
	modal := asBoolOr(n.Props["modal"], false)
	style := s.Of(
		s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
		s.Direction(s.Vertical), s.Align(align), s.Justify(s.Center),
		s.Padding(spaceMD),
	)
	if modal && !rc.opts.GlassMode.Enabled() {
		style = s.Of(style, s.Background(scrimColor))
	}
	container := ui.Column().Style(style)
	if modal {
		container = rc.applyModalScrim(container)
	} else {
		container = container.PassThrough(true)
	}
	container.Children(func() {
		component := theme.GlassPopover
		if modal {
			component = theme.GlassModal
		}
		rc.layerPanelWithGlass(n, depth, width, component)
	})
}

// popoverAnchor resolves the element a non-modal layer child attaches to.
// The composer is the default target for completion popups and explicit
// `anchor: "composer"` sheets (the model switcher); caret/node anchors follow
// the rendered element with that wire id when it exists.
func (rc *renderContext) popoverAnchor(n *Node) (ui.Element, ui.Placement, bool) {
	role := asString(n.Props["role"])
	anchor := n.Props["anchor"]
	if anchor == "composer" || role == "zeta.autocomplete" || role == "zetacode.mention-picker" {
		if rc.shared != nil && rc.shared.hasComposer {
			match := anchor == "composer"
			return rc.shared.composer, ui.Placement{
				Side: ui.SideTop, Align: s.Start, Offset: 4, EdgeMargin: 8, MatchWidth: match,
			}, true
		}
	}
	rec := asRecord(anchor)
	if rec == nil || rc.shared == nil {
		return ui.Element{}, ui.Placement{}, false
	}
	id := firstString(asString(rec["caret"]), asString(rec["node"]))
	if id == "" || rc.shared.anchors == nil || !rc.shared.nodeIDs[id] {
		return ui.Element{}, ui.Placement{}, false
	}
	el, ok := rc.shared.anchors[id]
	if !ok {
		return ui.Element{}, ui.Placement{}, false
	}
	side := ui.SideBottom
	switch asString(rec["side"]) {
	case "above", "top":
		side = ui.SideTop
	case "left":
		side = ui.SideLeft
	case "right":
		side = ui.SideRight
	}
	if rec["caret"] != nil {
		side = ui.SideTop
	}
	return el, ui.Placement{Side: side, Align: s.Start, Offset: 6, EdgeMargin: 8}, true
}

// popoverLayerChild renders a layer child as a MyGo popover anchored to its
// composer or node target. The model switcher and completion popup rise above
// the composer left-aligned instead of appearing as a centered sheet.
func (rc *renderContext) popoverLayerChild(n *Node, depth int, anchor ui.Element, placement ui.Placement) {
	openSig := rc.loc.Bool("popover-open:"+n.ID, true)
	first := true
	ui.Watch(openSig.Get, func(open, _ bool) {
		if first {
			first = false
			return
		}
		if !open && rc.opts.SurfaceKey != nil {
			// Outside-click/Escape dismissal is local to MyGo; tell the guest
			// so its completion/picker state closes with the visible sheet.
			rc.opts.SurfaceKey(ui.KeyEvent{Key: ui.KeyEscape})
		}
	})
	ui.PopoverBase(anchor, openSig, func(panel ui.Element) {
		if n.Kind == "picker" {
			// The picker paints its own panel; keep the popover wrapper
			// transparent and give composer-anchored pickers a stable height
			// so switching providers does not resize the sheet.
			panel.Style(
				s.Direction(s.Vertical), s.Align(s.Stretch),
				s.Height(s.Px(420)), s.MaxHeight(s.Percent(80)),
				s.Background(s.Transparent), s.BorderWidth(0), s.Padding(0),
			)
			rc.pickerView(n, depth)
			return
		}
		width := rc.layerPanelWidth(n)
		if asString(n.Props["role"]) == "zeta.autocomplete" {
			width = s.Of(s.Width(s.Px(520)), s.MaxWidth(s.Percent(92)))
		}
		panel.Style(s.Of(
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
			s.Padding(spaceSM), s.Background(theme.OverlayBg),
			s.BorderWidth(1), s.BorderColor(s.Palette.Border),
			s.Radius(radiusLG), s.Shadow(theme.OverlayShadow),
			s.MaxHeight(s.Percent(80)), width,
		))
		panel = rc.applyGlass(panel, theme.GlassPopover, false)
		if head := textProp(n.Props, "head", "title"); head != nil && plainText(head) != "" {
			ui.Row().Style(rowCenterStyle, s.Width(s.Fill)).Children(func() {
				rc.richText(head, s.Of(strongTextStyle, s.Grow(1)))
			})
		}
		rc.children(n, depth)
	}, placement)
}

// layerPanel draws one floating layer child in the surface's raised overlay
// surface.
func (rc *renderContext) layerPanel(n *Node, depth int, width s.Attr) {
	rc.layerPanelWithGlass(n, depth, width, theme.GlassPopover)
}

func (rc *renderContext) layerPanelWithGlass(n *Node, depth int, width s.Attr, component theme.GlassComponent) {
	panel := ui.Column().Style(s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Background(theme.OverlayBg),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		s.Radius(radiusLG), s.Shadow(theme.OverlayShadow),
		s.MaxHeight(s.Percent(90)), width,
	))
	rc.applyGlass(panel, component, false).Children(func() {
		rc.node(n, depth)
	})
}

// layerAnchorName reads a layer's anchor: the string anchors, or a node/caret
// anchor, which floats over the content's centre.
func layerAnchorName(v any) string {
	switch a := v.(type) {
	case string:
		switch a {
		case "top", "bottom", "center":
			return a
		}
	}
	return "center"
}

// layerPanelWidth sizes a floating child from its `size` prop, as the
// renderer's overlays do.
func (rc *renderContext) layerPanelWidth(n *Node) s.Attr {
	switch asString(n.Props["size"]) {
	case "sm":
		return s.Of(s.Width(s.Px(340)), s.MaxWidth(s.Px(340)))
	case "lg":
		return s.Of(s.Width(s.Px(620)), s.MaxWidth(s.Percent(88)))
	case "full":
		return s.Of(s.Width(s.Fill), s.MaxWidth(s.Fill))
	}
	if px, ok := rc.regionExtentPx(n.Props["width"]); ok {
		return s.Of(s.Width(s.Px(px)), s.MaxWidth(s.Percent(88)))
	}
	return s.Of(s.Width(s.Px(480)), s.MaxWidth(s.Percent(88)))
}

// scrimColor dims the content behind a modal layer.
var scrimColor = s.RGBA(0, 0, 0, 0.35)
