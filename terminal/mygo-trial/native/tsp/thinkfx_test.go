// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"bytes"
	"math"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/thinkfx"
)

func fxComposerNode(level, fx string) *Node {
	effortProps := map[string]any{"level": level}
	if fx != "" {
		effortProps["fx"] = fx
	}
	return tnode("composer", "col", map[string]any{"role": "zeta.editor"},
		tnode("line", "row", map[string]any{"role": "zeta.composer.line"},
			tnode("input", "editor", map[string]any{"text": "", "aria": "Prompt"}),
		),
		tnode("bar", "row", map[string]any{"role": "zeta.composer.bar"},
			tnode("model", "row", map[string]any{"role": "zeta.composer.model"},
				tnode("effort", "effort", effortProps),
			),
		),
	)
}

func fxPickerNode(value, fx string) *Node {
	level := map[string]any{
		"label": "Thinking",
		"value": value,
		"steps": []any{
			map[string]any{"id": "off", "label": "Off"},
			map[string]any{"id": "low", "label": "Low"},
			map[string]any{"id": "medium", "label": "Medium"},
			map[string]any{"id": "high", "label": "High"},
		},
	}
	if fx != "" {
		level["fx"] = fx
	}
	return tnode("picker", "picker", map[string]any{
		"anchor": "composer", "size": "md", "density": "snug", "layout": "rows", "noun": "models",
		"title": "Switch Model",
		"items": []any{
			map[string]any{"id": "m1", "label": "Model A"},
			map[string]any{"id": "m2", "label": "Model B"},
		},
		"order":    []any{"m1", "m2"},
		"selected": "m1",
		"level":    level,
	})
}

func fxSessionDoc(level, fx string, pickerValue, pickerFx string) *Document {
	layerChildren := []*Node{}
	if pickerValue != "" {
		layerChildren = append(layerChildren, fxPickerNode(pickerValue, pickerFx))
	}
	return tdoc(tnode("root", "col", nil,
		tnode("main", "col", map[string]any{"gap": "sm"},
			tnode("msg", "text", map[string]any{"text": "hello"}),
		),
		tnode("dock", "col", nil, fxComposerNode(level, fx)),
		tnode("side", "col", nil),
		tnode("layer", "col", nil, layerChildren...),
	))
}

func renderFX(t *testing.T, doc *Document, opts RenderOptions, w, h float32) (*Renderer, *ui.Tester) {
	t.Helper()
	r := NewRenderer(doc, opts)
	tt := ui.NewTester(func() { r.Mount() }, w, h)
	tt.Frame()
	return r, tt
}

func TestThemeOffLeavesPickerAndBorderUnchanged(t *testing.T) {
	noFx := fxSessionDoc("high", "", "low", "")
	offFx := fxSessionDoc("high", "off", "low", "off")

	r1, tt1 := renderFX(t, noFx, RenderOptions{}, 1000, 760)
	defer tt1.Close()
	r2, tt2 := renderFX(t, offFx, RenderOptions{}, 1000, 760)
	defer tt2.Close()
	tt1.Advance(50 * time.Millisecond)
	tt2.Advance(50 * time.Millisecond)

	if r1.shared.fxEnabled.Peek() || r2.shared.fxEnabled.Peek() {
		t.Fatal("theme off enabled the element border")
	}
	if r1.shared.fxBorder != nil || r2.shared.fxBorder != nil {
		t.Fatal("theme off allocated a border scene")
	}
	if tt1.Animating() || tt2.Animating() {
		t.Fatal("theme off requested animation frames")
	}
	if !bytes.Equal(tt1.Image().Pix, tt2.Image().Pix) {
		t.Fatal("fx:\"off\" changed the rendered pixels")
	}
}

func TestThemeOnPickerDrawsElementAndPreservesLevelActions(t *testing.T) {
	doc := fxSessionDoc("low", "", "low", "water")
	var events []Event
	opts := RenderOptions{Emit: func(ev Event) { events = append(events, ev) }}
	r, tt := renderFX(t, doc, opts, 1000, 760)
	defer tt.Close()
	tt.Advance(120 * time.Millisecond)

	if !r.shared.fxEnabled.Peek() {
		t.Fatal("theme on did not enable the border")
	}
	if r.shared.fxBorder == nil {
		t.Fatal("theme on did not create a border scene")
	}
	if got := r.shared.fxBorder.Drawn(); got != ([5]bool{false, true, false, false, false}) {
		t.Fatalf("picker Water selected drew %v, want only Water", got)
	}
	// The enabled scene keeps animating: time advances and the frame changes.
	before := tt.Image()
	tt.Advance(200 * time.Millisecond)
	tt.Frame()
	if bytes.Equal(before.Pix, tt.Image().Pix) {
		t.Fatal("enabled element scene did not animate")
	}

	// The taller element slider still maps pointer x to the same steps.
	label, ok := tt.Find("Thinking")
	if !ok {
		t.Fatalf("level label missing: %v", tt.Texts())
	}
	active, ok := tt.Find("Low")
	if !ok {
		t.Fatalf("active level missing: %v", tt.Texts())
	}
	y := label.Y + label.H/2
	left := label.X + label.W + 12 + 2
	right := active.X - 12 - 2
	tt.ClickAt(ui.Point{X: right, Y: y})
	tt.Frame()
	if len(events) == 0 {
		t.Fatal("clicking the element slider emitted no action")
	}
	last := events[len(events)-1]
	if last.Ev != "action" || last.Act != "level" || last.Value != "high" {
		t.Fatalf("right-end click event = %+v, want action level=high", last)
	}

	// The guest applies the action by publishing a new document.
	updated := fxSessionDoc("low", "", "high", "water")
	r.SetDocument(updated)
	tt.Frame()
	if !tt.HasText("High") {
		t.Fatalf("picker did not show the new active level: %v", tt.Texts())
	}
	tt.ClickAt(ui.Point{X: left, Y: y})
	tt.Frame()
	last = events[len(events)-1]
	if last.Ev != "action" || last.Act != "level" || last.Value != "off" {
		t.Fatalf("left-end click event = %+v, want action level=off", last)
	}
}

func TestThinkingBorderOnlyStripsAndReservesGutter(t *testing.T) {
	offDoc := fxSessionDoc("high", "", "", "")
	onDoc := fxSessionDoc("high", "water", "", "")
	rOff, ttOff := renderFX(t, offDoc, RenderOptions{}, 900, 600)
	defer ttOff.Close()
	rOn, ttOn := renderFX(t, onDoc, RenderOptions{}, 900, 600)
	defer ttOn.Close()
	ttOff.Advance(60 * time.Millisecond)
	ttOn.Advance(60 * time.Millisecond)

	if rOff.shared.fxBorder != nil {
		t.Fatal("off document created a border")
	}
	if rOn.shared.fxBorder == nil {
		t.Fatal("on document has no border")
	}
	if got := rOn.shared.fxBorder.Drawn(); got != ([5]bool{false, true, false, false, false}) {
		t.Fatalf("border drew %v, want only Water", got)
	}
	offImg, onImg := ttOff.Image(), ttOn.Image()
	// Top edge (no top strip) stays the page background; left and bottom strips change.
	top := offImg.RGBAAt(450, 2)
	if onImg.RGBAAt(450, 2) != top {
		t.Fatal("border drew on the top edge; only left/right/bottom strips are allowed")
	}
	if onImg.RGBAAt(18, 300) == offImg.RGBAAt(18, 300) {
		t.Fatal("left border strip was not painted")
	}
	if onImg.RGBAAt(450, 585) == offImg.RGBAAt(450, 585) {
		t.Fatal("bottom border strip was not painted")
	}
	// The reserved gutter keeps content clear of the strips.
	textOff, ok := ttOff.Find("hello")
	if !ok {
		t.Fatalf("message missing: %v", ttOff.Texts())
	}
	textOn, ok := ttOn.Find("hello")
	if !ok {
		t.Fatalf("message missing with border: %v", ttOn.Texts())
	}
	if textOn.Y <= textOff.Y || textOn.Y-textOff.Y < thinkfx.BorderPadTop-1 {
		t.Fatalf("content was not inset by the border gutter: off=%+v on=%+v", textOff, textOn)
	}
}

func TestThinkingBorderElementAndLevelTransitionsAreSmooth(t *testing.T) {
	doc := fxSessionDoc("high", "water", "", "")
	r, tt := renderFX(t, doc, RenderOptions{}, 900, 600)
	defer tt.Close()
	tt.Advance(320 * time.Millisecond)
	if r.shared.fxBorder == nil {
		t.Fatal("border missing")
	}
	border := r.shared.fxBorder

	// Water -> Fire crossfades frame by frame.
	r.SetDocument(fxSessionDoc("high", "fire", "", ""))
	prevW := border.MixNow(thinkfx.Water.Index())
	prevF := border.MixNow(thinkfx.Fire.Index())
	sawW, sawF := false, false
	maxW, maxF := float32(0), float32(0)
	for range 24 {
		tt.Frame()
		w := border.MixNow(thinkfx.Water.Index())
		f := border.MixNow(thinkfx.Fire.Index())
		if w > 0.001 && w < 0.999 {
			sawW = true
		}
		if f > 0.001 && f < 0.999 {
			sawF = true
		}
		if d := prevW - w; d > maxW {
			maxW = d
		}
		if d := f - prevF; d > maxF {
			maxF = d
		}
		prevW, prevF = w, f
	}
	if !sawW || !sawF {
		t.Fatalf("element switch had no intermediate crossfade: sawW=%v sawF=%v", sawW, sawF)
	}
	if maxW > 0.30 || maxF > 0.30 {
		t.Fatalf("element crossfade jumped: water %.3f fire %.3f", maxW, maxF)
	}
	tt.Advance(320 * time.Millisecond)
	tt.Frame()
	if got := border.Drawn(); got != ([5]bool{false, false, true, false, false}) {
		t.Fatalf("after Fire selected drew %v", got)
	}

	// High -> Low eases the intensity with no single-frame jump.
	r.SetDocument(fxSessionDoc("low", "fire", "", ""))
	prev := border.FracNow()
	sawMid := false
	maxDelta := float32(0)
	for range 24 {
		tt.Frame()
		cur := border.FracNow()
		if cur > 0.002 && cur < 0.664 {
			sawMid = true
		}
		if d := prev - cur; d > maxDelta {
			maxDelta = d
		}
		if cur > prev+1e-5 {
			t.Fatalf("level drop went backwards: %.3f -> %.3f", prev, cur)
		}
		prev = cur
	}
	if !sawMid {
		t.Fatal("level change snapped without intermediate values")
	}
	if maxDelta > 0.30 {
		t.Fatalf("level change single-frame jump = %.3f", maxDelta)
	}
	tt.Advance(320 * time.Millisecond)
	tt.Frame()
	want := thinkfx.EffortFraction("low")
	if got := border.FracNow(); math.Abs(float64(got-want)) > 0.01 {
		t.Fatalf("settled frac = %.3f, want %.3f", got, want)
	}
}

func TestThinkingFxReduceMotionRequestsNoFrames(t *testing.T) {
	doc := fxSessionDoc("high", "lightning", "", "")
	r, tt := renderFX(t, doc, RenderOptions{ReduceMotion: true}, 900, 600)
	defer tt.Close()
	tt.Frame()
	if r.shared.fxBorder == nil {
		t.Fatal("border missing")
	}
	if tt.Animating() {
		t.Fatal("reduced motion requested animation frames")
	}
	if got := r.shared.fxBorder.Drawn(); got != ([5]bool{false, false, false, false, true}) {
		t.Fatalf("reduced motion drew %v, want Lightning static", got)
	}
	if got := r.shared.fxBorder.FracNow(); math.Abs(float64(got-thinkfx.EffortFraction("high"))) > 0.001 {
		t.Fatalf("reduced motion frac = %.3f, want target", got)
	}
}
