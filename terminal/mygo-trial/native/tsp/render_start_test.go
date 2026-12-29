// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"image/color"
	"strings"
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// guestWelcomeNode builds the real guest welcome card: the bare lockup image
// blob beside the guest's own wordmark, the version row and an optional tip.
func guestWelcomeNode(blobID, tip string) *Node {
	children := []*Node{
		tnode("lockup", "row", map[string]any{
			"role": "zeta.welcome.lockup", "justify": "center", "align": "center", "gap": "md",
		},
			tnode("logo", "image", map[string]any{
				"role": "zeta.welcome.logo", "blob": blobID, "alt": "Zeta", "w": 28,
			}),
			tnode("mark", "col", map[string]any{"role": "zeta.welcome.mark"},
				tnode("wordmark", "text", map[string]any{
					"role":  "zeta.welcome.wordmark",
					"spans": []any{map[string]any{"t": "zeta", "s": "strong"}},
					"wrap":  "none",
				}),
			),
		),
		tnode("version-row", "row", map[string]any{
			"role": "zeta.welcome.version-row", "justify": "center", "align": "center",
		},
			tnode("version", "text", map[string]any{
				"role":  "zeta.welcome.version",
				"spans": []any{map[string]any{"t": "v1.2.3", "s": "dim mono"}},
				"wrap":  "none",
			}),
		),
	}
	if tip != "" {
		children = append(children, tnode("tip", "row", map[string]any{
			"role": "zeta.welcome.tip", "align": "start", "gap": "sm",
		},
			tnode("tip-icon", "icon", map[string]any{"role": "zeta.welcome.tip-icon", "name": "lightbulb"}),
			tnode("tip-text", "text", map[string]any{"role": "zeta.welcome.tip-text", "text": tip, "wrap": "word"}),
		))
	}
	return tnode("welcome", "card", map[string]any{"role": "zeta.welcome"}, children...)
}

// guestComposerNode builds the composer the guest keeps in the dock on both a
// fresh session and a normal transcript.
func guestComposerNode() *Node {
	return tnode("composer", "col", map[string]any{"role": "zeta.editor"},
		tnode("context", "meter", map[string]any{
			"role": "zeta.composer.context", "style": "bar", "value": 0.42,
			"thresholds": map[string]any{"warn": 0.4, "bad": 0.9},
			"label":      "42%", "total": "200K",
			"title":   "Context 42% used\n20,000 of 200,000 tokens",
			"actions": map[string]any{"click": "status.context"},
		}),
		tnode("line", "row", map[string]any{"role": "zeta.composer.line", "align": "start", "gap": "sm"},
			tnode("input", "editor", map[string]any{"text": "", "aria": "Prompt", "maxLines": 3}),
		),
		tnode("bar", "row", map[string]any{"role": "zeta.composer.bar", "align": "center", "gap": "sm"},
			tnode("model", "row", map[string]any{
				"role": "zeta.composer.model", "align": "center", "gap": "xs",
				"title": "Switch model  m", "actions": map[string]any{"click": "status.model"},
			},
				tnode("model-icon", "icon", map[string]any{"name": "model"}),
				tnode("model-name", "text", map[string]any{
					"spans": []any{map[string]any{"t": "gpt-5", "s": "strong"}},
					"wrap":  "none",
				}),
				tnode("model-chev", "icon", map[string]any{"name": "chev"}),
			),
			tnode("effort", "row", map[string]any{
				"role": "zeta.composer.effort", "align": "center", "gap": "xs",
				"title": "Thinking effort", "actions": map[string]any{"click": "thinking.cycle"},
			},
				tnode("effort-glyph", "effort", map[string]any{"level": "high"}),
				tnode("effort-level", "text", map[string]any{"text": "high", "wrap": "none"}),
			),
			tnode("extras", "status", map[string]any{
				"role": "zeta.composer.extras", "transparent": true, "grow": 1,
			},
				tnode("fact-repo", "seg", map[string]any{
					"role": "zeta.composer.fact", "side": "left", "priority": 3, "icon": "folder",
					"spans": []any{map[string]any{"t": "repo", "s": "muted"}},
				}),
				tnode("fact-git", "seg", map[string]any{
					"role": "zeta.composer.fact", "side": "right", "priority": 2, "icon": "git",
					"spans":   []any{map[string]any{"t": "main", "s": "muted"}},
					"actions": map[string]any{"click": "status.git"},
				}),
			),
			tnode("usage", "text", map[string]any{
				"role": "zeta.composer.usage", "text": "$0.12", "wrap": "none",
				"actions": map[string]any{"click": "status.cost"},
			}),
			tnode("send", "kbd", map[string]any{
				"role": "zeta.composer.send", "keys": []any{"enter"},
				"title": "Send  ⏎", "actions": map[string]any{"click": "submit"},
			}),
		),
		tnode("info", "row", map[string]any{
			"role": "zeta.composer.info", "align": "center", "gap": "sm", "tone": "muted",
		},
			tnode("info-tokens", "text", map[string]any{
				"role": "zeta.composer.info.tokens", "text": "12 tok", "wrap": "none",
			}),
		),
	)
}

// guestSessionDoc builds a full surface root like the reconciler emits: a
// main region with the welcome card (or transcript messages), the composer in
// dock, and always-present empty side/layer columns.
func guestSessionDoc(welcome *Node, messages ...*Node) *Document {
	mainChildren := make([]*Node, 0, 1+len(messages))
	if welcome != nil {
		mainChildren = append(mainChildren, welcome)
	}
	mainChildren = append(mainChildren, messages...)
	return tdoc(tnode("root", "col", nil,
		tnode("main", "col", map[string]any{"gap": "sm"}, mainChildren...),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("side", "col", nil),
		tnode("layer", "col", nil),
	))
}

func guestRenderOptions(t *testing.T) RenderOptions {
	t.Helper()
	return RenderOptions{
		Conversation: true,
		Blobs: map[string]Blob{
			"logo-blob": {Mime: "image/png", Bytes: tinyPNG(t)},
		},
	}
}

// guestSurfaceView mounts a region document the way the shell does: in a
// grown column inside a pane-height column, with Render called directly (no
// extra root gap/padding around the surface).
func guestSurfaceView(doc *Document, opts RenderOptions) func() {
	return func() {
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() {
			ui.Column().Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch),
			).Children(func() {
				Render(doc, opts)
			})
		})
	}
}

func countText(texts []string, want string) int {
	count := 0
	for _, text := range texts {
		if text == want {
			count++
		}
	}
	return count
}

// TestEmptySideRegionReservesNoRail covers the reconciler's always-present
// empty side column: it must not reserve the 280 DIP default rail.
func TestEmptySideRegionReservesNoRail(t *testing.T) {
	withEmptySide := guestSessionDoc(nil, tnode("msg", "text", map[string]any{"text": "hello"}))
	withoutSide := tdoc(tnode("root", "col", nil,
		tnode("main", "col", map[string]any{"gap": "sm"}, tnode("msg", "text", map[string]any{"text": "hello"})),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("layer", "col", nil),
	))
	_, _, side, _, ok := splitRegions(withEmptySide.Roots[0])
	if !ok {
		t.Fatal("region root with empty side was not recognised as regions")
	}
	if side != nil {
		t.Fatal("empty side region was kept")
	}
	hiddenSide := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("msg", "text", map[string]any{"text": "hello"})),
		tnode("dock", "col", nil, guestComposerNode()),
		tnode("side", "col", nil, tnode("hidden", "text", map[string]any{"text": "hidden", "hidden": true})),
		tnode("layer", "col", nil),
	))
	if _, _, side, _, _ = splitRegions(hiddenSide.Roots[0]); side != nil {
		t.Fatal("hidden-only side region was kept")
	}
	opts := guestRenderOptions(t)
	tt := ui.NewTester(guestSurfaceView(withEmptySide, opts), 900, 400)
	defer tt.Close()
	withRect, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing: %v", tt.Texts())
	}
	tt2 := ui.NewTester(guestSurfaceView(withoutSide, opts), 900, 400)
	defer tt2.Close()
	withoutRect, ok := tt2.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing without side: %v", tt2.Texts())
	}
	if withRect != withoutRect {
		t.Fatalf("empty side changed the composer layout: %+v vs %+v", withRect, withoutRect)
	}
}

// TestWelcomeOnlyMainCentersHeroAndTranscriptReturnsTop covers the real guest
// start shape: one welcome card in main is centered horizontally and
// vertically, while real transcript rows return to the top-aligned scroll.
func TestWelcomeOnlyMainCentersHeroAndTranscriptReturnsTop(t *testing.T) {
	opts := guestRenderOptions(t)
	const width, height = 900, 560
	startDoc := guestSessionDoc(guestWelcomeNode("logo-blob", "Tip text"))
	startTT := ui.NewTester(guestSurfaceView(startDoc, opts), width, height)
	defer startTT.Close()

	wordmark, ok := startTT.Find("zeta")
	if !ok {
		t.Fatalf("welcome wordmark missing: %v", startTT.Texts())
	}
	if _, ok := startTT.Find("v1.2.3"); !ok {
		t.Fatalf("welcome version missing: %v", startTT.Texts())
	}
	logo, ok := startTT.Find("Zeta")
	if !ok {
		t.Fatalf("welcome logo missing: %v", startTT.Texts())
	}
	if _, ok := startTT.Find("Tip text"); !ok {
		t.Fatalf("welcome tip missing: %v", startTT.Texts())
	}
	prompt, ok := startTT.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing: %v", startTT.Texts())
	}
	lockupCentre := (logo.X + (wordmark.X + wordmark.W)) / 2
	if lockupCentre < width/2-2 || lockupCentre > width/2+2 {
		t.Fatalf("welcome hero not centered horizontally: lockupCentre=%v logo=%+v wordmark=%+v", lockupCentre, logo, wordmark)
	}
	if _, ok := startTT.Find("42% 200K"); !ok {
		t.Fatalf("composer context meter missing: %v", startTT.Texts())
	}
	// The new-conversation hero and composer are one centered stack, like the
	// TUI first screen and upstream's TSP start surface.
	stackTop := min(logo.Y, wordmark.Y)
	stackBottom := prompt.Y + prompt.H
	stackCentre := (stackTop + stackBottom) / 2
	if stackCentre < height/2-70 || stackCentre > height/2+70 {
		t.Fatalf("start screen stack not centered: centre=%v windowCentre=%v logo=%+v prompt=%+v", stackCentre, height/2, logo, prompt)
	}
	if prompt.Y < height/4 || prompt.Y+prompt.H > height*4/5 {
		t.Fatalf("start composer not part of the centered first screen: %+v", prompt)
	}
	// Tern Reader draws the welcome directly on the page: the card area has
	// the page background, not a framed CardBg panel.
	img := startTT.Image()
	bg := img.RGBAAt(5, 5)
	if got := img.RGBAAt(int(logo.X)-120, int(logo.Y+logo.H/2)); got != bg {
		t.Fatalf("welcome card draws a framed background: %v vs page %v", got, bg)
	}

	// Real transcript content returns main to a top-aligned scroll and pins
	// the composer under it.
	msgDoc := guestSessionDoc(nil, tnode("msg", "text", map[string]any{"text": "hello transcript"}))
	msgTT := ui.NewTester(guestSurfaceView(msgDoc, opts), width, height)
	defer msgTT.Close()
	msg, ok := msgTT.Find("hello transcript")
	if !ok {
		t.Fatalf("transcript message missing: %v", msgTT.Texts())
	}
	if msg.Y > 40 {
		t.Fatalf("transcript message not top-aligned: %+v", msg)
	}
	msgPrompt, ok := msgTT.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing after transcript: %v", msgTT.Texts())
	}
	if msgPrompt.Y < prompt.Y+40 {
		t.Fatalf("composer did not move to the bottom dock after transcript: start=%+v transcript=%+v", prompt, msgPrompt)
	}
	if msgPrompt.Y+msgPrompt.H > height+0.5 {
		t.Fatalf("composer not pinned at the bottom: %+v", msgPrompt)
	}
}

// TestWelcomeLogoBlobRendersBareAtDeclaredWidth covers the Tern welcome logo:
// the blob draws at the declared 28 DIP width with no card chrome and no
// invented wordmark text.
func TestWelcomeLogoBlobRendersBareAtDeclaredWidth(t *testing.T) {
	opts := guestRenderOptions(t)
	doc := guestSessionDoc(guestWelcomeNode("logo-blob", "Tip text"))
	tt := ui.NewTester(guestSurfaceView(doc, opts), 900, 560)
	defer tt.Close()
	logo, ok := tt.Find("Zeta")
	if !ok {
		t.Fatalf("welcome logo missing: %v", tt.Texts())
	}
	if logo.W < 27.5 || logo.W > 28.5 {
		t.Fatalf("welcome logo width = %v, want the declared 28 DIP", logo.W)
	}
	texts := strings.Join(tt.Texts(), " ")
	for _, invented := range []string{"Zeta Code", "ZETA"} {
		if strings.Contains(texts, invented) {
			t.Fatalf("welcome logo invented %q: %v", invented, tt.Texts())
		}
	}
}

// TestComposerParityAndTernCardLayout checks the start/composer layout: the
// composer card stays inside the dock's centered ~736 DIP measure on a wide
// pane, sits in the centered first screen on a new conversation, stays
// fill-safe on a narrow one, and pins to the bottom once a transcript exists.
func TestComposerParityAndTernCardLayout(t *testing.T) {
	opts := guestRenderOptions(t)
	startDoc := guestSessionDoc(guestWelcomeNode("logo-blob", "Tip text"))
	startTT := ui.NewTester(guestSurfaceView(startDoc, opts), 1000, 600)
	defer startTT.Close()
	startPrompt, ok := startTT.Find("Prompt")
	if !ok {
		t.Fatalf("start composer missing: %v", startTT.Texts())
	}
	if startPrompt.X < 120 || startPrompt.X+startPrompt.W > 880 {
		t.Fatalf("composer not centered inside the 736 DIP dock: %+v", startPrompt)
	}
	if startPrompt.W > 740 {
		t.Fatalf("composer wider than the 736 DIP dock content: %+v", startPrompt)
	}
	if startPrompt.Y < 200 || startPrompt.Y+startPrompt.H > 480 {
		t.Fatalf("start composer not centered on the first screen: %+v", startPrompt)
	}

	narrowDoc := guestSessionDoc(nil, tnode("msg", "text", map[string]any{"text": "hello"}))
	narrowTT := ui.NewTester(guestSurfaceView(narrowDoc, opts), 380, 420)
	defer narrowTT.Close()
	narrowPrompt, ok := narrowTT.Find("Prompt")
	if !ok {
		t.Fatalf("narrow composer missing: %v", narrowTT.Texts())
	}
	if narrowPrompt.X < 0 || narrowPrompt.X+narrowPrompt.W > 380.5 {
		t.Fatalf("composer overflowed the narrow pane: %+v", narrowPrompt)
	}
	if narrowPrompt.Y+narrowPrompt.H > 420.5 {
		t.Fatalf("composer not bottom-pinned with a transcript: %+v", narrowPrompt)
	}
}

// TestComposerContextMeterIsCompactAndSingleLabel checks the composer context
// meter: one compact 11px inline row with a single visible label and total,
// no duplicate accessible label and a thin hairline rail instead of an 8px
// accent bar.
func TestComposerContextMeterIsCompactAndSingleLabel(t *testing.T) {
	opts := guestRenderOptions(t)
	doc := guestSessionDoc(guestWelcomeNode("logo-blob", "Tip text"))
	tt := ui.NewTester(guestSurfaceView(doc, opts), 900, 560)
	defer tt.Close()
	meter, ok := tt.Find("42% 200K")
	if !ok {
		t.Fatalf("compact meter label row missing: %v", tt.Texts())
	}
	label, ok := tt.Find("42%")
	if !ok {
		t.Fatalf("meter label missing: %v", tt.Texts())
	}
	total, ok := tt.Find("200K")
	if !ok {
		t.Fatalf("meter total missing: %v", tt.Texts())
	}
	if meter.H > 24 {
		t.Fatalf("context meter is not compact: %+v", meter)
	}
	if abs32f(label.Y-total.Y) > 2 || abs32f(label.H-total.H) > 2 {
		t.Fatalf("meter label/total not on one inline row: label=%+v total=%+v", label, total)
	}
	if label.H > 18 || total.H > 18 {
		t.Fatalf("meter label/total not 11px: label=%+v total=%+v", label, total)
	}
	texts := tt.Texts()
	if got := countText(texts, "42%"); got != 1 {
		t.Fatalf("context label appears %d times, want 1: %v", got, texts)
	}
	if got := countText(texts, "200K"); got != 1 {
		t.Fatalf("context total appears %d times, want 1: %v", got, texts)
	}
	if got := countText(texts, "gpt-5"); got != 1 {
		t.Fatalf("model label appears %d times, want 1: %v", got, texts)
	}
}

// TestComposerBarSingleRowAndControlsClickable covers the composer bar: model,
// effort, extras segments, usage and send stay on one horizontal row, and the
// controls remain clickable targets emitting their guest actions.
func TestComposerBarSingleRowAndControlsClickable(t *testing.T) {
	opts, events := collectEvents()
	opts.Conversation = true
	opts.Blobs = guestRenderOptions(t).Blobs
	doc := guestSessionDoc(guestWelcomeNode("logo-blob", "Tip text"))
	tt := ui.NewTester(guestSurfaceView(doc, opts), 900, 560)
	defer tt.Close()
	// Extras segments must all be on the bar row, never stacked vertically.
	labels := []string{"gpt-5", "high", "repo", "main", "$0.12", "Send  ⏎"}
	var rowY float32
	for i, label := range labels {
		rect, ok := tt.Find(label)
		if !ok {
			t.Fatalf("composer control %q missing: %v", label, tt.Texts())
		}
		cy := rect.Y + rect.H/2
		if i == 0 {
			rowY = cy
			continue
		}
		if abs32f(cy-rowY) > 8 {
			t.Fatalf("composer control %q not on the bar row: y=%v want %v (rect %+v)", label, cy, rowY, rect)
		}
	}
	if err := tt.Click("gpt-5"); err != nil {
		t.Fatalf("click model chip: %v", err)
	}
	if err := tt.Click("high"); err != nil {
		t.Fatalf("click effort chip: %v", err)
	}
	if err := tt.Click("42%"); err != nil {
		t.Fatalf("click context meter: %v", err)
	}
	if err := tt.Click("main"); err != nil {
		t.Fatalf("click status segment: %v", err)
	}
	if err := tt.Click("$0.12"); err != nil {
		t.Fatalf("click usage: %v", err)
	}
	if err := tt.Click("Send  ⏎"); err != nil {
		t.Fatalf("click send: %v", err)
	}
	for _, want := range []string{"status.model", "thinking.cycle", "status.context", "status.git", "status.cost", "submit"} {
		if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "action" && ev.Act == want }) {
			t.Errorf("missing click action %q: %+v", want, *events)
		}
	}
}

// TestWelcomeHeroRespectsReadableWidth keeps the centered welcome hero from
// stretching into an unreadable line on a wide pane.
func TestWelcomeHeroRespectsReadableWidth(t *testing.T) {
	opts := guestRenderOptions(t)
	longTip := strings.Repeat("Keep the welcome readable on a wide pane. ", 12)
	doc := guestSessionDoc(guestWelcomeNode("logo-blob", longTip))
	tt := ui.NewTester(guestSurfaceView(doc, opts), 1320, 640)
	defer tt.Close()
	logo, ok := tt.Find("Zeta")
	if !ok {
		t.Fatalf("welcome logo missing: %v", tt.Texts())
	}
	wordmark, ok := tt.Find("zeta")
	if !ok {
		t.Fatalf("welcome wordmark missing: %v", tt.Texts())
	}
	if centre := (logo.X + wordmark.X + wordmark.W) / 2; centre < 658 || centre > 662 {
		t.Fatalf("wide welcome hero not centered: centre=%v", centre)
	}
	tip, ok := tt.Find(longTip)
	if !ok {
		// Wrapped text is one element and keeps the full text in its label.
		tip, ok = tt.Find(strings.TrimSpace(longTip))
	}
	if !ok {
		t.Fatalf("long tip missing: %v", tt.Texts())
	}
	if tip.W > welcomeMaxWidth+1 {
		t.Fatalf("welcome tip is %v wide, want <= %d", tip.W, welcomeMaxWidth)
	}
}

// TestCompactMeterThresholds covers the compact context meter's warn/bad
// thresholds changing the thin fill ink while staying one compact row.
func TestCompactMeterThresholds(t *testing.T) {
	renderMeter := func(thresholds map[string]any) (ui.Rect, color.RGBA, color.RGBA) {
		t.Helper()
		doc := tdoc(tnode("root", "col", nil,
			tnode("meter", "meter", map[string]any{
				"role": "zeta.composer.context", "value": 0.42,
				"thresholds": thresholds, "label": "42%", "total": "200K",
			}),
		))
		tt := ui.NewTester(guestSurfaceView(doc, RenderOptions{}), 400, 80)
		defer tt.Close()
		rect, ok := tt.Find("42% 200K")
		if !ok {
			t.Fatalf("compact meter missing: %v", tt.Texts())
		}
		label, ok := tt.Find("42%")
		if !ok {
			t.Fatalf("compact meter label missing: %v", tt.Texts())
		}
		img := tt.Image()
		cy := int(rect.Y + rect.H/2)
		filled := img.RGBAAt(int(rect.X)+2, cy)
		unfilled := img.RGBAAt(int(label.X)-10, cy)
		return rect, filled, unfilled
	}
	normal, normalFill, normalRail := renderMeter(map[string]any{"warn": 0.9, "bad": 0.95})
	warn, warnFill, _ := renderMeter(map[string]any{"warn": 0.4, "bad": 0.9})
	bad, badFill, _ := renderMeter(map[string]any{"warn": 0.4, "bad": 0.3})
	if normal.H > 24 || warn.H > 24 || bad.H > 24 {
		t.Fatalf("compact meter grew: normal=%+v warn=%+v bad=%+v", normal, warn, bad)
	}
	if normal.W != warn.W || normal.W != bad.W {
		t.Fatalf("thresholds changed compact meter width: %+v %+v %+v", normal, warn, bad)
	}
	if normalFill == normalRail {
		t.Fatalf("compact meter fill is indistinguishable from its rail: %v", normalFill)
	}
	if normalFill == warnFill || warnFill == badFill || normalFill == badFill {
		t.Fatalf("compact meter thresholds did not change fill ink: normal=%v warn=%v bad=%v", normalFill, warnFill, badFill)
	}
}

// TestLegacyStartScreenStillRenders keeps the older zeta.start.screen tree
// working while the guest moves to the welcome card in main.
func TestLegacyStartScreenStillRenders(t *testing.T) {
	opts, events := collectEvents()
	opts.Blobs = guestRenderOptions(t).Blobs
	start := tnode("start", "col", map[string]any{"role": "zeta.start.screen", "grow": 1},
		tnode("lockup", "row", map[string]any{
			"role": "zeta.welcome.lockup", "justify": "center", "align": "center", "gap": "md",
		},
			tnode("logo", "image", map[string]any{
				"role": "zeta.welcome.logo", "blob": "logo-blob", "alt": "Zeta", "w": 28,
			}),
			tnode("wordmark", "text", map[string]any{
				"role": "zeta.welcome.wordmark", "spans": []any{map[string]any{"t": "zeta", "s": "strong"}},
			}),
		),
		tnode("version-row", "row", map[string]any{
			"role": "zeta.welcome.version-row", "justify": "center", "align": "center",
		},
			tnode("version", "text", map[string]any{
				"role":  "zeta.welcome.version",
				"spans": []any{map[string]any{"t": "v1.2.3", "s": "dim mono"}},
			}),
		),
		tnode("card", "col", map[string]any{"role": "zeta.start.card"}, guestComposerNode()),
		tnode("footer", "row", map[string]any{"role": "zeta.start.footer"},
			tnode("path", "text", map[string]any{"role": "zeta.start.path", "text": "repo /tmp"}),
		),
	)
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil),
		tnode("dock", "col", nil, start),
		tnode("side", "col", nil),
		tnode("layer", "col", nil),
	))
	tt := ui.NewTester(guestSurfaceView(doc, opts), 900, 560)
	defer tt.Close()
	for _, want := range []string{"zeta", "v1.2.3", "Prompt", "gpt-5", "Send  ⏎", "repo /tmp"} {
		if !tt.HasText(want) {
			t.Fatalf("legacy start screen missing %q: %v", want, tt.Texts())
		}
	}
	if err := tt.Click("Send  ⏎"); err != nil {
		t.Fatalf("click legacy start send: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "action" && ev.Act == "submit" }) {
		t.Fatalf("legacy start send did not emit submit: %+v", *events)
	}
}

func abs32f(v float32) float32 {
	if v < 0 {
		return -v
	}
	return v
}
