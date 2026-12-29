package thinkfx

import (
	"go/ast"
	"go/parser"
	"go/token"
	"math"
	"strings"
	"testing"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func TestParseElementAndFractions(t *testing.T) {
	cases := map[string]Element{
		"": Off, "off": Off, "Earth": Earth, " water ": Water,
		"FIRE": Fire, "air": Air, "lightning": Lightning, "bogus": Off,
	}
	for input, want := range cases {
		if got := ParseElement(input); got != want {
			t.Fatalf("ParseElement(%q) = %v, want %v", input, got, want)
		}
	}
	for _, el := range Elements() {
		if ParseElement(el.String()) != el {
			t.Fatalf("%v round-trip failed", el)
		}
		if el.Index() < 0 || el.Index() >= 5 {
			t.Fatalf("%v index = %d", el, el.Index())
		}
	}
	if Off.Valid() || Off.Index() != -1 {
		t.Fatal("Off must be inert")
	}

	if got := EffortFraction("off"); got != 0 {
		t.Fatalf("EffortFraction(off) = %v", got)
	}
	if got := EffortFraction("auto"); got != 0 {
		t.Fatalf("EffortFraction(auto) = %v", got)
	}
	if got := EffortFraction("high"); math.Abs(float64(got-4.0/6.0)) > 1e-5 {
		t.Fatalf("EffortFraction(high) = %v", got)
	}
	if got := EffortFraction("max"); got != 1 {
		t.Fatalf("EffortFraction(max) = %v", got)
	}

	steps := []string{"auto", "off", "low", "medium", "high"}
	if got := PickerLevelFraction("high", steps); got != 1 {
		t.Fatalf("high on a high-top ladder = %v, want 1", got)
	}
	if got := PickerLevelFraction("medium", steps); math.Abs(float64(got-0.75)) > 1e-5 {
		t.Fatalf("medium = %v, want 0.75", got)
	}
	if got := PickerLevelFraction("low", steps); math.Abs(float64(got-0.5)) > 1e-5 {
		t.Fatalf("low = %v, want 0.5", got)
	}
	if got := PickerLevelFraction("off", steps); got != 0 {
		t.Fatalf("off = %v, want 0", got)
	}
	if got := PickerLevelFraction("auto", steps); got != 0 {
		t.Fatalf("auto = %v, want 0", got)
	}
}

func TestSceneGrowthCurves(t *testing.T) {
	if !(earthGrassGrow(0.3, 0) < earthGrassGrow(0.7, 0) && earthGrassGrow(0.7, 0) < earthGrassGrow(1, 0)) {
		t.Fatal("earth grass should grow upward as the level rises")
	}
	if !(earthGrassSway(0.3, 0) < earthGrassSway(1, 0)) {
		t.Fatal("earth grass should sway more as the level rises")
	}
	if !(earthGrassGrow(0.6, 0) < earthGrassGrow(0.6, 1)) {
		t.Fatal("dragging should lift the earth grass further")
	}
	if !(waterLilyScale(0.3, 0) < waterLilyScale(0.7, 0) && waterLilyScale(0.7, 0) < waterLilyScale(1, 0)) {
		t.Fatal("lily pads should grow with the level")
	}
	if !(waterBloom(0.3, 0, 0) < waterBloom(0.7, 0, 0) && waterBloom(0.7, 0, 0) < waterBloom(1, 0, 0)) {
		t.Fatal("lotus flowers should open with the level")
	}
	if !(waterBloom(0.6, 0, 0) < waterBloom(0.6, 1, 0)) {
		t.Fatal("dragging should open the lotus further")
	}
}

func TestBorderStripsStayInsidePadding(t *testing.T) {
	for _, sz := range []struct {
		name string
		w, h float32
	}{
		{"small", 420, 300},
		{"large", 1280, 900},
		{"minimum", 320, 240},
	} {
		t.Run(sz.name, func(t *testing.T) {
			r := ui.Rect{X: 0, Y: 0, W: sz.w, H: sz.h}
			left, right, bottom := borderStrips(r)
			for name, strip := range map[string]ui.Rect{"left": left, "right": right, "bottom": bottom} {
				if strip.W <= 0 || strip.H <= 0 {
					t.Fatalf("%s strip has no size: %+v", name, strip)
				}
				if strip.X < 0 || strip.Y < 0 || strip.X+strip.W > sz.w || strip.Y+strip.H > sz.h {
					t.Fatalf("%s strip %+v overflows window %.0fx%.0f", name, strip, sz.w, sz.h)
				}
			}
			// Strips live entirely inside the reserved border gutter.
			if left.X+left.W > BorderPadSide || right.X < sz.w-BorderPadSide || bottom.Y < sz.h-BorderPadBottom {
				t.Fatalf("strips intrude on content: left=%+v right=%+v bottom=%+v", left, right, bottom)
			}
		})
	}
}

func borderTester(t *testing.T, seed BorderSeed) (*Border, *ui.Tester) {
	t.Helper()
	var border *Border
	tt := ui.NewTesterWith(func() {
		border = NewBorder(seed)
		ui.Box().Style(s.Width(s.Fill), s.Height(s.Fill)).DrawOver(func(p *ui.Painter, r ui.Rect) {
			border.Draw(p, r, p.Now(), false)
		})
	}, 420, 300, ui.TesterOptions{Dark: true})
	tt.Frame()
	return border, tt
}

func TestBorderDrawsOnlySelectedElement(t *testing.T) {
	seed := BorderSeed{Element: Water, DisplayedFrac: 1, TargetFrac: 1, Mix: [5]float32{0, 1, 0, 0, 0}}
	border, tt := borderTester(t, seed)
	defer tt.Close()

	drawn := border.Drawn()
	want := [5]bool{false, true, false, false, false}
	if drawn != want {
		t.Fatalf("Water selected: drawn = %v, want %v", drawn, want)
	}

	// Switching Water -> Fire crossfades smoothly with no single-frame jump.
	border.SetElement(Fire)
	prevW := border.MixNow(Water.Index())
	prevF := border.MixNow(Fire.Index())
	sawW, sawF := false, false
	maxW, maxF := float32(0), float32(0)
	for range 24 {
		tt.Frame()
		w := border.MixNow(Water.Index())
		f := border.MixNow(Fire.Index())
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
		t.Fatalf("element crossfade had no intermediate values: sawW=%v sawF=%v", sawW, sawF)
	}
	if maxW > 0.30 || maxF > 0.30 {
		t.Fatalf("element crossfade single-frame jump too large: water %.3f fire %.3f", maxW, maxF)
	}
	tt.Advance(320 * time.Millisecond)
	tt.Frame()
	drawn = border.Drawn()
	want = [5]bool{false, false, true, false, false}
	if drawn != want {
		t.Fatalf("Fire selected: drawn = %v, want %v", drawn, want)
	}
}

func TestBorderOffAndReducedMotion(t *testing.T) {
	off := NewBorder(BorderSeed{Element: Off})
	if off.Draw(nil, ui.Rect{}, time.Time{}, false) {
		t.Fatal("Off border requested frames")
	}
	if off.Drawn() != ([5]bool{}) {
		t.Fatalf("Off border drew %v", off.Drawn())
	}

	// Reduced motion lands at the target and draws a static scene, no frames.
	var border *Border
	var animating bool
	tt := ui.NewTesterWith(func() {
		border = NewBorder(BorderSeed{Element: Water, DisplayedFrac: 0, TargetFrac: 1})
		ui.Box().Style(s.Width(s.Fill), s.Height(s.Fill)).DrawOver(func(p *ui.Painter, r ui.Rect) {
			animating = border.Draw(p, r, p.Now(), true)
		})
	}, 420, 300, ui.TesterOptions{Dark: true})
	defer tt.Close()
	tt.Frame()
	if animating {
		t.Fatal("reduced motion border requested animation frames")
	}
	if got := border.FracNow(); got != 1 {
		t.Fatalf("reduced motion frac = %v, want 1", got)
	}
	if got := border.MixNow(Water.Index()); got != 1 {
		t.Fatalf("reduced motion mix = %v, want 1", got)
	}
	if got := border.Drawn(); got != ([5]bool{false, true, false, false, false}) {
		t.Fatalf("reduced motion border drew %v", got)
	}
}

func sliderTester(t *testing.T, seed SliderSeed) (*SliderState, *ui.Tester) {
	t.Helper()
	var slider *SliderState
	tt := ui.NewTesterWith(func() {
		slider = NewSliderState(seed.Element, seed)
		ui.Box().Style(s.Width(360), s.Height(92)).Draw(func(p *ui.Painter, r ui.Rect) {
			slider.Draw(p, r, p.Now(), max(1, seed.MaxStep), seed.KnobTarget, false)
		})
	}, 420, 160, ui.TesterOptions{Dark: true})
	tt.Frame()
	return slider, tt
}

// TestSliderEffectsNeverCallBorderScenes keeps the slider cards clean: the
// border-only motifs (grass, lotus, lily pads, flames, border painters) live
// exclusively in border.go/scenes.go and never run inside the picker rail.
func TestSliderEffectsNeverCallBorderScenes(t *testing.T) {
	sliderPainters := map[string]bool{
		"Draw": true, "drawEarth": true, "drawWaterEffect": true, "drawFire": true,
		"drawAir": true, "drawLightning": true,
	}
	forbidden := []string{"drawGrassTufts", "drawLotus", "drawLilyPad", "drawFlame", "borderEarth", "borderWater", "borderFire", "borderAir", "borderLightning"}
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "slider.go", nil, 0)
	if err != nil {
		t.Fatalf("parsing slider.go: %v", err)
	}
	for _, decl := range f.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok || fn.Body == nil || !sliderPainters[fn.Name.Name] {
			continue
		}
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			name := ""
			switch fun := call.Fun.(type) {
			case *ast.SelectorExpr:
				name = fun.Sel.Name
			case *ast.Ident:
				name = fun.Name
			}
			for _, bad := range forbidden {
				if strings.EqualFold(name, bad) {
					t.Errorf("slider painter %s calls border scene helper %s", fn.Name.Name, name)
				}
			}
			return true
		})
	}
}

func TestSliderSmoothLevelTransitions(t *testing.T) {
	seed := SliderSeed{Element: Earth, Displayed: 0, Target: 0, KnobTarget: 0, MaxStep: 4}
	slider, tt := sliderTester(t, seed)
	defer tt.Close()
	tt.Advance(320 * time.Millisecond)
	if got := slider.FracNow(); got > 0.001 {
		t.Fatalf("Off frac = %.4f, want 0", got)
	}

	slider.SetTarget(1, 1)
	prev := slider.FracNow()
	sawMid := false
	maxDelta := float32(0)
	for range 22 {
		tt.Frame()
		cur := slider.FracNow()
		if cur > 0.001 && cur < 0.999 {
			sawMid = true
		}
		if d := cur - prev; d > maxDelta {
			maxDelta = d
		}
		if cur < prev-1e-5 {
			t.Fatalf("Off->Max frac went backwards: %.4f -> %.4f", prev, cur)
		}
		prev = cur
	}
	if !sawMid {
		t.Fatal("Off->Max snapped without intermediate values")
	}
	if maxDelta > 0.30 {
		t.Fatalf("Off->Max single-frame jump = %.3f, want <= 0.30", maxDelta)
	}
	if math.Abs(float64(slider.FracNow()-1)) > 0.01 {
		t.Fatalf("Off->Max settled frac = %.3f, want 1", slider.FracNow())
	}
	if math.Abs(float64(slider.KnobNow()-1)) > 0.01 {
		t.Fatalf("Off->Max settled knob = %.3f, want 1", slider.KnobNow())
	}
}

func TestSliderOffAndReducedMotion(t *testing.T) {
	off := NewSliderState(Off, SliderSeed{Element: Off, MaxStep: 4})
	if off.Draw(nil, ui.Rect{X: 0, Y: 0, W: 300, H: 92}, time.Time{}, 4, 0, false) {
		t.Fatal("Off slider requested frames")
	}
	if off.Animating(time.Now()) {
		t.Fatal("Off slider reports animating")
	}
	var slider *SliderState
	var animating bool
	tt := ui.NewTesterWith(func() {
		slider = NewSliderState(Fire, SliderSeed{
			Element: Fire, Displayed: 0, Target: 1, KnobTarget: 1, MaxStep: 4,
		})
		ui.Box().Style(s.Width(360), s.Height(92)).Draw(func(p *ui.Painter, r ui.Rect) {
			animating = slider.Draw(p, r, p.Now(), 4, 1, true)
		})
	}, 420, 160, ui.TesterOptions{Dark: true})
	defer tt.Close()
	tt.Frame()
	if animating {
		t.Fatal("reduced motion slider requested animation frames")
	}
	if got := slider.FracNow(); got != 1 {
		t.Fatalf("reduced motion slider frac = %v, want 1", got)
	}
}
