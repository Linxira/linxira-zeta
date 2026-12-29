// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func popupSessionDoc(items int) *Document {
	rawItems := make([]any, 0, items)
	order := make([]any, 0, items)
	for i := range items {
		id := "model-" + string(rune('a'+i))
		rawItems = append(rawItems, map[string]any{
			"id":     id,
			"label":  "Model " + string(rune('A'+i)),
			"detail": "provider/model",
		})
		order = append(order, id)
	}
	return tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("msg", "text", map[string]any{"text": "hello"})),
		tnode("dock", "col", nil,
			tnode("composer", "col", map[string]any{"role": "zeta.editor"},
				tnode("line", "row", map[string]any{"role": "zeta.composer.line"},
					tnode("input", "editor", map[string]any{"text": "", "aria": "Prompt"}),
				),
			),
		),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("picker", "picker", map[string]any{
				"anchor": "composer", "size": "md", "layout": "rows", "noun": "models",
				"title": "Switch Model", "items": rawItems, "order": order,
				"selected": "model-a",
			}),
		),
	))
}

func completionDoc() *Document {
	return tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("msg", "text", map[string]any{"text": "hello"})),
		tnode("dock", "col", nil,
			tnode("composer", "col", map[string]any{"role": "zeta.editor"},
				tnode("line", "row", map[string]any{"role": "zeta.composer.line"},
					tnode("input", "editor", map[string]any{"text": "/re", "aria": "Prompt"}),
				),
			),
		),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("complete", "overlay", map[string]any{
				"role": "zeta.autocomplete", "anchor": map[string]any{"caret": "input"},
			},
				tnode("list", "list", map[string]any{"selected": "resume"},
					tnode("resume", "item", map[string]any{"label": "resume", "detail": "Resume a session"}),
					tnode("rewind", "item", map[string]any{"label": "rewind", "detail": "Rewind a turn"}),
				),
			),
		),
	))
}

func TestComposerFrameMatchesPageSurface(t *testing.T) {
	doc := guestSessionDoc(nil, tnode("msg", "text", map[string]any{"text": "hello"}))
	tt := ui.NewTester(guestSurfaceView(doc, RenderOptions{Conversation: true}), 900, 560)
	defer tt.Close()
	prompt, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing: %v", tt.Texts())
	}
	img := tt.Image()
	bg := img.RGBAAt(5, 5)
	// Left padding inside the composer frame must blend with the page; the
	// old CardBg fill painted a visibly gray card here.
	got := img.RGBAAt(int(prompt.X)-8, int(prompt.Y+prompt.H/2))
	if got != bg {
		t.Fatalf("TSP composer paints a filled surface: %v vs page %v", got, bg)
	}
}

func TestCompletionPopupAnchorsToComposerAndForwardsArrows(t *testing.T) {
	var keys []ui.Key
	opts := RenderOptions{
		FocusID: "input",
		SurfaceKey: func(k ui.KeyEvent) bool {
			keys = append(keys, k.Key)
			return true
		},
	}
	tt := ui.NewTester(guestSurfaceView(completionDoc(), opts), 900, 600)
	defer tt.Close()
	popup, ok := tt.Find("resume")
	if !ok {
		t.Fatalf("completion popup missing: %v", tt.Texts())
	}
	prompt, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing: %v", tt.Texts())
	}
	if popup.Y+popup.H > prompt.Y+6 {
		t.Fatalf("completion popup not attached above composer: popup=%+v prompt=%+v", popup, prompt)
	}
	if popup.X > 170 || popup.X > prompt.X {
		t.Fatalf("completion popup not left-aligned to composer: popup=%+v prompt=%+v", popup, prompt)
	}
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus prompt: %v", err)
	}
	tt.Key(0, ui.KeyDown)
	tt.Key(0, ui.KeyUp)
	if len(keys) < 2 || keys[0] != ui.KeyDown || keys[1] != ui.KeyUp {
		t.Fatalf("completion arrows not forwarded to guest: %v", keys)
	}
}

func TestCompletionPopupSingleClickActivatesAndCloseButtonDismisses(t *testing.T) {
	var events []Event
	var keys []ui.Key
	opts := RenderOptions{
		FocusID: "input",
		Emit:    func(ev Event) { events = append(events, ev) },
		SurfaceKey: func(k ui.KeyEvent) bool {
			keys = append(keys, k.Key)
			return true
		},
	}
	tt := ui.NewTester(guestSurfaceView(completionDoc(), opts), 900, 600)
	defer tt.Close()
	if err := tt.Click("resume"); err != nil {
		t.Fatalf("click completion row: %v", err)
	}
	activated := false
	for _, ev := range events {
		if ev.Ev == "activate" && ev.Item == "resume" {
			activated = true
		}
	}
	if !activated {
		t.Fatalf("single click did not activate completion row: %+v", events)
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("click completion close: %v", err)
	}
	if len(keys) == 0 || keys[len(keys)-1] != ui.KeyEscape {
		t.Fatalf("close button did not send Escape: %v", keys)
	}
}

func TestAnchoredModelPickerHasStableSize(t *testing.T) {
	measure := func(items int) (ui.Rect, ui.Rect) {
		tt := ui.NewTester(guestSurfaceView(popupSessionDoc(items), RenderOptions{}), 900, 600)
		defer tt.Close()
		title, ok := tt.Find("Switch Model")
		if !ok {
			t.Fatalf("model picker title missing (%d items): %v", items, tt.Texts())
		}
		first, ok := tt.Find("Model A")
		if !ok {
			t.Fatalf("model row missing (%d items): %v", items, tt.Texts())
		}
		return title, first
	}
	titleOne, firstOne := measure(1)
	titleMany, firstMany := measure(12)
	if abs32f(titleOne.X-titleMany.X) > 2 || abs32f(firstOne.X-firstMany.X) > 2 {
		t.Fatalf("model picker changed anchor with provider model count: one title=%+v row=%+v many title=%+v row=%+v",
			titleOne, firstOne, titleMany, firstMany)
	}
	// Tern fits the sheet to its rows and caps it at 380px.
	if titleOne.W < 500 || titleMany.W < 500 {
		t.Fatalf("model picker width below the 520 minimum: one=%+v many=%+v", titleOne, titleMany)
	}
	if titleMany.Y < titleOne.Y {
		// Anchored above the composer, more rows grow the sheet upward.
	} else {
		t.Fatalf("model picker did not grow upward: one=%+v many=%+v", titleOne, titleMany)
	}
	if titleOne.X > 170 || firstOne.X > 170 {
		t.Fatalf("model picker is centered instead of anchored to composer: title=%+v row=%+v", titleOne, firstOne)
	}
}

func startModelPickerDoc() *Document {
	return tdoc(tnode("root", "col", nil,
		tnode("main", "col", map[string]any{"gap": "sm"},
			tnode("welcome", "card", map[string]any{"role": "zeta.welcome"},
				tnode("brand", "text", map[string]any{"text": "Zeta"}),
			),
		),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("models", "picker", map[string]any{
				"anchor": "composer", "size": "md", "search": "list", "density": "snug",
				"scopeStyle": "rail", "layout": "rows", "preview": "none",
				"placeholder": "Search, @ for roles…", "query": "",
				"scopes": []any{
					map[string]any{"id": "all", "label": "All models", "icon": "list", "count": 2},
					map[string]any{"id": "p1", "label": "okd", "mark": map[string]any{"text": "OK"}},
				},
				"scope": "all",
				"columns": []any{
					map[string]any{"id": "int", "head": "Int", "format": "num", "priority": 4},
					map[string]any{"id": "speed", "head": "t/s", "format": "num", "priority": 3},
				},
				"items": []any{
					map[string]any{"id": "m1", "label": "DeepSeek V4.1 Flash 1214", "mark": map[string]any{"text": "OK"},
						"facts": map[string]any{"int": 31, "speed": 99},
						"chips": []any{map[string]any{"text": "default", "on": true}, map[string]any{"text": "slow"}}},
					map[string]any{"id": "m2", "label": "DeepSeek V4 Flash", "mark": map[string]any{"text": "OK"},
						"facts": map[string]any{"int": 31, "speed": 114}},
				},
				"order": []any{
					map[string]any{"group": "recent", "label": "Recent", "count": 2},
					"m1", "m2",
				},
				"selected": "m1", "current": []any{"m1"},
				"level": map[string]any{
					"label": "Thinking", "detail": "okd/deepseek-v4.1-flash", "value": "max",
					"steps": []any{
						map[string]any{"id": "low", "label": "Low"},
						map[string]any{"id": "max", "label": "Max"},
					},
				},
			}),
		),
	))
}

func TestStartScreenModelPickerDropsBelowComposer(t *testing.T) {
	r := NewRenderer(startModelPickerDoc(), RenderOptions{FocusID: "input"})
	tt := ui.NewTester(func() { r.Mount() }, 1000, 760)
	defer tt.Close()
	first, ok := tt.Find("DeepSeek V4.1 Flash 1214")
	if !ok {
		t.Fatalf("model row missing: %v", tt.Texts())
	}
	prompt, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer prompt missing: %v", tt.Texts())
	}
	if first.Y < prompt.Y+prompt.H {
		t.Fatalf("start-screen model picker did not drop below composer: row=%+v prompt=%+v", first, prompt)
	}
	if first.X > prompt.X+80 {
		t.Fatalf("model picker not left-aligned with composer: row=%+v prompt=%+v", first, prompt)
	}
	if !tt.HasText("Search, @ for roles…") && !tt.HasText("Search") {
		t.Fatalf("picker search placeholder missing: %v", tt.Texts())
	}
	if !tt.HasText("Recent") || !tt.HasText("default") || !tt.HasText("Max") {
		t.Fatalf("picker groups/chips/level missing: %v", tt.Texts())
	}
}

func TestDocumentSharingReusesUnchangedSubtrees(t *testing.T) {
	root := &hostNode{id: "root", kind: "col", children: []string{"main", "dock"}}
	main := &hostNode{id: "main", kind: "col", children: []string{"msg"}, parentID: "root"}
	msg := &hostNode{id: "msg", kind: "text", props: map[string]any{"text": "hello"}, parentID: "main"}
	dock := &hostNode{id: "dock", kind: "col", children: []string{"composer"}, parentID: "root"}
	composer := &hostNode{id: "composer", kind: "editor", props: map[string]any{"text": "/re"}, parentID: "dock"}
	nodes := map[string]*hostNode{
		"root": root, "main": main, "msg": msg, "dock": dock, "composer": composer,
	}
	prev := buildDocument(nodes, "root")
	changed := *composer
	changed.props = map[string]any{"text": "/res"}
	nodes["composer"] = &changed
	next := buildDocumentFrom(nodes, "root", prev)
	if next.Nodes["main"] != prev.Nodes["main"] || next.Nodes["msg"] != prev.Nodes["msg"] {
		t.Fatal("unchanged transcript subtree was rebuilt")
	}
	if next.Nodes["composer"] == prev.Nodes["composer"] || next.Nodes["dock"] == prev.Nodes["dock"] {
		t.Fatal("changed path was not rebuilt")
	}
	if next.Roots[0] == prev.Roots[0] {
		t.Fatal("root should be rebuilt when a child changes")
	}
}

func TestResumePickerActivatesOnSingleClick(t *testing.T) {
	var events []Event
	opts := RenderOptions{Emit: func(ev Event) { events = append(events, ev) }}
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil),
		tnode("dock", "col", nil),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("resume", "picker", map[string]any{
				"role": "zeta.resume", "size": "screen",
				"items": []any{map[string]any{"id": "s1", "label": "Session One"}},
				"order": []any{"s1"},
			}),
		),
	))
	tt := ui.NewTester(guestSurfaceView(doc, opts), 900, 600)
	defer tt.Close()
	if err := tt.Click("Session One"); err != nil {
		t.Fatalf("click resume row: %v", err)
	}
	if !hasEvent(events, func(ev Event) bool { return ev.Ev == "activate" && ev.Item == "s1" }) {
		t.Fatalf("single click did not activate resume row: %+v", events)
	}
}

func startCompletionDoc() *Document {
	return tdoc(tnode("root", "col", nil,
		tnode("main", "col", map[string]any{"gap": "sm"},
			tnode("welcome", "text", map[string]any{"text": "Zeta"}),
		),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("complete", "overlay", map[string]any{
				"role": "zeta.autocomplete", "anchor": map[string]any{"caret": "input"},
			},
				tnode("list", "list", map[string]any{"selected": "resume"},
					tnode("resume", "item", map[string]any{"label": "resume", "detail": "Resume a session"}),
					tnode("rewind", "item", map[string]any{"label": "rewind", "detail": "Rewind a turn"}),
				),
			),
		),
	))
}

func TestRendererRegionUpdateShowsCompletionLayer(t *testing.T) {
	start := guestSessionDoc(tnode("welcome", "text", map[string]any{"text": "Zeta"}))
	r := NewRenderer(start, RenderOptions{FocusID: "input"})
	tt := ui.NewTester(func() { r.Mount() }, 900, 600)
	defer tt.Close()
	if !tt.HasText("Zeta") {
		t.Fatalf("start screen missing: %v", tt.Texts())
	}
	r.SetDocument(startCompletionDoc())
	tt.Frame()
	popup, ok := tt.Find("resume")
	if !ok || popup.W <= 0 || popup.H <= 0 {
		t.Fatalf("completion layer missing or invisible after start-screen update: %+v ok=%v texts=%v", popup, ok, tt.Texts())
	}
	prompt, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer prompt missing: %v", tt.Texts())
	}
	if popup.Y+popup.H > prompt.Y+6 {
		t.Fatalf("completion popup not above composer: popup=%+v prompt=%+v", popup, prompt)
	}
}

func TestModelHubModalFitsSurfaceAndShowsPreview(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("msg", "text", map[string]any{"text": "hello"})),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("hub", "picker", map[string]any{
				"title": "Models", "icon": "cpu", "size": "lg", "preview": "side",
				"placeholder": "Search models…", "query": "",
				"scopes": []any{
					map[string]any{"id": "roles", "label": "Roles", "count": 16},
					map[string]any{"id": "all", "label": "All models", "count": 88},
					map[string]any{"id": "p1", "label": "okd", "group": "Providers", "count": 1},
				},
				"scope": "all",
				"items": []any{
					map[string]any{"id": "m1", "label": "DeepSeek-v4.1-flash-1017", "mark": map[string]any{"text": "OK"},
						"facts": map[string]any{"int": 31, "speed": 99}},
				},
				"order":    []any{"m1"},
				"selected": "m1",
				"total":    88,
				"actions": []any{
					map[string]any{"id": "close", "label": "Close", "end": true},
					map[string]any{"id": "assign", "label": "Assign role", "primary": true},
				},
			}, tnode("preview", "text", map[string]any{"text": "Frontier"})),
		),
	))
	tt := ui.NewTester(guestSurfaceView(doc, RenderOptions{}), 1200, 800)
	defer tt.Close()
	title, ok := tt.Find("Models")
	if !ok {
		t.Fatalf("hub title missing: %v", tt.Texts())
	}
	row, ok := tt.Find("DeepSeek-v4.1-flash-1017")
	if !ok {
		t.Fatalf("hub row missing: %v", tt.Texts())
	}
	preview, ok := tt.Find("Frontier")
	if !ok {
		t.Fatalf("hub preview missing: %v", tt.Texts())
	}
	if title.X < 20 || title.Y < 20 || title.Y > 90 {
		t.Fatalf("hub sheet not inset in the surface: title=%+v", title)
	}
	if row.X-title.X > 300 || preview.X < row.X+200 {
		t.Fatalf("hub sidebar/list/preview not laid out left-to-right: title=%+v row=%+v preview=%+v", title, row, preview)
	}
	if title.X+1120 < row.X || row.X > 1000 {
		t.Fatalf("hub sheet exceeds the 1120 surface width: title=%+v row=%+v", title, row)
	}
}

func TestModePickerModalStaysCompactAndInsideSurface(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("msg", "text", map[string]any{"text": "hello"})),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("mode", "picker", map[string]any{
				"title": "Mode", "icon": "cpu", "size": "md", "preview": "none",
				"placeholder": "Search options…", "query": "",
				"items": []any{
					map[string]any{"id": "plan", "label": "Plan"},
					map[string]any{"id": "goal", "label": "Goal"},
				},
				"order":    []any{"plan", "goal"},
				"selected": "plan",
				"actions": []any{
					map[string]any{"id": "confirm", "label": "Select", "primary": true},
					map[string]any{"id": "close", "label": "Close", "end": true},
				},
			}),
		),
	))
	tt := ui.NewTester(guestSurfaceView(doc, RenderOptions{}), 1000, 700)
	defer tt.Close()
	title, ok := tt.Find("Mode")
	if !ok {
		t.Fatalf("mode picker title missing: %v", tt.Texts())
	}
	item, ok := tt.Find("Plan")
	if !ok {
		t.Fatalf("mode picker item missing: %v", tt.Texts())
	}
	if title.X < 24 || title.X > 400 || title.Y < 60 || title.Y > 100 {
		t.Fatalf("mode modal not centered/top-inset: title=%+v", title)
	}
	if item.X < title.X || item.X > title.X+680 || item.Y <= title.Y {
		t.Fatalf("mode modal item outside sheet: title=%+v item=%+v", title, item)
	}
}

func TestRendererRegionUpdateOpensComposerPickerBelowComposer(t *testing.T) {
	base := guestSessionDoc(tnode("welcome", "card", map[string]any{"role": "zeta.welcome"},
		tnode("brand", "text", map[string]any{"text": "Zeta"}),
	))
	r := NewRenderer(base, RenderOptions{FocusID: "input"})
	tt := ui.NewTester(func() { r.Mount() }, 1000, 760)
	defer tt.Close()
	r.SetDocument(startModelPickerDoc())
	tt.Frame()
	row, ok := tt.Find("DeepSeek V4.1 Flash 1214")
	if !ok {
		t.Fatalf("composer picker did not open when only the layer changed: %v", tt.Texts())
	}
	prompt, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("prompt missing: %v", tt.Texts())
	}
	if row.Y < prompt.Y+prompt.H {
		t.Fatalf("composer picker did not drop below composer after layer-only update: row=%+v prompt=%+v", row, prompt)
	}
}

func TestLayerOverlaysStayInsideSurfaceBelowHeader(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("msg", "text", map[string]any{"text": "hello"})),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("side", "col", nil),
		tnode("layer", "col", nil,
			tnode("mode", "picker", map[string]any{
				"title": "Mode", "icon": "cpu", "size": "md", "preview": "none",
				"placeholder": "Search options…", "query": "",
				"items":    []any{map[string]any{"id": "plan", "label": "Plan"}},
				"order":    []any{"plan"},
				"selected": "plan",
			}),
		),
	))
	tt := ui.NewTester(func() {
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() {
			ui.Box().Style(s.Height(40), s.Width(s.Fill), s.Background(s.Palette.Surface)).Label("Terminal tab bar")
			ui.Column().Style(s.Grow(1), s.MinHeight(s.Px(0)), s.Align(s.Stretch)).Children(func() {
				Render(doc, RenderOptions{})
			})
		})
	}, 1000, 700)
	defer tt.Close()
	title, ok := tt.Find("Mode")
	if !ok {
		t.Fatalf("mode picker missing: %v", tt.Texts())
	}
	if title.Y < 40 {
		t.Fatalf("layer overlay escaped the TSP surface over the terminal header: title=%+v", title)
	}
}

func TestModelPickerAsideRendersFrontierPreview(t *testing.T) {
	doc := startModelPickerDoc()
	layer := doc.Nodes["layer"]
	picker := layer.Children[0]
	picker.Props["preview"] = "aside"
	picker.Children = []*Node{tnode("preview", "section", map[string]any{"head": "Frontier"},
		tnode("frontier-chart", "chart", map[string]any{
			"kind": "scatter", "frontier": "up-left", "xLog": true,
			"xUnit": "$/M", "xLabel": "$/M", "yLabel": "Int", "selected": "m1",
			"summary": "frontier summary",
			"points": []any{
				map[string]any{"id": "m1", "x": 0.1, "y": 31, "group": "okd", "label": "DeepSeek V4.1 Flash 1214", "size": 4},
				map[string]any{"id": "m2", "x": 0.2, "y": 30, "group": "deepseek", "label": "DeepSeek V4 Flash", "size": 2},
				map[string]any{"id": "m3", "x": 1.0, "y": 24, "group": "other", "size": 1},
			},
		}),
	)}
	doc.Nodes["preview"] = picker.Children[0]
	doc.Nodes["frontier-chart"] = picker.Children[0].Children[0]
	r := NewRenderer(doc, RenderOptions{FocusID: "input"})
	tt := ui.NewTester(func() { r.Mount() }, 1200, 760)
	defer tt.Close()
	row, ok := tt.Find("DeepSeek V4.1 Flash 1214")
	if !ok {
		t.Fatalf("model row missing: %v", tt.Texts())
	}
	frontier, ok := tt.Find("Frontier")
	if !ok {
		t.Fatalf("Frontier preview missing: %v", tt.Texts())
	}
	if frontier.X < row.X+300 {
		t.Fatalf("Frontier preview not beside the picker sheet: row=%+v frontier=%+v", row, frontier)
	}
	if !tt.HasText("frontier summary") {
		t.Fatalf("scatter chart did not render: %v", tt.Texts())
	}
}

func TestRendererRegionUpdateKeepsMainControlsAlive(t *testing.T) {
	var events []Event
	opts := RenderOptions{Emit: func(ev Event) { events = append(events, ev) }}
	main := tnode("main", "col", nil,
		tnode("ping", "button", map[string]any{"text": "Ping", "actions": map[string]any{"click": "ping"}}),
	)
	side := tnode("side", "col", nil)
	makeDoc := func(draft string) *Document {
		return tdoc(tnode("root", "col", nil,
			main,
			tnode("dock", "col", nil,
				tnode("composer", "col", map[string]any{"role": "zeta.editor"},
					tnode("line", "row", map[string]any{"role": "zeta.composer.line"},
						tnode("input", "editor", map[string]any{"text": draft, "aria": "Prompt"}),
					),
				),
			),
			side,
			tnode("layer", "col", nil),
		))
	}
	r := NewRenderer(makeDoc("first"), opts)
	tt := ui.NewTester(func() { r.Mount() }, 900, 600)
	defer tt.Close()
	r.SetDocument(makeDoc("second"))
	tt.Frame()
	if !tt.HasText("Ping") || !tt.HasText("Prompt") {
		t.Fatalf("main/dock missing after dock update: %v", tt.Texts())
	}
	rect, _ := tt.Find("Ping")
	if err := tt.Click("Ping"); err != nil {
		t.Fatalf("click main button after dock update (%+v): %v", rect, err)
	}
	if !hasEvent(events, func(ev Event) bool { return ev.Ev == "action" && ev.Act == "ping" }) {
		t.Fatalf("main control lost after dock update: %+v", events)
	}
}

func TestComposerKeepsLocalEditStateAcrossLayerUpdate(t *testing.T) {
	var events []Event
	opts := RenderOptions{FocusID: "input", Emit: func(ev Event) { events = append(events, ev) }}
	makeDoc := func(layerChild *Node) *Document {
		layer := tnode("layer", "col", nil)
		if layerChild != nil {
			layer.Children = []*Node{layerChild}
		}
		return tdoc(tnode("root", "col", nil,
			tnode("main", "col", nil, tnode("msg", "text", map[string]any{"text": "hello"})),
			tnode("dock", "col", nil,
				tnode("composer", "col", map[string]any{"role": "zeta.editor"},
					tnode("line", "row", map[string]any{"role": "zeta.composer.line"},
						tnode("input", "editor", map[string]any{"text": "first", "aria": "Prompt"}),
					),
				),
			),
			tnode("side", "col", nil),
			layer,
		))
	}
	r := NewRenderer(makeDoc(nil), opts)
	tt := ui.NewTester(func() { r.Mount() }, 900, 600)
	defer tt.Close()
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus prompt: %v", err)
	}
	tt.Type("X")
	tt.Frame()
	// A layer-only update (e.g. completion popup or picker echo) must not
	// rebuild the dock composer and discard its local editing state.
	popup := tnode("complete", "overlay", map[string]any{
		"role": "zeta.autocomplete", "anchor": map[string]any{"caret": "input"},
	},
		tnode("list", "list", map[string]any{"selected": "resume"},
			tnode("i1", "item", map[string]any{"label": "resume"}),
		),
	)
	r.SetDocument(makeDoc(popup))
	tt.Frame()
	tt.Type("Y")
	tt.Frame()
	found := false
	for _, ev := range events {
		if ev.Ev == "editor" || ev.Ev == "change" {
			if text, _ := ev.Fields["text"].(string); text == "firstXY" {
				found = true
			}
		}
	}
	if !found {
		t.Fatalf("composer lost local edit state across layer update: events=%+v", events)
	}
}

// Hidden modal layer children stay in the guest document after a picker or
// overlay closes. They must not mount a full-surface modal backdrop that
// swallows clicks meant for the main surface.
func TestHiddenLayerChildrenDoNotBlockSurfaceClicks(t *testing.T) {
	cases := []struct {
		name  string
		child *Node
	}{
		{
			name: "hidden modal overlay",
			child: tnode("ghost", "overlay", map[string]any{"head": "Ghost", "modal": true, "hidden": true},
				tnode("body", "text", map[string]any{"text": "body"})),
		},
		{
			name: "hidden modal picker",
			child: tnode("ghost-picker", "picker", map[string]any{
				"title": "Ghost", "modal": true, "hidden": true,
				"items": []any{map[string]any{"id": "a", "label": "A"}},
				"order": []any{"a"},
			}),
		},
		{
			name: "visible composer popup only",
			child: tnode("popup", "overlay", map[string]any{"anchor": "composer", "role": "zeta.autocomplete"},
				tnode("row", "button", map[string]any{"text": "Choice", "actions": map[string]any{"click": "choose"}})),
		},
		{
			name: "non-modal overlay",
			child: tnode("note", "overlay", map[string]any{"head": "Note"},
				tnode("body", "text", map[string]any{"text": "body"})),
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var events []Event
			opts := RenderOptions{Emit: func(ev Event) { events = append(events, ev) }}
			doc := tdoc(tnode("root", "col", nil,
				tnode("main", "col", nil,
					tnode("ping", "button", map[string]any{"text": "Ping", "actions": map[string]any{"click": "ping"}}),
				),
				tnode("dock", "col", nil,
					tnode("composer", "col", map[string]any{"role": "zeta.editor"},
						tnode("line", "row", map[string]any{"role": "zeta.composer.line"},
							tnode("input", "editor", map[string]any{"text": "hi", "aria": "Prompt"}),
						),
					),
				),
				tnode("side", "col", nil),
				tnode("layer", "col", nil, tc.child),
			))
			r := NewRenderer(doc, opts)
			tt := ui.NewTester(func() { r.Mount() }, 900, 600)
			defer tt.Close()
			if err := tt.Click("Ping"); err != nil {
				t.Fatalf("click Ping with %s in layer: %v", tc.name, err)
			}
			if !hasEvent(events, func(ev Event) bool { return ev.Ev == "action" && ev.Act == "ping" }) {
				t.Fatalf("main button lost with %s in layer: %+v", tc.name, events)
			}
		})
	}
}
