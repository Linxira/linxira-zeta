// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

// Package thinkfx draws the five thinking-effort element effects validated in
// the MyGo slider demo: Earth, Water, Fire, Air and Lightning. It is shared by
// the native TSP picker level slider and the TSP window border scenes. Nothing
// runs while the element is Off; shaders compile lazily on first use so a
// standard session pays no startup or frame cost.
package thinkfx

import (
	"math"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/shader"
)

// Element is one thinking-effort visual element, or Off for the standard UI.
type Element int

const (
	Off Element = iota
	Earth
	Water
	Fire
	Air
	Lightning
)

var elementNames = [...]string{"earth", "water", "fire", "air", "lightning"}

// Elements returns the five selectable elements in display order.
func Elements() []Element {
	return []Element{Earth, Water, Fire, Air, Lightning}
}

// ParseElement maps a wire/settings token to an Element. Unknown and empty
// values are Off, so older guests and a default configuration stay inert.
func ParseElement(value string) Element {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "earth":
		return Earth
	case "water":
		return Water
	case "fire":
		return Fire
	case "air":
		return Air
	case "lightning":
		return Lightning
	default:
		return Off
	}
}

// String returns the wire/settings token of e ("off" for Off or unknown).
func (e Element) String() string {
	if e < Earth || e > Lightning {
		return "off"
	}
	return elementNames[e-1]
}

// Valid reports whether e is one of the five element effects.
func (e Element) Valid() bool { return e >= Earth && e <= Lightning }

// Index returns e's zero-based element index (Earth=0..Lightning=4), or -1 for
// Off/unknown.
func (e Element) Index() int {
	if !e.Valid() {
		return -1
	}
	return int(e) - 1
}

// MotionCurve is the shared MyGo ease-out curve for level, thumb, fill and
// border crossfade transitions (220 ms, matching the validated demo).
var MotionCurve = ui.Animation{Duration: 220 * time.Millisecond, Ease: ui.EaseOut}

// elementPalette is one element's effect colour set.
type elementPalette struct {
	accent s.Color
	deep   s.Color
	light  s.Color
	bed    s.Color
}

var elementPalettes = [5]elementPalette{
	{ // Earth
		accent: s.Hex("#d6a85e"),
		deep:   s.Hex("#6f5432"),
		light:  s.Hex("#f0d08a"),
		bed:    s.Hex("#3b3022"),
	},
	{ // Water
		accent: s.Hex("#5cc0ee"),
		deep:   s.Hex("#1f648c"),
		light:  s.Hex("#c0f0ff"),
		bed:    s.Hex("#10222d"),
	},
	{ // Fire
		accent: s.Hex("#ff9355"),
		deep:   s.Hex("#7a2f1b"),
		light:  s.Hex("#ffd28a"),
		bed:    s.Hex("#1d1514"),
	},
	{ // Air
		accent: s.Hex("#a9ece2"),
		deep:   s.Hex("#3f8f8a"),
		light:  s.Hex("#effffc"),
		bed:    s.Hex("#10181d"),
	},
	{ // Lightning
		accent: s.Hex("#b996ff"),
		deep:   s.Hex("#5a3fb8"),
		light:  s.Hex("#f2ecff"),
		bed:    s.Hex("#141126"),
	},
}

// fixed effect colours shared by the rail, thumb and border scenes.
var (
	earthAccent = elementPalettes[0].accent
	earthDeep   = elementPalettes[0].deep
	earthLight  = elementPalettes[0].light
	earthSoil   = elementPalettes[0].bed

	waterAccent = elementPalettes[1].accent
	waterDeep   = elementPalettes[1].deep
	waterLight  = elementPalettes[1].light
	waterBed    = elementPalettes[1].bed

	fireAccent = elementPalettes[2].accent
	fireDeep   = elementPalettes[2].deep
	fireLight  = elementPalettes[2].light
	fireBed    = elementPalettes[2].bed

	airAccent = elementPalettes[3].accent
	airDeep   = elementPalettes[3].deep
	airLight  = elementPalettes[3].light
	airBed    = elementPalettes[3].bed

	boltAccent = elementPalettes[4].accent
	boltDeep   = elementPalettes[4].deep
	boltLight  = elementPalettes[4].light
	boltBed    = elementPalettes[4].bed

	// Border frame chrome (dark bezel in both appearances, matching the demo).
	borderEdge = s.Hex("#242c3a")
	borderTop  = s.Hex("#111722")
	borderBot  = s.Hex("#070a10")
	borderBg   = s.Hex("#0b0e14")
)

// effortRanks maps thinking-level tokens to their rung on the 0..6 effort
// ladder. Off, auto and inherit are still (0).
var effortRanks = map[string]int{
	"off": 0, "auto": 0, "inherit": 0,
	"minimal": 1, "low": 2, "medium": 3, "high": 4, "xhigh": 5, "max": 6,
}

// EffortFraction normalizes a thinking-level token to 0..1 on the 7-rung
// effort ladder, for the window border scene.
func EffortFraction(level string) float32 {
	rank, ok := effortRanks[strings.ToLower(strings.TrimSpace(level))]
	if !ok || rank <= 0 {
		return 0
	}
	return float32(rank) / 6
}

// PickerLevelFraction normalizes a picker level's current step to 0..1 by the
// highest effort rung in its own step list, so a model whose ladder tops out at
// High reaches full intensity there. Unknown/auto/off steps are 0.
func PickerLevelFraction(value string, steps []string) float32 {
	maxRank := 0
	activeRank := 0
	for _, id := range steps {
		rank, ok := effortRanks[strings.ToLower(strings.TrimSpace(id))]
		if !ok {
			continue
		}
		if rank > maxRank {
			maxRank = rank
		}
		if id == value {
			activeRank = rank
		}
	}
	if maxRank <= 0 || activeRank <= 0 {
		return 0
	}
	return float32(activeRank) / float32(maxRank)
}

// smooth01 is a cubic smoothstep over 0..1.
func smooth01(t float32) float32 {
	t = max(0, min(1, t))
	return t * t * (3 - 2*t)
}

// reveal fades a particle/motif in smoothly as frac passes its threshold, so
// fixed pools of particles never pop when a count would have changed.
func reveal(frac, thr float32) float32 {
	if frac <= thr {
		return 0
	}
	return smooth01((frac - thr) / 0.18)
}

// fillGlow paints a soft circular glow: a square box with a matching corner
// radius and gradient radius so the falloff reaches zero exactly at the edge.
func fillGlow(p *ui.Painter, cx, cy, r float32, inner, outer s.Color) {
	if r <= 0.2 {
		return
	}
	p.FillRadialGradient(ui.Rect{X: cx - r, Y: cy - r, W: 2 * r, H: 2 * r}, ui.RadialGradient{
		Radius: r,
		Stops: []ui.GradientStop{
			{Color: inner, At: 0},
			{Color: outer, At: 1},
		},
	}, r)
}

// Growth curves used by the border scenes (and exposed for tests). Earth's
// grass grows taller and sways more as the level rises; water's lily pads
// grow and their lotus flowers open with level and drag.
func earthGrassGrow(frac, drag float32) float32 {
	t := max(0, min(1, frac))
	return max(0.2, min(1.15, 0.30+0.70*t+0.10*drag))
}

func earthGrassSway(frac, drag float32) float32 {
	t := max(0, min(1, frac))
	return 0.45 + 2.0*t + 0.45*drag
}

func waterLilyScale(frac, drag float32) float32 {
	t := max(0, min(1, frac))
	return max(0.25, min(1.10, 0.35+0.65*t+0.08*drag))
}

func waterBloom(frac, drag, pulse float32) float32 {
	t := max(0, min(1, frac))
	b := 0.12 + 0.88*t + 0.20*drag + 0.05*pulse
	return max(0, min(1, b))
}

// stripScale sets the drawing scale of a thin border strip (12-14 DIP high).
func stripScale(sc ui.Rect) float32 {
	return max(0.70, min(1.25, sc.H/12))
}

func hash(a, b, c int) float32 {
	h := uint32(a)*0x9e3779b1 ^ uint32(b)*0x85ebca77 ^ uint32(c)*0xc2b2ae3d
	h ^= h >> 15
	h *= 0x2c1b3c6d
	h ^= h >> 12
	h *= 0x297a2d39
	h ^= h >> 15
	return float32(h&0xffffff) / 0xffffff
}

func roundRect(p *ui.Path, x, y, w, h, r float32) {
	const k = 1 - 0.5522847498
	p.MoveTo(x+r, y)
	p.LineTo(x+w-r, y)
	p.CubeTo(x+w-r*k, y, x+w, y+r*k, x+w, y+r)
	p.LineTo(x+w, y+h-r)
	p.CubeTo(x+w, y+h-r*k, x+w-r*k, y+h, x+w-r, y+h)
	p.LineTo(x+r, y+h)
	p.CubeTo(x+r*k, y+h, x, y+h-r*k, x, y+h-r)
	p.LineTo(x, y+r)
	p.CubeTo(x, y+r*k, x+r*k, y, x+r, y)
	p.Close()
}

// scratch holds reusable per-frame geometry buffers so element effects do not
// allocate once warmed up.
type scratch struct {
	partRects []ui.Rect
	partData  []float32
	leafData  []float32
	wavePts   [][2]float32
	gustPts   [][2]float32
	boltPts   [][2]float32
}

func newScratch() scratch {
	return scratch{
		partRects: make([]ui.Rect, 0, 64),
		partData:  make([]float32, 0, 64*4),
		leafData:  make([]float32, 0, 32*3),
		wavePts:   make([][2]float32, 0, 160),
		gustPts:   make([][2]float32, 0, 160),
		boltPts:   make([][2]float32, 0, 16),
	}
}

// addDot appends one soft particle quad; c must be a concrete color.
func (sc *scratch) addDot(x, y, size float32, c s.Color, alpha float32) {
	if alpha <= 0.004 || size <= 0.2 {
		return
	}
	sc.partRects = append(sc.partRects, ui.Rect{X: x - size/2, Y: y - size/2, W: size, H: size})
	sc.partData = append(sc.partData,
		float32(c.R)/255, float32(c.G)/255, float32(c.B)/255, max(0, min(1, alpha)))
}

func (sc *scratch) drawDots(p *ui.Painter) {
	if len(sc.partRects) == 0 {
		return
	}
	dotShader.DrawInstances(p, shader.Instances{Rects: sc.partRects, Data: sc.partData, Stride: 4}, shader.Options{})
}

func (sc *scratch) drawWaveLine(p *ui.Painter, x0, x1, y, phase float32, c s.Color, width, amp float32) {
	if x1 <= x0+2 {
		return
	}
	sc.wavePts = sc.wavePts[:0]
	steps := max(8, int((x1-x0)/8))
	for i := range steps + 1 {
		t := float32(i) / float32(steps)
		px := x0 + (x1-x0)*t
		py := y + amp*float32(math.Sin(float64(phase*2.1+px*0.05)))
		sc.wavePts = append(sc.wavePts, [2]float32{px, py})
	}
	p.StrokePolyline(sc.wavePts, width, c)
}

// drawStreak strokes a tapered gust segment of [x0,x1] that slides across
// it, pre-blended opaque against the rail so the GPU draws its segments
// directly without a mask per frame.
func (sc *scratch) drawStreak(p *ui.Painter, x0, x1, y, slide, cover, phase float32, base, tint s.Color, alpha, width, amp float32) {
	if x1 <= x0+4 || alpha <= 0.003 {
		return
	}
	span := x1 - x0
	start := x0 + span*slide
	end := min(x1, start+span*cover)
	if end <= start+2 {
		return
	}
	sc.gustPts = sc.gustPts[:0]
	steps := max(6, int((end-start)/10))
	for i := range steps + 1 {
		t := float32(i) / float32(steps)
		px := start + (end-start)*t
		edge := float32(math.Sin(float64(t) * math.Pi))
		py := y + amp*edge*float32(math.Sin(float64(phase*2.0+px*0.045+t*2.2)))
		sc.gustPts = append(sc.gustPts, [2]float32{px, py})
	}
	c := base.Mix(tint, min(1, alpha))
	c.A = 255
	p.StrokePolyline(sc.gustPts, width, c)
}

// drawBolt draws a jagged lightning arc as two opaque, pre-blended polylines
// (glow then white core) so the GPU draws capsule segments without a mask.
func (sc *scratch) drawBolt(p *ui.Painter, x0, y0, x1, y1 float32, segs int, jitter, alpha float32, seed, tick int, base s.Color) {
	sc.drawBoltWidth(p, x0, y0, x1, y1, segs, jitter, alpha, seed, tick, base, 1)
}

// drawBoltWidth is drawBolt with its stroke widths multiplied by w, for the
// larger border scene.
func (sc *scratch) drawBoltWidth(p *ui.Painter, x0, y0, x1, y1 float32, segs int, jitter, alpha float32, seed, tick int, base s.Color, w float32) {
	if alpha <= 0.004 {
		return
	}
	dx, dy := x1-x0, y1-y0
	l := float32(math.Sqrt(float64(dx*dx + dy*dy)))
	if l < 2 {
		return
	}
	nx, ny := -dy/l, dx/l
	sc.boltPts = sc.boltPts[:0]
	for i := range segs + 1 {
		t := float32(i) / float32(segs)
		px := x0 + dx*t
		py := y0 + dy*t
		if i > 0 && i < segs {
			off := (hash(seed, i, tick) - 0.5) * 2 * jitter
			px += nx * off
			py += ny * off
		}
		sc.boltPts = append(sc.boltPts, [2]float32{px, py})
	}
	glow := base.Mix(boltAccent, min(1, 0.48*alpha))
	glow.A = 255
	core := base.Mix(boltLight, min(1, 0.94*alpha))
	core.A = 255
	p.StrokePolyline(sc.boltPts, 4.2*w, glow)
	p.StrokePolyline(sc.boltPts, 1.8*w, core)
}
