// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"math"
	"slices"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/thinkfx"
)

// The TSP picker is Tern's data-first sheet: a glass panel inside the surface
// layer (never a window-level overlay), sized to its role:
//   - `size:"lg"` is the large top-aligned /models hub (up to 1120×760);
//   - `size:"md"` is either a compact modal (mode/select sheets) or, with
//     `anchor:"composer"`, the model switcher rising/dropping beside the
//     composer at two thirds of its width (min 520, max 380 high);
//   - `size:"screen"` fills the surface (Resume).
//
// Keeping the layer inside the TSP surface root clips it to the page area:
// the window's tab bar and right rail are never covered.

const (
	pickerModalRadius  = 16
	pickerRowSnug      = 30
	pickerRowRegular   = 36
	pickerGroupSnug    = 26
	pickerGroupRegular = 32
	pickerRailWidth    = 52
	pickerSidebarWidth = 220
	pickerPreviewWidth = 340
	pickerAsideWidth   = 380
	pickerPopupMaxH    = 380
	pickerModalMaxH    = 540
	pickerHubMaxW      = 1120
	pickerHubMaxH      = 760
	pickerModalMaxW    = 680
)

// isComposerPopup reports whether a layer child belongs beside the composer
// rather than in the modal layer: model switchers (`anchor:"composer"`),
// slash/mention completion (`zeta.autocomplete`, `zetacode.mention-picker`),
// and caret-anchored pickers.
func isComposerPopup(n *Node) bool {
	if n == nil {
		return false
	}
	role := asString(n.Props["role"])
	if role == "zeta.autocomplete" || role == "zetacode.mention-picker" {
		return true
	}
	if n.Kind == "picker" || n.Kind == "overlay" {
		if asString(n.Props["anchor"]) == "composer" {
			return true
		}
		if rec := asRecord(n.Props["anchor"]); rec != nil {
			if asString(rec["caret"]) != "" || asString(rec["node"]) != "" {
				return true
			}
		}
	}
	return false
}

func composerPopupsFromLayer(layer *Node) []*Node {
	if layer == nil {
		return nil
	}
	var out []*Node
	for _, child := range layer.Children {
		if nodeHidden(child) {
			continue
		}
		if isComposerPopup(child) {
			out = append(out, child)
		}
	}
	return out
}

func (rc *renderContext) prepareLayer(layer *Node) {
	if rc.shared == nil {
		return
	}
	rc.shared.composerPopups = composerPopupsFromLayer(layer)
}

// renderComposerPopups mounts composer-anchored layer children inside the
// composer column so their absolute insets resolve against the composer and
// stay clipped to the surface.
func (rc *renderContext) renderComposerPopups(depth int) {
	if rc.shared == nil || len(rc.shared.composerPopups) == 0 {
		return
	}
	for _, child := range rc.shared.composerPopups {
		if nodeHidden(child) {
			continue
		}
		rc.composerPopupView(child, depth)
	}
}

func (rc *renderContext) composerPopupView(n *Node, depth int) {
	if n == nil {
		return
	}
	below := false
	if n.Kind == "picker" && asString(n.Props["anchor"]) == "composer" {
		// On the centered start screen the switcher drops under the composer
		// (upstream's reference layout); in chat, where the composer sits at
		// the bottom, it rises above it.
		below = rc.shared != nil && rc.shared.startScreen
	}
	wrap := s.Of(
		s.Position(s.Absolute), s.Left(0), s.Right(0),
		s.Direction(s.Vertical), s.Align(s.Start),
	)
	if below {
		wrap = s.Of(wrap, s.Top(s.Percent(100)), s.PaddingTop(spaceSM))
	} else {
		wrap = s.Of(wrap, s.Bottom(s.Percent(100)), s.PaddingBottom(spaceSM))
	}
	ui.Column().Style(wrap).PassThrough(true).Children(func() {
		if n.Kind == "picker" {
			rc.composerPickerPopup(n, depth, below)
			return
		}
		rc.composerAutocompletePopup(n, depth)
	})
}

func (rc *renderContext) composerPickerPopup(n *Node, depth int, below bool) {
	props := n.Props
	size := firstString(asString(props["size"]), "md")
	if size != "md" {
		rc.pickerModalView(n, depth)
		return
	}
	snug := asString(props["density"]) == "snug"
	search := asString(props["search"])
	preview := asString(props["preview"])
	if preview != "aside" {
		preview = "none"
	}
	height := rc.pickerPopupHeight(n, snug, search)
	rowStyle := s.Of(
		s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(spaceSM), s.Width(s.Fill),
	)
	if !below {
		rowStyle = s.Of(rowStyle, s.Align(s.End))
	}
	ui.Row().Style(rowStyle).PassThrough(true).Children(func() {
		sheet := rc.pickerSheetView(n, depth, pickerSheetOpts{
			snug:      snug,
			anchored:  true,
			search:    search,
			preview:   preview,
			widthHint: 0,
		})
		sheet = rc.applyGlass(sheet.Style(s.Of(
			s.Width(s.Percent(66.67)), s.MinWidth(s.Px(520)), s.MaxWidth(s.Percent(100)),
			s.Height(s.Px(height)), s.MaxHeight(s.Px(pickerPopupMaxH)),
			s.NoShrink(true),
		)), theme.GlassPicker, false)
		_ = sheet
		if preview == "aside" && len(n.Children) > 0 {
			asideH := height
			if asideH < 260 {
				asideH = 260
			}
			aside := ui.Column().Style(
				s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
				s.Width(s.Px(pickerAsideWidth)), s.MaxWidth(s.Px(420)),
				s.Height(s.Px(asideH)), s.Padding(14, 16), s.Radius(radiusLG),
				s.Background(theme.OverlayBg), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
				s.Shadow(theme.OverlayShadow), s.Overflow(s.Clip), s.NoShrink(true),
			)
			rc.applyGlass(aside, theme.GlassPopover, false).Children(func() {
				ui.ScrollView().Style(
					s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
					s.Grow(1), s.MinHeight(s.Px(0)), s.Overflow(s.Scroll),
				).TrackScroll(rc.loc.scroll("picker-preview:" + n.ID)).Children(func() {
					rc.children(n, depth+1)
				})
			})
		}
	})
}

func (rc *renderContext) composerAutocompletePopup(n *Node, depth int) {
	panel := ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Width(s.Px(520)), s.MaxWidth(s.Percent(92)),
		s.Padding(spaceXS, spaceSM), s.Radius(radiusLG),
		s.Background(theme.OverlayBg), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		s.Shadow(theme.OverlayShadow), s.Overflow(s.Clip),
	)
	panel = rc.applyGlass(panel, theme.GlassPopover, false)
	panel = rc.applyNodeMeta(n, panel, firstString(asString(n.Props["aria"]), asString(n.Props["role"]), "completion"), false)
	panel.Children(func() {
		ui.Row().Style(rowCenterStyle, s.Width(s.Fill)).Children(func() {
			ui.Box().Style(s.Grow(1))
			rc.closeIconButton(func() {
				if rc.opts.SurfaceKey != nil {
					rc.opts.SurfaceKey(ui.KeyEvent{Key: ui.KeyEscape})
				}
			})
		})
		rc.autocompleteDepth++
		defer func() { rc.autocompleteDepth-- }()
		rc.children(n, depth)
	})
}

func (rc *renderContext) pickerModalView(n *Node, depth int) {
	props := n.Props
	size := firstString(asString(props["size"]), "md")
	modal := asBoolOr(props["modal"], true)
	if size == "screen" {
		ui.Column().Style(
			s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Background(theme.PanelBg),
		).Children(func() {
			sheet := rc.pickerSheetView(n, depth, pickerSheetOpts{
				screen:  true,
				search:  asString(props["search"]),
				preview: asString(props["preview"]),
				fillH:   true,
			})
			_ = sheet
		})
		return
	}
	maxW := float32(pickerModalMaxW)
	maxH := float32(pickerModalMaxH)
	padTop := float32(72)
	if size == "lg" {
		maxW = pickerHubMaxW
		maxH = pickerHubMaxH
		padTop = 28
	}
	backdropStyle := s.Of(
		s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
		s.Direction(s.Vertical), s.Align(s.Center), s.Justify(s.Start),
		s.Padding(padTop, 24, 24, 24),
	)
	if modal && !rc.opts.GlassMode.Enabled() {
		backdropStyle = s.Of(backdropStyle, s.Background(scrimColor))
	}
	backdrop := ui.Column().Style(backdropStyle)
	if modal {
		backdrop = rc.applyModalScrim(backdrop)
		backdrop = backdrop.OnClick(func() {
			if act := pickerEscapeAction(props); act != "" {
				rc.emitAction(n, act)
			}
		})
	} else {
		backdrop = backdrop.PassThrough(true)
	}
	backdrop.Children(func() {
		sheetH := float32(0)
		if size != "lg" {
			sheetH = rc.pickerPopupHeight(n, false, asString(props["search"]))
			if sheetH > pickerModalMaxH {
				sheetH = pickerModalMaxH
			}
		}
		sheet := rc.pickerSheetView(n, depth, pickerSheetOpts{
			snug:    asString(props["density"]) == "snug",
			search:  asString(props["search"]),
			preview: asString(props["preview"]),
			fillH:   size == "lg",
			modal:   true,
		})
		style := s.Of(
			s.Width(s.Percent(100)), s.MaxWidth(s.Px(maxW)),
			s.MaxHeight(s.Percent(100)), s.NoShrink(true),
		)
		if size == "lg" {
			style = s.Of(style, s.Height(s.Percent(100)), s.MaxHeight(s.Px(maxH)))
		} else if sheetH > 0 {
			style = s.Of(style, s.Height(s.Px(sheetH)), s.MaxHeight(s.Px(maxH)))
		}
		sheet = sheet.Style(style).OnClick(func() {})
		_ = sheet
	})
}

func pickerEscapeAction(props map[string]any) string {
	if act := asString(props["closeAction"]); act != "" {
		return act
	}
	for _, raw := range asArray(props["actions"]) {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		id := asString(rec["id"])
		if id == "close" || id == "cancel" || id == "dismiss" {
			return id
		}
	}
	return ""
}

type pickerSheetOpts struct {
	snug      bool
	anchored  bool
	screen    bool
	modal     bool
	fillH     bool
	search    string
	preview   string
	widthHint float32
}

type pickerSheetState struct {
	props       map[string]any
	items       []*pickerItemData
	byID        map[string]*pickerItemData
	scopes      []*pickerScopeData
	tabs        []*pickerTabData
	columns     []*pickerColumnData
	actions     []*pickerActionData
	entries     []pickerEntry
	itemCount   int
	total       int
	scopeID     string
	tabID       string
	selectedID  string
	currentIDs  map[string]bool
	query       string
	hasQuery    bool
	search      string
	scopeStyle  string
	preview     string
	title       string
	subtitle    any
	placeholder string
	icon        string
	noun        string
	state       string
	message     any
	empty       any
	strip       map[string]any
	level       map[string]any
	confirm     map[string]any
	focus       string
	snug        bool
	compactCols []*pickerColumnData
	headActions []*pickerActionData
	bodyActions []*pickerActionData
}

type pickerEntry struct {
	key   string
	item  *pickerItemData
	group *pickerGroupData
}

func parsePickerTabs(props map[string]any) []*pickerTabData {
	var out []*pickerTabData
	for i, raw := range asArray(props["tabs"]) {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		t := &pickerTabData{
			id:    firstString(rec["id"], fmt.Sprint(i)),
			label: textProp(rec, "label", "text"),
		}
		if t.label == nil {
			t.label = t.id
		}
		if c, ok := asNumber(rec["count"]); ok {
			v := c
			t.count = &v
		}
		out = append(out, t)
	}
	return out
}

func newPickerSheetState(n *Node, opts pickerSheetOpts) *pickerSheetState {
	props := n.Props
	items, byID := parsePickerItems(props)
	st := &pickerSheetState{
		props:       props,
		items:       items,
		byID:        byID,
		scopes:      parsePickerScopes(props),
		tabs:        parsePickerTabs(props),
		columns:     parsePickerColumns(props),
		actions:     parsePickerActions(props),
		scopeID:     asString(props["scope"]),
		tabID:       asString(props["tab"]),
		selectedID:  asString(props["selected"]),
		currentIDs:  make(map[string]bool),
		search:      firstString(opts.search, asString(props["search"])),
		scopeStyle:  asString(props["scopeStyle"]),
		preview:     firstString(opts.preview, asString(props["preview"])),
		title:       asString(props["title"]),
		subtitle:    textProp(props, "subtitle"),
		placeholder: firstString(asString(props["placeholder"])),
		icon:        asString(props["icon"]),
		noun:        firstString(asString(props["noun"]), "items"),
		state:       firstString(asString(props["state"]), "ready"),
		message:     textProp(props, "message"),
		empty:       textProp(props, "empty"),
		strip:       asRecord(props["strip"]),
		level:       asRecord(props["level"]),
		confirm:     asRecord(props["confirm"]),
		focus:       firstString(asString(props["focus"]), "list"),
		snug:        opts.snug || asString(props["density"]) == "snug",
	}
	if st.search != "list" && st.search != "none" && st.search != "bar" {
		st.search = "head"
	}
	if st.preview != "side" && st.preview != "below" && st.preview != "none" && st.preview != "aside" {
		if asString(props["size"]) == "md" {
			st.preview = "none"
		} else {
			st.preview = "side"
		}
	}
	if st.preview == "aside" && !(opts.anchored && firstString(asString(props["size"]), "md") == "md") {
		st.preview = "side"
	}
	for _, raw := range asArray(props["current"]) {
		if id := asString(raw); id != "" {
			st.currentIDs[id] = true
		}
	}
	if q, ok := props["query"].(string); ok {
		st.query, st.hasQuery = q, true
	} else if props["query"] != nil {
		// Non-string query (rare): treat as empty searchable.
		st.hasQuery = true
	}
	if orderRaw := asArray(props["order"]); orderRaw != nil {
		for _, raw := range orderRaw {
			if id, ok := raw.(string); ok {
				if item, exists := byID[id]; exists {
					st.entries = append(st.entries, pickerEntry{key: id, item: item})
				}
				continue
			}
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			if gid := asString(rec["group"]); gid != "" {
				grp := &pickerGroupData{group: gid, label: textProp(rec, "label", "text")}
				if grp.label == nil {
					grp.label = gid
				}
				if c, ok := asNumber(rec["count"]); ok {
					v := c
					grp.count = &v
				}
				st.entries = append(st.entries, pickerEntry{key: "g-" + gid, group: grp})
			}
		}
	} else {
		for _, item := range items {
			st.entries = append(st.entries, pickerEntry{key: item.id, item: item})
		}
	}
	for _, e := range st.entries {
		if e.item != nil {
			st.itemCount++
		}
	}
	st.total = len(items)
	if t, ok := asInt(props["total"]); ok {
		st.total = t
	}
	for _, act := range st.actions {
		if act.head {
			st.headActions = append(st.headActions, act)
		} else {
			st.bodyActions = append(st.bodyActions, act)
		}
	}
	// Show the highest-priority fact columns; the widest sheets still keep
	// the list readable by dropping lower-priority facts first.
	if len(st.columns) > 0 {
		ranked := append([]*pickerColumnData(nil), st.columns...)
		slices.SortStableFunc(ranked, func(a, b *pickerColumnData) int {
			if a.priority > b.priority {
				return -1
			}
			if a.priority < b.priority {
				return 1
			}
			return 0
		})
		limit := 2
		if len(ranked) < limit {
			limit = len(ranked)
		}
		shown := ranked[:limit]
		// Keep the caller's column order among the selected columns.
		for _, col := range st.columns {
			if slices.Contains(shown, col) {
				st.compactCols = append(st.compactCols, col)
			}
		}
	}
	return st
}

func (st *pickerSheetState) showSearch() bool {
	return st.hasQuery && st.search != "none"
}

func (st *pickerSheetState) inlineSearch() bool {
	return st.showSearch() && st.search == "list"
}

func (st *pickerSheetState) rowHeight() float32 {
	if st.snug {
		return pickerRowSnug
	}
	return pickerRowRegular
}

func (st *pickerSheetState) groupHeight() float32 {
	if st.snug {
		return pickerGroupSnug
	}
	return pickerGroupRegular
}

func (st *pickerSheetState) columnWidth(col *pickerColumnData) float32 {
	if col == nil {
		return 48
	}
	switch col.id {
	case "int":
		return 34
	case "speed":
		return 46
	case "ctx":
		return 48
	case "price":
		return 58
	}
	if col.min > 0 {
		return col.min
	}
	return 48
}

func (st *pickerSheetState) hasLevel() bool {
	if st.level == nil {
		return false
	}
	steps := asArray(st.level["steps"])
	return len(steps) >= 2
}

func (st *pickerSheetState) hasStrip() bool {
	return st.strip != nil && len(asArray(st.strip["items"])) > 0
}

func (st *pickerSheetState) hasFooter() bool {
	return len(st.bodyActions) > 0 || st.confirm != nil
}

// pickerPopupHeight estimates the sheet's fit height (Tern's --pk-fit) so a
// short list gets a short sheet and a long one caps at 380 (anchored) or
// 540 (modal).
func (rc *renderContext) pickerPopupHeight(n *Node, snug bool, search string) float32 {
	st := newPickerSheetState(n, pickerSheetOpts{snug: snug, search: search})
	rowH := st.rowHeight()
	groupH := st.groupHeight()
	rowsH := float32(0)
	for _, e := range st.entries {
		if e.group != nil {
			rowsH += groupH
		} else {
			rowsH += rowH + 2
		}
	}
	chrome := float32(0)
	if st.inlineSearch() {
		if snug {
			chrome += 40
		} else {
			chrome += 44
		}
	} else if st.title != "" || st.showSearch() || st.icon != "" || st.headActions != nil || len(st.actions) > 0 {
		if snug {
			chrome += 46
		} else {
			chrome += 52
		}
	}
	if len(st.tabs) > 0 {
		chrome += 36
	}
	if len(st.compactCols) > 0 && !st.inlineSearch() {
		chrome += 26
	}
	if st.hasStrip() {
		chrome += 38
	}
	if st.hasLevel() {
		chrome += pickerLevelRowHeight(st)
	}
	if st.hasFooter() {
		if snug {
			chrome += 44
		} else {
			chrome += 48
		}
	}
	if st.preview == "below" && len(n.Children) > 0 {
		chrome += 80
	}
	bodyPad := float32(12)
	h := chrome + bodyPad + rowsH
	if len(st.entries) == 0 {
		h = chrome + 56
	}
	maxH := float32(pickerPopupMaxH)
	if !st.anchoredOrModal() {
		maxH = pickerModalMaxH
	}
	if h > maxH {
		h = maxH
	}
	if h < 120 {
		h = 120
	}
	return h
}

// anchoredOrModal is a small helper: modal sheets may be taller than the
// anchored model switcher.
func (st *pickerSheetState) anchoredOrModal() bool {
	anchor := asString(st.props["anchor"])
	return anchor != "" || asString(st.props["size"]) != "md"
}

func (rc *renderContext) pickerSheetView(n *Node, depth int, opts pickerSheetOpts) ui.Element {
	st := newPickerSheetState(n, opts)
	sheetStyle := s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(theme.OverlayBg), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		s.Overflow(s.Clip),
	)
	if opts.screen {
		sheetStyle = s.Of(sheetStyle, s.Background(theme.PanelBg))
	} else {
		sheetStyle = s.Of(sheetStyle, s.Radius(pickerModalRadius), s.Shadow(theme.OverlayShadow))
	}
	if opts.fillH {
		sheetStyle = s.Of(sheetStyle, s.Height(s.Fill))
	}
	el := ui.Column().Style(rc.styleFor(n, sheetStyle))
	if !opts.screen {
		el = rc.applyGlass(el, theme.GlassPicker, false)
	}
	el = rc.applyNodeMeta(n, el, firstString(st.title, st.placeholder, st.noun, "picker"), false)
	el.Children(func() {
		// Header/search.
		if st.inlineSearch() {
			rc.pickerInlineSearchRow(n, st, el)
		} else if st.title != "" || st.showSearch() || st.icon != "" || len(st.headActions) > 0 {
			rc.pickerHeadRow(n, st, el)
		}

		// Body.
		body := ui.Row().Style(
			s.Direction(s.Horizontal), s.Align(s.Stretch),
			s.Grow(1), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)), s.Width(s.Fill),
		)
		body.Children(func() {
			rc.pickerScopesColumn(n, st, depth)
			rc.pickerMainColumn(n, st, depth)
			if st.preview == "side" && len(n.Children) > 0 {
				ui.Column().Style(
					s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
					s.Width(s.Px(pickerPreviewWidth)), s.NoShrink(true),
					s.Padding(18, 20, 20, 20), s.BorderWidth(0, 0, 0, 1),
					s.BorderColor(s.Palette.Border), s.Background(theme.CardBg),
					s.Overflow(s.Clip),
				).Children(func() {
					ui.ScrollView().Style(
						s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
						s.Grow(1), s.MinHeight(s.Px(0)), s.Overflow(s.Scroll),
					).TrackScroll(rc.loc.scroll("picker-preview:" + n.ID)).Children(func() {
						rc.children(n, depth+1)
					})
				})
			}
		})
		_ = body

		// Strip.
		if st.hasStrip() {
			rc.pickerStripRow(n, st)
		}
		// Level slider.
		if st.hasLevel() {
			rc.pickerLevelRow(n, st)
		}
		// Footer.
		if st.hasFooter() {
			rc.pickerFooterRow(n, st)
		}
	})
	return el
}

func (rc *renderContext) pickerHeadRow(n *Node, st *pickerSheetState, parent ui.Element) {
	height := float32(52)
	if st.snug {
		height = 46
	}
	row := ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(10),
		s.Height(s.Px(height)), s.Width(s.Fill), s.Padding(0, 14, 0, 18),
		s.BorderWidth(0, 0, 1, 0), s.BorderColor(s.Palette.Border), s.NoShrink(true),
	)
	row.Children(func() {
		icon := st.icon
		if st.inlineSearch() {
			icon = "search"
		}
		if icon != "" || st.title != "" {
			if icon == "" {
				icon = "cpu"
			}
			rc.iconGlyph(icon, "")
		}
		if st.title != "" {
			ui.Text(st.title).Style(s.Of(strongTextStyle, s.FontSize(fontLG), s.SingleLine(true), s.NoShrink(true)))
		}
		if st.subtitle != nil && plainText(st.subtitle) != "" && !st.snug {
			rc.richText(st.subtitle, s.Of(mutedTextStyle, s.SingleLine(true)))
		}
		if st.showSearch() && !st.inlineSearch() {
			if st.title != "" {
				ui.Box().Style(s.Width(1), s.Height(20), s.Background(s.Palette.Border), s.NoShrink(true))
			}
			rc.pickerSearchInput(n, st)
		}
		ui.Box().Style(s.Grow(1))
		if st.showSearch() && st.search == "head" {
			// count after search
		}
		count := st.total
		if count == 0 && st.itemCount > 0 {
			count = st.itemCount
		}
		if count > 0 && st.title != "" {
			ui.Text(fmt.Sprint(count)).Style(s.Of(smallMutedStyle, s.NoShrink(true)))
		}
		for _, act := range st.headActions {
			rc.pickerHeadActionButton(n, act)
		}
		closeAct := asString(st.props["closeAction"])
		if closeAct == "" {
			closeAct = pickerEscapeAction(st.props)
		}
		if closeAct != "" && len(st.bodyActions) == 0 {
			rc.closeIconButton(func() { rc.emitAction(n, closeAct) })
		}
	})
}

func (rc *renderContext) pickerInlineSearchRow(n *Node, st *pickerSheetState, parent ui.Element) {
	height := float32(44)
	if st.snug {
		height = 40
	}
	row := ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(8),
		s.Height(s.Px(height)), s.Width(s.Fill), s.Padding(0, 12, 0, 12),
		s.BorderWidth(0, 0, 1, 0), s.BorderColor(s.Palette.Border), s.NoShrink(true),
	)
	row.Children(func() {
		rc.iconGlyph("search", "")
		rc.pickerSearchInput(n, st)
		for _, col := range st.compactCols {
			w := st.columnWidth(col)
			ui.Text(col.head).Style(s.Of(smallMutedStyle, s.Width(s.Px(w)), s.TextAlign(s.End), s.NoShrink(true)))
		}
		for _, act := range st.headActions {
			rc.pickerHeadActionButton(n, act)
		}
		closeAct := asString(st.props["closeAction"])
		if closeAct == "" {
			closeAct = pickerEscapeAction(st.props)
		}
		if closeAct != "" && len(st.bodyActions) == 0 {
			rc.closeIconButton(func() { rc.emitAction(n, closeAct) })
		}
	})
}

func (rc *renderContext) pickerSearchInput(n *Node, st *pickerSheetState) {
	querySig := rc.loc.String("picker-query:"+n.ID, st.query)
	guestQuery := rc.loc.String("picker-query-guest:"+n.ID, st.query)
	if guestQuery.Peek() != st.query {
		// The guest echoed a new authoritative query; adopt it. Otherwise a
		// local draft survives layer/document rebuilds until the echo arrives.
		guestQuery.Set(st.query)
		querySig.Set(st.query)
	}
	ph := st.placeholder
	if ph == "" {
		if st.title != "" {
			ph = "Search " + strings.ToLower(st.noun)
		} else {
			ph = "Search " + st.noun
		}
	}
	label := firstString(st.title, ph, "Search")
	inp := ui.TextInput(querySig).
		Placeholder(ph).
		Label(label).
		Style(s.Of(
			s.Grow(1), s.MinWidth(s.Px(80)), s.Height(s.Px(26)),
			s.Background(s.Transparent), s.BorderWidth(0),
			s.TextColor(s.Palette.Text), s.FontSize(fontMD),
		))
	inp = rc.captureSurfaceKeys(inp, false, false)
	// Picker navigation belongs to the guest; only text editing is local.
	inp = inp.OnKey(func(k ui.KeyEvent) bool {
		if rc.opts.SurfaceKey == nil {
			return false
		}
		switch k.Key {
		case ui.KeyUp, ui.KeyDown, ui.KeyLeft, ui.KeyRight, ui.KeyPageUp, ui.KeyPageDown, ui.KeyHome, ui.KeyEnd, ui.KeyTab:
			return rc.opts.SurfaceKey(k)
		}
		return false
	})
	inp.OnChange(func() {
		rc.emitChange(n, "query", querySig.Peek())
	})
	if rc.opts.FocusID == n.ID {
		inp.Focus()
	}
}

func (rc *renderContext) pickerHeadActionButton(owner *Node, act *pickerActionData) {
	btn := ui.Button("").Label(act.label).Style(s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center), s.Gap(4),
		s.Width(s.Px(30)), s.Height(s.Px(30)), s.Radius(8),
		s.Background(s.Transparent), s.BorderWidth(0), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	))
	if act.disabled {
		btn = btn.Disabled(true)
	} else {
		btn.OnClick(func() { rc.emitAction(owner, act.id) })
	}
	btn.Children(func() {
		if act.icon != "" {
			rc.iconGlyph(act.icon, "")
		} else {
			ui.Text(act.label).Style(smallMutedStyle)
		}
	})
}

func (rc *renderContext) closeIconButton(onClick func()) {
	ui.Button("").Label("Close").Style(s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Width(s.Px(28)), s.Height(s.Px(28)), s.Radius(7),
		s.Background(s.Transparent), s.BorderWidth(0), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	)).OnClick(onClick).Children(func() { closeIconElement() })
}

func (rc *renderContext) pickerScopesColumn(n *Node, st *pickerSheetState, depth int) {
	if len(st.scopes) == 0 {
		return
	}
	if st.scopeStyle == "rail" {
		ui.Column().Style(
			s.Direction(s.Vertical), s.Align(s.Center), s.Gap(2),
			s.Width(s.Px(pickerRailWidth)), s.NoShrink(true),
			s.Padding(6, 0), s.BorderWidth(0, 1, 0, 0), s.BorderColor(s.Palette.Border),
			s.Background(theme.CardBg),
		).Children(func() {
			lastGroup := ""
			for _, sc := range st.scopes {
				// group separators are not part of the parsed scope; the
				// disabled signed-out scopes still draw below providers.
				_ = lastGroup
				btn := ui.Button("").Label(plainText(sc.label))
				style := s.Of(
					s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
					s.Width(s.Px(34)), s.Height(s.Px(34)), s.Padding(0), s.Radius(9),
					s.Background(s.Transparent), s.BorderWidth(0),
				)
				if st.scopeID == sc.id {
					style = s.Of(style, s.Background(theme.RowActiveBg))
				}
				if sc.disabled {
					style = s.Of(style, s.Opacity(0.45))
					btn = btn.Disabled(true)
				} else {
					style = s.Of(style, s.Hover(s.Background(s.Palette.SurfaceHover)))
					btn.OnClick(func() { rc.emitActionValue(n, "scope", sc.id) })
				}
				btn = btn.Style(style)
				tip := plainText(sc.label)
				if sc.count != nil {
					tip += fmt.Sprintf(" (%s)", formatNumber(*sc.count))
				}
				if sc.disText != "" {
					tip += " — " + sc.disText
				}
				btn = btn.Tooltip(tip)
				btn.Children(func() {
					if sc.markText != "" || sc.markIcon != "" || sc.icon != "" {
						rc.pickerAvatar(&pickerItemData{
							markText: sc.markText, markIcon: sc.markIcon, icon: sc.icon, label: sc.label,
						})
					} else {
						ui.Text(scopeInitial(sc.label)).Style(s.Of(smallMutedStyle, s.FontWeight(s.Semibold)))
					}
				})
			}
		})
		return
	}
	// Column sidebar (the /models hub).
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(1),
		s.Width(s.Px(pickerSidebarWidth)), s.NoShrink(true),
		s.Padding(10, 8), s.BorderWidth(0, 1, 0, 0), s.BorderColor(s.Palette.Border),
		s.Background(theme.CardBg), s.Overflow(s.Clip),
	).Children(func() {
		ui.ScrollView().Style(
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(1),
			s.Grow(1), s.MinHeight(s.Px(0)), s.Overflow(s.Scroll),
		).TrackScroll(rc.loc.scroll("picker-scopes:" + n.ID)).Children(func() {
			lastGroup := ""
			for _, sc := range st.scopes {
				group := sc.group
				if group != "" && group != lastGroup {
					ui.Text(group).Style(s.Of(
						smallMutedStyle, s.FontWeight(s.Semibold), s.Padding(10, 8, 4, 8),
					))
					lastGroup = group
				} else if group == "" && lastGroup != "" {
					ui.Box().Style(s.Height(1), s.Background(s.Palette.Border), s.Margin(6, 8))
					lastGroup = ""
				}
				btn := ui.Button("").Label(plainText(sc.label))
				style := s.Of(
					s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Start), s.Gap(8),
					s.Width(s.Fill), s.Height(s.Px(30)), s.Padding(4, 8), s.Radius(8),
					s.Background(s.Transparent), s.BorderWidth(0), s.TextColor(s.Palette.Text),
				)
				if st.scopeID == sc.id {
					style = s.Of(style, s.Background(theme.RowActiveBg), s.FontWeight(s.Semibold))
				}
				if sc.disabled {
					style = s.Of(style, s.Opacity(0.5))
					btn = btn.Disabled(true)
				} else {
					style = s.Of(style, s.Hover(s.Background(s.Palette.SurfaceHover)))
					btn.OnClick(func() { rc.emitActionValue(n, "scope", sc.id) })
				}
				btn = btn.Style(style)
				if sc.disText != "" {
					btn = btn.Tooltip(sc.disText)
				}
				btn.Children(func() {
					if sc.markText != "" || sc.markIcon != "" || sc.icon != "" {
						rc.pickerAvatar(&pickerItemData{
							markText: sc.markText, markIcon: sc.markIcon, icon: sc.icon, label: sc.label,
						})
					} else if sc.dot != "" {
						dotElement(toneText(toneOf(sc.dot)))
					}
					ui.Text(plainText(sc.label)).Style(s.Of(baseTextStyle, s.Grow(1), s.SingleLine(true)))
					if sc.count != nil {
						ui.Text(formatNumber(*sc.count)).Style(s.Of(smallMutedStyle, s.NoShrink(true)))
					}
				})
			}
		})
	})
}

func scopeInitial(label any) string {
	text := strings.TrimSpace(plainText(label))
	if text == "" {
		return "?"
	}
	r := []rune(text)
	if len(r) > 2 {
		r = r[:2]
	}
	return strings.ToUpper(string(r))
}

func (rc *renderContext) pickerMainColumn(n *Node, st *pickerSheetState, depth int) {
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
	).Children(func() {
		if len(st.tabs) > 0 {
			ui.Row().Style(
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4), s.Wrap(true),
				s.Padding(8, 12), s.BorderWidth(0, 0, 1, 0), s.BorderColor(s.Palette.Border),
			).Children(func() {
				for _, tab := range st.tabs {
					btn := ui.Button("").Label(plainText(tab.label))
					style := s.Of(
						s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4),
						s.Padding(4, 10), s.Radius(8), s.Background(s.Transparent), s.BorderWidth(0),
						s.TextColor(s.Palette.TextMuted), s.FontSize(fontSM),
					)
					if st.tabID == tab.id {
						style = s.Of(style, s.Background(theme.RowActiveBg), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
					}
					btn = btn.Style(s.Of(style, s.Hover(s.Background(s.Palette.SurfaceHover))))
					btn.OnClick(func() { rc.emitActionValue(n, "tab", tab.id) })
					btn.Children(func() {
						rc.richText(tab.label, s.Of(baseTextStyle, s.FontSize(fontSM)))
						if tab.count != nil {
							ui.Text(fmt.Sprint(int(*tab.count))).Style(smallMutedStyle)
						}
					})
				}
			})
		}
		if len(st.compactCols) > 0 && !st.inlineSearch() {
			ui.Row().Style(
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(8),
				s.Height(s.Px(26)), s.Padding(0, 16, 0, 12), s.NoShrink(true),
			).Children(func() {
				ui.Box().Style(s.Grow(1))
				for _, col := range st.compactCols {
					w := st.columnWidth(col)
					ui.Text(col.head).Style(s.Of(smallMutedStyle, s.Width(s.Px(w)), s.TextAlign(s.End), s.NoShrink(true)))
				}
			})
		}
		// List body.
		ui.Column().Style(
			s.Direction(s.Vertical), s.Align(s.Stretch),
			s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill),
		).Children(func() {
			rc.pickerListBody(n, st, depth)
		})
		if st.confirm != nil {
			rc.pickerConfirmRow(n, st)
		}
		if st.preview == "below" && len(n.Children) > 0 {
			ui.Column().Style(
				s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
				s.Padding(10, 16, 12, 16), s.BorderWidth(1, 0, 0, 0), s.BorderColor(s.Palette.Border),
				s.NoShrink(true), s.MaxHeight(s.Px(120)), s.Overflow(s.Clip),
			).Children(func() {
				rc.children(n, depth+1)
			})
		}
	})
}

func (rc *renderContext) pickerListBody(n *Node, st *pickerSheetState, depth int) {
	switch st.state {
	case "loading":
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Padding(spaceMD)).Children(func() {
			ui.Spinner().Style(s.Width(18), s.Height(18))
			ui.Text("Loading…").Style(mutedTextStyle)
		})
		return
	case "error":
		msg := st.message
		if msg == nil || plainText(msg) == "" {
			msg = "Something went wrong"
		}
		ui.Text(plainText(msg)).Style(s.Of(baseTextStyle, s.TextColor(s.Palette.Danger), s.Padding(spaceSM)))
		return
	}
	if len(st.entries) == 0 {
		empty := st.empty
		if empty == nil || plainText(empty) == "" {
			empty = "Empty"
		}
		ui.Column().Style(s.Padding(spaceMD), s.Align(s.Center)).Children(func() {
			rc.richText(empty, mutedTextStyle)
		})
		return
	}
	scroll := ui.ScrollView().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2),
		s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill),
		s.Padding(4, 8), s.Overflow(s.Scroll),
	).TrackScroll(rc.loc.scroll("picker-list:" + n.ID))
	scroll.Children(func() {
		for _, e := range st.entries {
			if e.group != nil {
				ui.Row().Style(
					s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
					s.Height(s.Px(st.groupHeight())), s.Padding(0, 8), s.NoShrink(true),
				).Children(func() {
					rc.richText(e.group.label, s.Of(smallMutedStyle, s.FontWeight(s.Semibold)))
					if e.group.count != nil {
						ui.Text(fmt.Sprint(int(*e.group.count))).Style(smallMutedStyle)
					}
				})
				continue
			}
			item := e.item
			flags := pickerItemFlags{selected: st.selectedID == item.id, current: st.currentIDs[item.id]}
			rc.pickerCompactRow(n, item, st.compactCols, flags, st)
		}
	})
}

func (rc *renderContext) pickerCompactRow(n *Node, item *pickerItemData, columns []*pickerColumnData, flags pickerItemFlags, st *pickerSheetState) {
	if item == nil {
		return
	}
	rowStyle := s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(8),
		s.Height(s.Px(st.rowHeight())), s.Width(s.Fill), s.Padding(0, 8), s.Radius(8),
		s.Background(s.Transparent), s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Scale(theme.PressScaleSmall)),
		s.NoShrink(true), theme.PickerMotion,
	)
	if flags.selected {
		rowStyle = s.Of(rowStyle, s.Background(theme.RowActiveBg), s.BorderWidth(1), s.BorderColor(theme.AccentMark))
	}
	if item.disabled {
		rowStyle = s.Of(rowStyle, s.Opacity(0.5))
	}
	row := ui.Row().Style(rowStyle).Focusable().Role(ui.RoleButton).Label(plainText(item.label))
	if item.title != "" {
		row = row.Tooltip(item.title)
	} else if item.disText != "" {
		row = row.Tooltip(item.disText)
	}
	if !item.disabled {
		row = row.OnClick(func() { rc.pickerItemClicked(n, item, flags.selected) })
	}
	row.Children(func() {
		if item.markText != "" || item.markIcon != "" || item.icon != "" {
			rc.pickerAvatar(item)
		} else {
			ui.Box().Style(s.Width(22), s.NoShrink(true))
		}
		ui.Row().Style(
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4),
			s.Grow(1), s.MinWidth(s.Px(0)),
		).Children(func() {
			labelStyle := s.Of(baseTextStyle, s.SingleLine(true))
			if item.disabled {
				labelStyle = s.Of(labelStyle, s.TextColor(s.Palette.TextMuted))
			}
			ui.Text(plainText(highlightHits(item.label, item.hits))).Style(labelStyle)
			for _, rawChip := range item.chips {
				rec := asRecord(rawChip)
				if rec == nil {
					continue
				}
				text := asString(rec["text"])
				if text == "" {
					continue
				}
				chipStyle := s.Of(
					s.FontSize(fontXS), s.Padding(0, 5), s.Radius(radiusPill),
					s.Background(theme.InsetBg), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
					s.TextColor(s.Palette.TextMuted), s.NoShrink(true),
				)
				if asBoolOr(rec["on"], false) {
					chipStyle = s.Of(chipStyle, s.Background(bgInfo), s.BorderColor(colorInfo), s.TextColor(colorInfo))
				}
				chipTextColor := s.Palette.TextMuted
				if asBoolOr(rec["on"], false) {
					chipTextColor = colorInfo
				}
				ui.Row().Style(s.Of(chipStyle, s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(3))).Children(func() {
					if dot := asString(rec["dot"]); dot != "" {
						dotElement(toneText(toneOf(dot)))
					}
					ui.Text(text).Style(s.Of(s.FontSize(fontXS), s.TextColor(chipTextColor)))
				})
			}
			for _, rawBadge := range item.badges {
				rec := asRecord(rawBadge)
				if rec == nil {
					continue
				}
				text := asString(rec["text"])
				if text == "" {
					continue
				}
				b := ui.Text(text).Style(badgeStyle(toneOf(rec["tone"])))
				if tip := asString(rec["title"]); tip != "" {
					b = b.Tooltip(tip)
				}
				_ = b
			}
		})
		for _, col := range columns {
			var val any
			if item.facts != nil {
				val = item.facts[col.id]
			}
			w := st.columnWidth(col)
			text := pickerFactText(col, val)
			ui.Text(text).Style(s.Of(
				smallMutedStyle, s.Width(s.Px(w)), s.TextAlign(s.End), s.NoShrink(true),
			))
		}
		if flags.current {
			ui.Text("✓").Style(s.Of(s.FontSize(fontSM), s.TextColor(theme.AccentMark), s.NoShrink(true)))
		}
	})
}

func pickerFactText(col *pickerColumnData, value any) string {
	if value == nil {
		return ""
	}
	if f, ok := asNumber(value); ok {
		switch col.format {
		case "price":
			return fmt.Sprintf("$%s", strings.TrimRight(strings.TrimRight(formatNumber(f), "0"), "."))
		default:
			if math.Trunc(f) == f {
				return fmt.Sprintf("%d", int64(f))
			}
			return formatNumber(f)
		}
	}
	return plainText(value)
}

func (rc *renderContext) pickerConfirmRow(n *Node, st *pickerSheetState) {
	ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
		s.Padding(8, 12), s.BorderWidth(1, 0, 0, 0), s.BorderColor(s.Palette.Border),
	).Children(func() {
		if t := textProp(st.confirm, "text"); t != nil {
			rc.richText(t, s.Of(baseTextStyle, s.Grow(1)))
		}
		label := firstString(asString(st.confirm["label"]), "OK")
		ui.Button(label).Style(buttonDangerStyle, buttonSmallStyle).OnClick(func() {
			rc.emitAction(n, asString(st.confirm["act"]))
		})
	})
}

func (rc *renderContext) pickerStripRow(n *Node, st *pickerSheetState) {
	ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS), s.Wrap(true),
		s.Padding(6, 12), s.BorderWidth(1, 0, 0, 0), s.BorderColor(s.Palette.Border),
	).Children(func() {
		if label := textProp(st.strip, "label"); label != nil {
			rc.richText(label, smallMutedStyle)
		}
		stripSelected := asString(st.strip["selected"])
		for _, raw := range asArray(st.strip["items"]) {
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			id := asString(rec["id"])
			on := asBoolOr(rec["on"], false) || stripSelected == id
			btn := ui.Button("").Label(plainText(textProp(rec, "label"))).Style(
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(3),
				s.Padding(1, 6), s.Radius(radiusPill), s.FontSize(fontXS),
				s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
			)
			if on {
				btn = btn.Style(s.Background(bgInfo), s.BorderColor(colorInfo), s.TextColor(colorInfo))
			}
			btn.OnClick(func() { rc.emitActionValue(n, "strip", id) })
			btn.Children(func() {
				if dot := asString(rec["dot"]); dot != "" {
					dotElement(toneText(toneOf(dot)))
				}
				rc.richText(textProp(rec, "label"), s.Attr{})
			})
		}
	})
}

const (
	pickerLevelH        = 44
	pickerLevelSnugH    = 38
	pickerLevelFxH      = 96
	pickerLevelTrackH   = 24
	pickerLevelTrackFxH = 92
)

// pickerLevelElement returns the selected element effect carried by the level
// node, or Off for the standard slider.
func pickerLevelElement(st *pickerSheetState) thinkfx.Element {
	if st == nil || st.level == nil {
		return thinkfx.Off
	}
	if asBoolOr(st.level["disabled"], false) || asString(st.level["disabled"]) != "" {
		return thinkfx.Off
	}
	return thinkfx.ParseElement(asString(st.level["fx"]))
}

// pickerLevelRowHeight is the row height used by both layout and the sheet's
// fit-height estimate. The element effects need the taller demo geometry.
func pickerLevelRowHeight(st *pickerSheetState) float32 {
	if pickerLevelElement(st).Valid() {
		return pickerLevelFxH
	}
	if st != nil && st.snug {
		return pickerLevelSnugH
	}
	return pickerLevelH
}

func (rc *renderContext) pickerLevelRow(n *Node, st *pickerSheetState) {
	steps := asArray(st.level["steps"])
	activeIdx := 0
	value := asString(st.level["value"])
	labels := make([]string, 0, len(steps))
	ids := make([]string, 0, len(steps))
	for i, raw := range steps {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		sid := firstString(rec["id"], asString(rec["label"]))
		ids = append(ids, sid)
		labels = append(labels, firstString(asString(rec["label"]), sid))
		if sid == value {
			activeIdx = i
		}
	}
	if len(ids) == 0 {
		return
	}
	if activeIdx >= len(ids) {
		activeIdx = len(ids) - 1
	}
	activeLabel := labels[activeIdx]
	detail := asString(st.level["detail"])
	disabled := asBoolOr(st.level["disabled"], false) || asString(st.level["disabled"]) != ""
	fx := pickerLevelElement(st)
	height := pickerLevelRowHeight(st)
	trackH := float32(pickerLevelTrackH)
	inset := float32(8)
	if fx.Valid() {
		trackH = pickerLevelTrackFxH
		inset = thinkfx.SliderTrackInset
	}
	knobFrac := float32(0)
	if len(ids) > 1 {
		knobFrac = float32(activeIdx) / float32(len(ids)-1)
	}
	levelValue := value
	if levelValue == "" {
		levelValue = ids[activeIdx]
	}
	levelFrac := thinkfx.PickerLevelFraction(levelValue, ids)

	var slider *thinkfx.SliderState
	if fx.Valid() && rc.shared != nil {
		if rc.shared.fxSliders == nil {
			rc.shared.fxSliders = make(map[string]*thinkfx.SliderState)
		}
		id := "picker-level:" + n.ID
		old := rc.shared.fxSliders[id]
		seed := thinkfx.SliderSeed{}
		if old != nil {
			seed = old.Seed()
		} else {
			seed.Displayed = levelFrac
			seed.Knob = knobFrac
			seed.Target = levelFrac
			seed.KnobTarget = knobFrac
		}
		seed.Element = fx
		seed.Target = levelFrac
		seed.KnobTarget = knobFrac
		seed.MaxStep = max(0, len(ids)-1)
		slider = thinkfx.NewSliderState(fx, seed)
		rc.shared.fxSliders[id] = slider
	}

	ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(12),
		s.Height(s.Px(height)), s.Width(s.Fill), s.Padding(0, 14, 0, 16),
		s.BorderWidth(1, 0, 0, 0), s.BorderColor(s.Palette.Border), s.NoShrink(true),
	).Children(func() {
		if label := firstString(asString(st.level["label"])); label != "" {
			ui.Text(label).Style(s.Of(smallMutedStyle, s.NoShrink(true)))
		}
		// Zeta's own thinking control: a quiet discrete rail with ticks and a
		// round thumb, not a filled gradient pill. Drag or click to the nearest
		// step; ←/→ stay on the guest's keymap. With an element effect enabled
		// the rail and thumb become that element's animated slider.
		var trackW float32
		lastSent := activeIdx
		track := ui.Box().Style(s.Of(
			s.Grow(1), s.Height(s.Px(trackH)), s.Position(s.Relative),
		)).Draw(func(p *ui.Painter, r ui.Rect) {
			trackW = r.W
			if r.W <= 8 || r.H <= 8 {
				return
			}
			if fx.Valid() && slider != nil {
				reduce := rc.opts.ReduceMotion || p.ReduceMotion()
				if slider.Draw(p, r, p.Now(), max(0, len(ids)-1), knobFrac, reduce) {
					p.AnimationFrameRate(30)
				}
				return
			}
			cy := r.Y + r.H/2
			left, right := r.X+8, r.X+r.W-8
			rail := s.Palette.Border
			p.Fill(ui.Rect{X: left, Y: cy - 1, W: max32(1, right-left), H: 2}, rail, 1)
			if len(ids) > 1 {
				activeX := left + (right-left)*float32(activeIdx)/float32(len(ids)-1)
				if !disabled {
					p.Fill(ui.Rect{X: left, Y: cy - 1, W: max32(1, activeX-left), H: 2}, theme.AccentMark, 1)
				}
				for i := range ids {
					x := left + (right-left)*float32(i)/float32(len(ids)-1)
					tick := s.Palette.BorderStrong
					if i <= activeIdx && !disabled {
						tick = theme.AccentMark
					}
					p.Line(x, cy-4, x, cy+4, 1, tick)
				}
				knob := s.Palette.TextMuted
				if !disabled {
					knob = theme.AccentMark
				}
				var path ui.Path
				path.Circle(activeX, cy, 5)
				p.FillPath(&path, knob)
				var inner ui.Path
				inner.Circle(activeX, cy, 2)
				p.FillPath(&inner, s.Palette.Background)
			} else {
				var path ui.Path
				path.Circle(left, cy, 5)
				p.FillPath(&path, theme.AccentMark)
			}
		})
		if !disabled {
			pointerFrac := func(x float32) float32 {
				if trackW <= 2*inset {
					return 0
				}
				frac := (x - inset) / (trackW - 2*inset)
				if frac < 0 {
					frac = 0
				}
				if frac > 1 {
					frac = 1
				}
				return frac
			}
			pick := func(x float32) {
				if trackW <= 2*inset || len(ids) <= 1 {
					return
				}
				frac := pointerFrac(x)
				idx := int(math.Round(float64(frac) * float64(len(ids)-1)))
				if idx == lastSent {
					return
				}
				lastSent = idx
				rc.emitActionValue(n, "level", ids[idx])
			}
			track = track.OnPointer(func(ev ui.PointerEvent) {
				if ev.Kind == ui.PointerPress && ev.Button == 0 {
					if slider != nil {
						slider.Press()
						if rc.shared != nil && rc.shared.fxBorder != nil {
							rc.shared.fxBorder.SetDragging(true)
						}
					}
					pick(ev.X)
				} else if ev.Kind == ui.PointerMove && ev.Button == 0 {
					if slider != nil {
						slider.Move(pointerFrac(ev.X))
					}
					pick(ev.X)
				} else if ev.Kind == ui.PointerRelease || ev.Kind == ui.PointerCancel {
					if slider != nil {
						slider.Release()
						if rc.shared != nil && rc.shared.fxBorder != nil {
							rc.shared.fxBorder.SetDragging(false)
						}
					}
				}
			})
		}
		_ = track
		if detail != "" {
			ui.Text(detail).Style(s.Of(smallMutedStyle, s.NoShrink(true), s.SingleLine(true)))
		}
		ui.Text(activeLabel).Style(s.Of(
			s.FontSize(fontSM), s.FontWeight(s.Semibold),
			s.TextColor(func() s.Color {
				if disabled {
					return s.Palette.TextMuted
				}
				return theme.AccentMark
			}()),
			s.NoShrink(true),
		))
	})
}

func (rc *renderContext) pickerFooterRow(n *Node, st *pickerSheetState) {
	height := float32(48)
	if st.snug {
		height = 44
	}
	ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4),
		s.Height(s.Px(height)), s.Width(s.Fill), s.Padding(0, 10, 0, 12),
		s.BorderWidth(1, 0, 0, 0), s.BorderColor(s.Palette.Border), s.NoShrink(true),
	).Children(func() {
		var left, right []*pickerActionData
		for _, act := range st.bodyActions {
			if act.end || act.primary {
				right = append(right, act)
			} else {
				left = append(left, act)
			}
		}
		for _, act := range left {
			rc.pickerFooterButton(n, act)
		}
		ui.Box().Style(s.Grow(1))
		for _, act := range right {
			rc.pickerFooterButton(n, act)
		}
	})
}

func (rc *renderContext) pickerFooterButton(owner *Node, act *pickerActionData) {
	style := s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Height(s.Px(28)), s.Padding(0, 10), s.Radius(8),
		s.Background(s.Palette.Surface), s.BorderWidth(0), s.TextColor(s.Palette.Text),
		s.FontSize(fontSM), s.FontWeight(s.Medium),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	)
	if act.primary {
		style = s.Of(style, s.Background(theme.AccentFill), s.TextColor(s.Palette.AccentText), s.Margin(0, 0, 0, 6), s.Hover(s.Background(theme.AccentFillHover)))
	}
	if act.danger {
		style = s.Of(style, s.Background(s.Palette.Danger), s.TextColor(s.Palette.AccentText))
	}
	btn := ui.Button("").Label(act.label).Style(style)
	if act.disabled {
		btn = btn.Disabled(true)
		if act.disText != "" {
			btn = btn.Tooltip(act.disText)
		}
	} else {
		btn.OnClick(func() { rc.emitAction(owner, act.id) })
	}
	btn.Children(func() {
		if act.icon != "" {
			rc.iconGlyph(act.icon, "")
		}
		ui.Text(act.label)
	})
}

// overlayLayerView draws a non-composer overlay inside the surface layer:
// modal overlays dim and centre; modeless ones float centered with their
// panel look. Window-level MyGo layers are never used for TSP content.
func (rc *renderContext) overlayLayerView(n *Node, depth int) {
	if n == nil {
		return
	}
	modal := asBoolOr(n.Props["modal"], false)
	width := rc.layerPanelWidth(n)
	outer := s.Of(
		s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
		s.Direction(s.Vertical), s.Align(s.Center), s.Justify(s.Center),
		s.Padding(spaceLG),
	)
	if modal && !rc.opts.GlassMode.Enabled() {
		outer = s.Of(outer, s.Background(scrimColor))
	}
	backdrop := ui.Column().Style(outer)
	if modal {
		backdrop = rc.applyModalScrim(backdrop)
		backdrop = backdrop.OnClick(func() {
			if act := pickerEscapeAction(n.Props); act != "" {
				rc.emitAction(n, act)
			}
		})
	} else {
		backdrop = backdrop.PassThrough(true)
	}
	backdrop.Children(func() {
		panel := ui.Column().Style(s.Of(
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
			s.Padding(spaceMD), s.Background(theme.OverlayBg),
			s.BorderWidth(1), s.BorderColor(s.Palette.Border), s.Radius(radiusLG),
			s.Shadow(theme.OverlayShadow), s.MaxHeight(s.Percent(88)), width,
		)).OnClick(func() {})
		panel = rc.applyGlass(panel, theme.GlassModal, false)
		panel.Children(func() {
			head := textProp(n.Props, "head", "title")
			closeAct := asString(n.Props["closeAction"])
			if closeAct == "" {
				closeAct = pickerEscapeAction(n.Props)
			}
			if head != nil || closeAct != "" {
				ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Width(s.Fill)).Children(func() {
					if head != nil {
						rc.richText(head, s.Of(strongTextStyle, s.Grow(1)))
					} else {
						ui.Box().Style(s.Grow(1))
					}
					if closeAct != "" {
						rc.closeIconButton(func() { rc.emitAction(n, closeAct) })
					}
				})
			}
			ui.ScrollView().Style(
				s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
				s.Grow(1), s.MinHeight(s.Px(0)), s.Overflow(s.Scroll),
			).TrackScroll(rc.loc.scroll("picker-overlay:" + n.ID)).Children(func() {
				rc.children(n, depth)
			})
		})
	})
}
