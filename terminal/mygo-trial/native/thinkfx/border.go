// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package thinkfx

import (
	"math"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/shader"
)

// borderAlpha ramps a border motif in: subtle from Low, full at High/Max.
func borderAlpha(frac float32) float32 {
	t := max(0, min(1, (frac-0.18)/0.55))
	return t * t * (3 - 2*t)
}

// borderStrips lays out the left, right and bottom border strips inside r,
// keeping them clear of the content area's padding and fully inside the
// window. The strips are 14 DIP thick, clipped to the window.
func borderStrips(r ui.Rect) (left, right, bottom ui.Rect) {
	const inset, thick = 6, 14
	left = ui.Rect{X: r.X + inset, Y: r.Y + inset, W: thick, H: max(0, r.H-2*inset)}
	right = ui.Rect{X: r.X + r.W - inset - thick, Y: r.Y + inset, W: thick, H: max(0, r.H-2*inset)}
	bottom = ui.Rect{X: r.X + inset, Y: r.Y + r.H - inset - thick, W: max(0, r.W-2*inset), H: thick}
	return
}

func hasArea(r ui.Rect) bool { return r.W > 1 && r.H > 1 }

// Border padding reserved around the TSP content when an element is selected,
// so the left, right and bottom strips never overlap the conversation. The
// strips sit at inset 6..20 inside the root.
const (
	BorderPadTop    = 6
	BorderPadSide   = 20
	BorderPadBottom = 20
)

// BorderSeed carries the border scene's displayed state across a rebuilt
// surface root so enabling the theme or switching element never snaps.
type BorderSeed struct {
	Element       Element
	DisplayedFrac float32
	TargetFrac    float32
	Mix           [5]float32
	Dragging      bool
	DragAt        time.Time
	DragActive    bool
	Start         time.Time
}

// Border draws the selected element's scene on the TSP window border: the
// left, right and bottom strips only. Element switches crossfade through
// MyGo Animated values; Off and reduced motion draw no continuous frames.
type Border struct {
	scratch

	seed       BorderSeed
	element    Element
	targetFrac float32
	displayed  float32
	fracAnim   *ui.Animated
	mix        [5]*ui.Animated
	mixTarget  [5]float32
	dragging   bool
	dragAt     time.Time
	dragActive bool
	start      time.Time
	drawn      [5]bool
	reduce     bool
}

// NewBorder creates the border scene for seed. Call inside a view; Off
// allocates no animation values or shaders.
func NewBorder(seed BorderSeed) *Border {
	b := &Border{
		scratch:    newScratch(),
		seed:       seed,
		element:    seed.Element,
		targetFrac: seed.TargetFrac,
		displayed:  seed.DisplayedFrac,
		dragging:   seed.Dragging,
		dragAt:     seed.DragAt,
		dragActive: seed.DragActive,
		start:      seed.Start,
	}
	selected := seed.Element.Index()
	for i := range b.mixTarget {
		if selected >= 0 && i == selected {
			b.mixTarget[i] = 1
		}
	}
	if seed.Element.Valid() && ui.Current() != nil {
		ensureShaders()
		b.fracAnim = ui.NewAnimated(seed.DisplayedFrac, MotionCurve)
		if seed.TargetFrac != seed.DisplayedFrac {
			b.fracAnim.Set(seed.TargetFrac)
		}
		crossfade := ui.Animation{Duration: MotionCurve.Duration, Ease: MotionCurve.Ease, NonMotion: true}
		for i := range b.mix {
			b.mix[i] = ui.NewAnimated(seed.Mix[i], crossfade)
			if b.mixTarget[i] != seed.Mix[i] {
				b.mix[i].Set(b.mixTarget[i])
			}
		}
	}
	return b
}

// Seed returns the displayed state to carry into a rebuilt border.
func (b *Border) Seed() BorderSeed {
	if b == nil {
		return BorderSeed{}
	}
	out := b.seed
	out.Element = b.element
	out.DisplayedFrac = b.displayed
	out.TargetFrac = b.targetFrac
	for i := range out.Mix {
		out.Mix[i] = b.MixNow(i)
	}
	out.Dragging = b.dragging
	out.DragAt = b.dragAt
	out.DragActive = b.dragActive
	out.Start = b.start
	return out
}

// SetElement crossfades to element (Off fades every element out).
func (b *Border) SetElement(element Element) {
	if b == nil || b.element == element {
		return
	}
	b.element = element
	if element.Valid() {
		ensureShaders()
	} else {
		b.drawn = [5]bool{}
	}
	selected := element.Index()
	for i := range b.mixTarget {
		target := float32(0)
		if selected >= 0 && i == selected {
			target = 1
		}
		b.mixTarget[i] = target
		if b.mix[i] != nil {
			b.mix[i].Set(target)
		}
	}
}

// SetLevel heads the border scene toward frac (0 Off .. 1 top).
func (b *Border) SetLevel(frac float32) {
	if b == nil {
		return
	}
	frac = max(0, min(1, frac))
	if frac == b.targetFrac {
		return
	}
	b.targetFrac = frac
	if b.fracAnim != nil {
		b.fracAnim.Set(frac)
	}
}

// SetDragging marks the border scene's drag growth while the picker slider
// is being dragged.
func (b *Border) SetDragging(active bool) {
	if b == nil {
		return
	}
	b.dragging = active
}

// FracNow is the displayed normalized intensity.
func (b *Border) FracNow() float32 {
	if b == nil {
		return 0
	}
	if b.reduce {
		return b.targetFrac
	}
	if b.fracAnim != nil {
		return b.fracAnim.Peek()
	}
	return b.targetFrac
}

// MixNow is the displayed crossfade weight of element index i.
func (b *Border) MixNow(i int) float32 {
	if b == nil || i < 0 || i >= len(b.mix) {
		return 0
	}
	if b.reduce {
		return b.mixTarget[i]
	}
	if b.mix[i] == nil {
		return b.mixTarget[i]
	}
	return b.mix[i].Peek()
}

// Drawn reports which element scenes painted in the last Draw.
func (b *Border) Drawn() [5]bool {
	if b == nil {
		return [5]bool{}
	}
	return b.drawn
}

// Animating reports whether the scene still needs frames.
func (b *Border) Animating(now time.Time) bool {
	if b == nil || !b.element.Valid() {
		return false
	}
	if b.dragging || b.dragActive {
		return true
	}
	if b.fracAnim != nil && !b.fracAnim.Settled() {
		return true
	}
	for i := range b.mix {
		if b.mix[i] != nil && !b.mix[i].Settled() {
			return true
		}
	}
	if !b.start.IsZero() && now.Sub(b.start) < 1200*time.Millisecond {
		return true
	}
	return false
}

func (b *Border) markBorderDrawn(idx int, st motifState) bool {
	if st.frac <= 0.002 || st.al <= 0.01 {
		return false
	}
	if idx >= 0 && idx < len(b.drawn) {
		b.drawn[idx] = true
	}
	return true
}

// motifState carries one element's smoothed border-scene inputs for a frame.
type motifState struct {
	frac float32 // eased displayed intensity 0..1
	par  float32 // -1..1 thumb position for subtle parallax
	drag float32 // 1 while dragging, fading after release
	al   float32 // borderAlpha(frac) * element crossfade mix
}

// Draw paints the selected element's border scene on the left, right and
// bottom strips. It returns true when continuous animation frames are
// requested.
func (b *Border) Draw(p *ui.Painter, r ui.Rect, now time.Time, reduce bool) bool {
	if b == nil || !b.element.Valid() {
		b.drawn = [5]bool{}
		return false
	}
	ensureShaders()
	b.reduce = reduce
	if reduce {
		if b.fracAnim != nil {
			b.fracAnim.Jump(b.targetFrac)
		}
		for i := range b.mix {
			if b.mix[i] != nil {
				b.mix[i].Jump(b.mixTarget[i])
			}
		}
	}
	if b.start.IsZero() {
		b.start = now
	}
	if b.dragging {
		b.dragAt = now
	}
	drag := float32(0)
	if b.dragging {
		drag = 1
	} else if !b.dragAt.IsZero() {
		if ago := float32(now.Sub(b.dragAt).Seconds()); ago >= 0 && ago < 0.12 {
			drag = 1 - ago/0.12
		}
	}
	b.dragActive = drag > 0.001
	secs := float32(now.Sub(b.start).Seconds())
	if secs < 0 {
		secs = 0
	}
	frac := max(0, min(1, b.FracNow()))
	b.displayed = frac
	par := frac*2 - 1

	b.drawn = [5]bool{}
	any := false
	animating := false
	for i := range b.mix {
		mix := b.MixNow(i)
		if frac > 0.002 && borderAlpha(frac)*mix > 0.01 {
			any = true
		}
		if b.mix[i] != nil && math.Abs(float64(b.mix[i].Target()-b.MixNow(i))) > 0.0005 {
			animating = true
		}
	}
	if b.fracAnim != nil && math.Abs(float64(b.fracAnim.Target()-frac)) > 0.0005 {
		animating = true
	}
	if !any && !animating {
		return false
	}
	if !reduce {
		p.AnimationFrameRate(30)
	}

	left, right, bottom := borderStrips(r)
	if !hasArea(left) || !hasArea(right) || !hasArea(bottom) {
		return false
	}

	var frame ui.Path
	roundRect(&frame, left.X, left.Y, left.W, left.H, 7)
	roundRect(&frame, right.X, right.Y, right.W, right.H, 7)
	roundRect(&frame, bottom.X, bottom.Y, bottom.W, bottom.H, 7)

	p.ClipPath(&frame, func() {
		// Dark glassy frame with a top/bottom depth gradient and edge bevels.
		p.FillGradient(left, ui.LinearGradient{From: borderTop.Alpha(0.97), To: borderBot.Alpha(0.97), Angle: 90}, 7)
		p.FillGradient(right, ui.LinearGradient{From: borderBot.Alpha(0.97), To: borderTop.Alpha(0.97), Angle: 90}, 7)
		p.FillGradient(bottom, ui.LinearGradient{From: borderTop.Alpha(0.97), To: borderBot.Alpha(0.97), Angle: 180}, 7)
		// Inner hairlines and outer rim highlight give the strips a bevel.
		p.Fill(ui.Rect{X: left.X + left.W - 1, Y: left.Y + 8, W: 1, H: left.H - 16}, borderEdge.Alpha(0.9), 0)
		p.Fill(ui.Rect{X: right.X, Y: right.Y + 8, W: 1, H: right.H - 16}, borderEdge.Alpha(0.9), 0)
		p.Fill(ui.Rect{X: bottom.X + 8, Y: bottom.Y, W: bottom.W - 16, H: 1}, borderEdge.Alpha(0.9), 0)
		p.Fill(ui.Rect{X: left.X + 1, Y: left.Y + 8, W: 1, H: left.H - 16}, s.Hex("#ffffff").Alpha(0.05), 0)
		p.Fill(ui.Rect{X: right.X + right.W - 2, Y: right.Y + 8, W: 1, H: right.H - 16}, s.Hex("#ffffff").Alpha(0.05), 0)
		p.Fill(ui.Rect{X: bottom.X + 8, Y: bottom.Y + bottom.H - 2, W: bottom.W - 16, H: 1}, s.Hex("#ffffff").Alpha(0.05), 0)

		frameBg := borderBg
		for i, el := range Elements() {
			mix := b.MixNow(i)
			al := borderAlpha(frac) * mix
			if frac <= 0.002 || al <= 0.01 {
				continue
			}
			st := motifState{frac: frac, par: par, drag: drag, al: al}
			switch el {
			case Earth:
				b.borderEarth(p, left, right, bottom, frameBg, st, secs)
			case Water:
				b.borderWater(p, left, right, bottom, frameBg, st, secs)
			case Fire:
				b.borderFire(p, left, right, bottom, frameBg, st, secs)
			case Air:
				b.borderAir(p, left, right, bottom, frameBg, st, secs)
			case Lightning:
				b.borderLightning(p, left, right, bottom, frameBg, st, secs)
			}
		}
	})
	return !reduce && (animating || any)
}

// ---------------------------------------------------------------- Earth

func (b *Border) borderEarth(p *ui.Painter, left, right, bottom ui.Rect, bg s.Color, st motifState, secs float32) {
	if !b.markBorderDrawn(Earth.Index(), st) {
		return
	}
	sl := b
	al, frac, par, drag := st.al, st.frac, st.par, st.drag

	// Vines climb the left strip (and the right strip when Earth is solo),
	// with a darker back stem and a brighter front stem for depth.
	vines := [2]ui.Rect{left, right}
	for vi, strip := range vines {
		if !hasArea(strip) {
			continue
		}
		xc := strip.X + strip.W/2
		y0, y1 := strip.Y+8, strip.Y+strip.H-10
		phase := secs*0.7 + float32(vi)*1.7
		for layer := range 2 {
			sl.gustPts = sl.gustPts[:0]
			amp := 2.6 - float32(layer)*0.7
			off := -float32(layer)*1.4 + par*float32(layer)*1.5
			for i := range 21 {
				t := float32(i) / 20
				yy := y0 + (y1-y0)*t
				xx := xc + off + amp*float32(math.Sin(float64(t*7.0+phase+float32(layer)*0.9)))
				sl.gustPts = append(sl.gustPts, [2]float32{xx, yy})
			}
			vine := s.Hex("#4f8a3a")
			if layer == 0 {
				vine = s.Hex("#2f5e2d")
			}
			vine.A = 255
			p.StrokePolyline(sl.gustPts, 1.8-float32(layer)*0.4, bg.Mix(vine, min(1, (0.55+0.35*float32(layer))*al)))
		}
		// Leaves with shadows and highlights along the front vine.
		leaves := 8
		for i := range leaves {
			show := reveal(frac, hash(i, 140+vi, 9)*0.45)
			if show <= 0.004 {
				continue
			}
			t := (float32(i) + 0.5) / float32(leaves)
			yy := y0 + (y1-y0)*t
			side := float32(1)
			if i%2 == 1 {
				side = -1
			}
			xx := xc + side*4.6 + 2.2*float32(math.Sin(float64(secs*1.3+float32(i)+phase)))
			// shadow
			p.Fill(ui.Rect{X: xx - 3.4, Y: yy - 1.0, W: 6.8, H: 4.2}, s.Hex("#000000").Alpha(0.28*al*show), 2.1)
			col := s.Hex("#6fbf4a")
			if i%2 == 1 {
				col = s.Hex("#4f9a3c")
			}
			p.Fill(ui.Rect{X: xx - 3.2, Y: yy - 2.2, W: 6.4, H: 4.0}, col.Alpha(0.92*al*show), 2)
			p.Fill(ui.Rect{X: xx - 2.0, Y: yy - 1.8, W: 2.6, H: 1.2}, earthLight.Alpha(0.28*al*show), 0.6)
		}
		// Moss cushions near the bottom of the strip.
		for i := range 5 {
			show := reveal(frac, hash(i, 141+vi, 9)*0.4)
			if show <= 0.004 {
				continue
			}
			my := strip.Y + strip.H - 8 - float32(i)*9 + par*1.2
			mw := 8 + 3*hash(i, 141+vi, 1)
			p.Fill(ui.Rect{X: strip.X + 2, Y: my + 1.2, W: mw, H: 3.6}, s.Hex("#000000").Alpha(0.25*al*show), 1.8)
			p.Fill(ui.Rect{X: strip.X + 2, Y: my, W: mw, H: 3.4}, s.Hex("#5f9a52").Alpha(0.68*al*show), 1.7)
			p.Fill(ui.Rect{X: strip.X + 3, Y: my + 0.4, W: mw * 0.55, H: 1.0}, earthLight.Alpha(0.18*al*show), 0.5)
		}
	}

	if !hasArea(bottom) {
		return
	}
	// Pebbles along the bottom strip, with cast shadows and highlights.
	count := max(5, min(14, int(bottom.W/34)))
	for i := range count {
		show := reveal(frac, hash(i, 143, 9)*0.45)
		if show <= 0.004 {
			continue
		}
		sx := bottom.X + 10 + (bottom.W-20)*(float32(i)+0.5)/float32(count) + par*1.5
		r := 1.8 + 1.6*hash(i, 143, 2)
		sy := bottom.Y + bottom.H - r - 2
		p.Fill(ui.Rect{X: sx - r*1.15, Y: sy + r*0.35, W: r * 2.3, H: r * 0.65},
			s.Hex("#000000").Alpha(0.30*al*show), r*0.32)
		p.Fill(ui.Rect{X: sx - r, Y: sy - r, W: 2 * r, H: 2 * r},
			earthSoil.Mix(earthLight, 0.3+0.35*hash(i, 143, 3)).Alpha(0.95*al*show), r)
		p.Fill(ui.Rect{X: sx - r*0.5, Y: sy - r*0.55, W: r * 0.8, H: r * 0.4},
			earthLight.Alpha(0.32*al*show), r*0.2)
	}

	// Grass grows upward and sways harder with level/drag, in two depth
	// layers (a dimmer, shorter back layer and a bright front layer).
	grow := earthGrassGrow(frac, drag)
	sway := earthGrassSway(frac, drag)
	gcount := max(7, min(22, int(bottom.W/26)))
	gs := ui.Rect{X: bottom.X + 4 + par*1.5, Y: bottom.Y + 1, W: bottom.W - 8, H: bottom.H - 2}
	backH := gs.H * 0.70
	back := ui.Rect{X: gs.X - par*2.5, Y: gs.Y + gs.H - backH, W: gs.W, H: backH}
	drawGrassTufts(p, back, al*0.55, secs, sway*0.7, 1.4+0.5*frac, grow*0.70, gcount, 145)
	drawGrassTufts(p, gs, al, secs, sway, 1.6+0.8*frac, grow, gcount, 147)
}

// ---------------------------------------------------------------- Water

func (b *Border) borderWater(p *ui.Painter, left, right, bottom ui.Rect, bg s.Color, st motifState, secs float32) {
	if !b.markBorderDrawn(Water.Index(), st) {
		return
	}
	sl := b
	al, frac, par, drag := st.al, st.frac, st.par, st.drag

	// Droplets fall down the side strips and ripple at their base.
	sides := [2]ui.Rect{left, right}
	for si, strip := range sides {
		if !hasArea(strip) {
			continue
		}
		xc := strip.X + strip.W/2
		for i := range 6 {
			seed := hash(i, 153+si, 1)
			phase := float32(math.Mod(float64(secs*(0.8+0.6*seed)+seed*2+float32(si)*0.37), 1))
			px := xc + (seed-0.5)*6 + par*1.5
			py := strip.Y + 14 + (strip.H-38)*phase
			// Trail highlight and bright droplet head.
			p.Fill(ui.Rect{X: px - 0.7, Y: py - 8, W: 1.4, H: 7}, waterLight.Alpha(0.20*al), 0.7)
			p.Fill(ui.Rect{X: px - 1.5, Y: py - 2.4, W: 3.0, H: 5.0}, waterLight.Alpha((0.85-0.25*phase)*al), 1.5)
			p.Fill(ui.Rect{X: px - 0.6, Y: py - 1.6, W: 1.2, H: 1.6}, s.Hex("#ffffff").Alpha(0.75*al), 0.6)
		}
		// Ripples at the bottom of the side strip.
		for i := range 2 {
			k := float32(math.Mod(float64(secs*0.8+float32(i)*0.5+float32(si)*0.3), 1))
			rx := xc + par*1.2
			ry := strip.Y + strip.H - 8
			p.Fill(ui.Rect{X: rx - (3 + 7*k), Y: ry - 1.0, W: 2 * (3 + 7*k), H: 2.4},
				waterLight.Alpha((1-k)*0.45*al), 1.2)
		}
	}

	if !hasArea(bottom) {
		return
	}
	// Pond plane with depth gradient, dark upper rim and a bright meniscus.
	pondTop := bottom.Y + bottom.H*0.30
	p.FillGradient(ui.Rect{X: bottom.X + 2, Y: pondTop, W: bottom.W - 4, H: bottom.H - (pondTop - bottom.Y) - 1}, ui.LinearGradient{
		From: waterAccent.Alpha(0.44 * al), To: waterDeep.Alpha(0.88 * al), Angle: 180,
	}, 4)
	p.Fill(ui.Rect{X: bottom.X + 3, Y: pondTop, W: bottom.W - 6, H: 1}, waterLight.Alpha(0.68*al), 0)
	p.Fill(ui.Rect{X: bottom.X + 4, Y: pondTop + 1.2, W: bottom.W - 8, H: 1}, waterBed.Alpha(0.35*al), 0)

	// Layered wavelets with a slight parallax shift.
	wv := max(1, bottom.H/14)
	sl.drawWaveLine(p, bottom.X+6, bottom.X+bottom.W-6, bottom.Y+bottom.H*0.42, secs+par*1.2, waterDeep.Mix(waterAccent, 0.45).Alpha(0.60*al), wv, 1.0)
	sl.drawWaveLine(p, bottom.X+8, bottom.X+bottom.W-8, bottom.Y+bottom.H*0.60, secs+1.3+par*0.8, waterAccent.Mix(waterLight, 0.45).Alpha(0.55*al), wv, 1.2)
	sl.drawWaveLine(p, bottom.X+6, bottom.X+bottom.W-6, bottom.Y+bottom.H*0.76, secs+2.1-par*0.5, waterLight.Alpha(0.45*al), wv, 1.0)

	// Lily pads grow with level/drag; lotus flowers open with level/drag.
	lily := waterLilyScale(frac, drag)
	bloom := waterBloom(frac, drag, float32(math.Sin(float64(secs*3.2))))
	pads := max(2, min(8, int(bottom.W/52)))
	padA := al * smooth01(frac/0.08)
	for i := range pads {
		px := bottom.X + 18 + (bottom.W-36)*(float32(i)+0.5)/float32(pads) + par*2
		py := bottom.Y + bottom.H*(0.46+0.26*hash(i, 75, 2))
		r := (2.6 + 1.8*hash(i, 75, 3)) * lily
		drawLilyPad(p, px, py, r, padA, secs, i)
		if i == 0 || i == pads-1 || (pads > 3 && i == pads/2) {
			lu := 0.62 + 0.18*min(1, r/4)
			drawLotus(p, px-r*0.12, py-r*0.30, lu, bloom, padA, secs, i)
		}
		// Small ripple ring around each pad.
		k := float32(math.Mod(float64(secs*0.7+float32(i)*0.23), 1))
		p.Fill(ui.Rect{X: px - (r + 1 + 4*k), Y: py + r*0.10, W: 2 * (r + 1 + 4*k), H: 2.2},
			waterLight.Alpha((1-k)*0.30*padA), 1.1)
	}
}

// ---------------------------------------------------------------- Fire

func (b *Border) borderFire(p *ui.Painter, left, right, bottom ui.Rect, bg s.Color, st motifState, secs float32) {
	if !b.markBorderDrawn(Fire.Index(), st) {
		return
	}
	sl := b
	al, frac, par, drag := st.al, st.frac, st.par, st.drag

	// Side strips (single mode): rising embers and small corner flames.
	sides := [2]ui.Rect{left, right}
	for si, strip := range sides {
		if !hasArea(strip) {
			continue
		}
		xc := strip.X + strip.W/2
		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		for i := range 8 {
			show := reveal(frac, hash(i, 165+si, 9)*0.5)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 167+si, 1)
			phase := float32(math.Mod(float64(secs*(0.7+0.6*seed)+seed*3+float32(si)*0.41), 1))
			px := xc + (seed-0.5)*7 + par*1.5
			py := strip.Y + strip.H - 4 - phase*(strip.H*0.55)
			sl.addDot(px, py, 2.6+2.0*seed, fireAccent.Mix(fireLight, 0.5+0.4*seed), (1-phase)*(0.65+0.3*seed)*al*show)
		}
		sl.drawDots(p)
		// Corner flame.
		base := strip.Y + strip.H - 1
		fh := (5 + 4*frac + 2*drag)
		sway := float32(math.Sin(float64(secs*3.2+float32(si)*1.3+par))) * 1.1
		drawFlame(p, xc+par*1.5, base, fh, sway, 2.4, fireAccent, 0.75*al)
		drawFlame(p, xc+par*1.5, base, fh*0.62, sway*0.7, 1.3, fireLight, 0.9*al)
	}

	if !hasArea(bottom) {
		return
	}
	// Warm ground glow and ember bed.
	fillGlow(p, bottom.X+bottom.W*0.5+par*4, bottom.Y+bottom.H*0.7, min(bottom.H*1.5, bottom.W*0.25), fireAccent.Alpha(0.22*al), fireAccent.Alpha(0))
	p.FillGradient(ui.Rect{X: bottom.X + 2, Y: bottom.Y + bottom.H*0.55, W: bottom.W - 4, H: bottom.H * 0.45}, ui.LinearGradient{
		From: fireDeep.Alpha(0.25 * al), To: s.Hex("#1a0f0d").Alpha(0.85 * al), Angle: 180,
	}, 3)
	p.Fill(ui.Rect{X: bottom.X + 6, Y: bottom.Y + bottom.H - 2, W: bottom.W - 12, H: 1}, fireAccent.Alpha(0.35*al), 0)

	// Coals: a darker back row and a brighter front row, each with a shadow
	// and glowing core.
	cols := max(4, min(14, int(bottom.W/34)))
	for layer := range 2 {
		for i := range cols {
			show := reveal(frac, hash(i+layer*23, 161, 9)*0.45)
			if show <= 0.004 {
				continue
			}
			cx := bottom.X + 10 + (bottom.W-20)*(float32(i)+0.5)/float32(cols) + float32(layer)*2 + par*(2.2-float32(layer))*1.2
			r := (1.5 + 1.4*hash(i+layer*23, 161, 2)) * (0.7 + 0.5*float32(layer)) * (0.8 + 0.3*frac)
			cyy := bottom.Y + bottom.H - 2 - r*0.45
			pulse := 0.5 + 0.5*float32(math.Sin(float64(secs*3.0+float32(i)*0.9+float32(layer)*1.7)))
			p.Fill(ui.Rect{X: cx - r*1.1, Y: cyy + r*0.25, W: r * 2.2, H: r * 0.7},
				s.Hex("#000000").Alpha(0.30*al*show), r*0.35)
			body := s.Hex("#2a1713").Mix(fireDeep, 0.3+0.3*hash(i+layer*23, 161, 3))
			p.Fill(ui.Rect{X: cx - r, Y: cyy - r*0.65, W: 2 * r, H: 1.35 * r}, body.Alpha(0.95*al*show), r*0.65)
			p.Fill(ui.Rect{X: cx - r*0.55, Y: cyy - r*0.32, W: r * 1.1, H: r * 0.64},
				fireAccent.Alpha((0.35+0.45*pulse)*al*show*(0.7+0.3*float32(layer))), r*0.32)
		}
	}

	// Layered flames: tall dark back tongues and bright front tongues with
	// inner cores, growing with level and drag.
	flames := max(3, min(9, int(bottom.W/60)))
	base := bottom.Y + bottom.H - 1
	for i := range flames {
		seed := hash(i, 163, 1)
		fx := bottom.X + 12 + (bottom.W-24)*(float32(i)+0.5)/float32(flames) + par*2.2
		fh := min(bottom.H*0.86, (5.5+4.5*seed)*(0.72+0.42*frac+0.16*drag))
		sway := float32(math.Sin(float64(secs*(2.8+1.2*seed)+float32(i)*1.3))) * 1.3
		halfW := 1.7 + 1.2*seed
		// Back flame offset slightly for depth.
		drawFlame(p, fx+1.2, base, fh*1.12, sway*0.8, halfW*1.05, fireDeep.Mix(fireAccent, 0.38), 0.55*al)
		drawFlame(p, fx, base, fh, sway, halfW, fireAccent, 0.78*al)
		drawFlame(p, fx, base, fh*0.62, sway*0.65, halfW*0.55, fireLight, 0.88*al)
	}

	// Embers and sparks rising inside the strip.
	sl.partRects = sl.partRects[:0]
	sl.partData = sl.partData[:0]
	for i := range 16 {
		show := reveal(frac, hash(i, 167, 9)*0.55)
		if show <= 0.004 {
			continue
		}
		seed := hash(i, 167, 1)
		phase := float32(math.Mod(float64(secs*(0.7+0.6*seed)+seed*3.0), 1))
		px := bottom.X + 10 + (bottom.W-20)*seed + 3*float32(math.Sin(float64(secs*2+seed*7))) + par*2
		py := base - 2 - phase*(bottom.H-4)
		sl.addDot(px, py, 2.6+2.0*seed, fireAccent.Mix(fireLight, 0.5+0.4*seed), (1-phase)*(0.60+0.35*seed)*al*show)
	}
	sl.drawDots(p)
}

// ---------------------------------------------------------------- Air

func (b *Border) borderAir(p *ui.Painter, left, right, bottom ui.Rect, bg s.Color, st motifState, secs float32) {
	if !b.markBorderDrawn(Air.Index(), st) {
		return
	}
	sl := b
	al, frac, par, drag := st.al, st.frac, st.par, st.drag

	// Leaves and fluff drift down the side strips in back/front layers.
	sides := [2]ui.Rect{right, left}
	for si, strip := range sides {
		if !hasArea(strip) {
			continue
		}
		xc := strip.X + strip.W/2
		sl.partRects = sl.partRects[:0]
		sl.leafData = sl.leafData[:0]
		leaves := 7
		for i := range leaves {
			show := reveal(frac, hash(i, 171+si, 9)*0.45)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 171+si, 1)
			phase := float32(math.Mod(float64(secs*(0.12+0.14*seed+0.10*al)+seed*4.0+float32(si)*0.29), 1))
			layer := float32(i % 2)
			px := xc + (layer-0.5)*3.2 + 2.6*float32(math.Sin(float64(secs*(2.2+1.5*al)+seed*9))) + par*(1.8-0.6*layer)
			py := strip.Y + 8 + (strip.H-16)*phase
			size := (7.5 + 3.5*seed) * (0.85 + 0.20*layer)
			angle := float32(secs)*(2.0+3.0*al)*(0.8+0.7*seed) + float32(i)*1.3 + 0.9*float32(math.Sin(float64(secs*5.0+seed*7)))
			edge := float32(math.Sin(float64(phase) * math.Pi))
			alpha := (0.45 + 0.50*edge) * al * show * (0.70 + 0.30*layer)
			sl.partRects = append(sl.partRects, ui.Rect{X: px - size/2, Y: py - size/2, W: size, H: size})
			sl.leafData = append(sl.leafData, angle, alpha, hash(i, 171+si, 5))
		}
		if len(sl.partRects) > 0 {
			leafShader.DrawInstances(p, shader.Instances{Rects: sl.partRects, Data: sl.leafData, Stride: 3}, shader.Options{})
		}
		// Fluff puffs with soft glow.
		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		for i := range 5 {
			show := reveal(frac, hash(i, 173+si, 9)*0.45)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 173+si, 1)
			phase := float32(math.Mod(float64(secs*(0.10+0.12*seed+0.10*al)+seed*2.5+float32(si)*0.33), 1))
			px := xc + 2.4*float32(math.Sin(float64(secs*1.8+seed*6))) + par*(1.4-0.8*float32(i%2))
			py := strip.Y + 10 + (strip.H-20)*phase
			sl.addDot(px, py, 7+3*seed, airLight, 0.30*al*show)
			sl.addDot(px, py, 2.6, s.Hex("#ffffff"), 0.48*al*show)
		}
		sl.drawDots(p)
	}

	if !hasArea(bottom) {
		return
	}
	// Meadow base with a couple of soft bushes.
	p.FillGradient(ui.Rect{X: bottom.X + 2, Y: bottom.Y + bottom.H*0.55, W: bottom.W - 4, H: bottom.H * 0.45}, ui.LinearGradient{
		From: s.Hex("#3d6f37").Alpha(0.20 * al), To: s.Hex("#24452c").Alpha(0.80 * al), Angle: 180,
	}, 3)
	bushN := max(2, min(5, int(bottom.W/110)))
	for i := range bushN {
		show := reveal(frac, hash(i, 175, 9)*0.4)
		if show <= 0.004 {
			continue
		}
		bx := bottom.X + 24 + (bottom.W-48)*(float32(i)+0.5)/float32(bushN) + par*2
		bw := 18 + 10*hash(i, 97, 2)
		bh := 6 + 2*hash(i, 97, 3)
		by := bottom.Y + bottom.H - 3
		p.Fill(ui.Rect{X: bx - bw*0.55, Y: by - bh*0.25, W: bw * 1.1, H: bh * 0.45},
			s.Hex("#000000").Alpha(0.22*al*show), bh*0.22)
		p.Fill(ui.Rect{X: bx - bw/2, Y: by - bh, W: bw, H: bh}, s.Hex("#3f7a3b").Alpha(0.75*al*show), bh/2)
		p.Fill(ui.Rect{X: bx - bw*0.30, Y: by - bh*0.92, W: bw * 0.55, H: bh * 0.42},
			s.Hex("#66a852").Alpha(0.75*al*show), bh*0.21)
	}
	// Grass sways harder with wind and level, in two depth layers.
	grow := 0.65 + 0.35*frac
	sway := 0.65 + 0.85*al + 0.55*frac + drag*0.40
	gcount := max(8, min(24, int(bottom.W/24)))
	gs := ui.Rect{X: bottom.X + 4 + par*1.5, Y: bottom.Y + 1, W: bottom.W - 8, H: bottom.H - 2}
	backH := gs.H * 0.70
	back := ui.Rect{X: gs.X + par*2.5, Y: gs.Y + gs.H - backH, W: gs.W, H: backH}
	drawGrassTufts(p, back, al*0.55, secs, sway*0.7, 2.0+0.6*frac, grow*0.70, gcount, 177)
	drawGrassTufts(p, gs, al, secs, sway, 2.2+0.9*frac, grow, gcount, 179)
}

// ---------------------------------------------------------------- Lightning

func (b *Border) borderLightning(p *ui.Painter, left, right, bottom ui.Rect, bg s.Color, st motifState, secs float32) {
	if !b.markBorderDrawn(Lightning.Index(), st) {
		return
	}
	sl := b
	al, frac, par, drag := st.al, st.frac, st.par, st.drag
	arcBase := bg.Mix(boltBed, 0.55)
	tickBack := int(math.Floor(float64(secs * 6)))
	tickFront := int(math.Floor(float64(secs * 12)))
	wScale := 1 + 0.25*drag

	// Side strips: arcs crawl down the strips over plasma glows and sparks.
	sides := [2]ui.Rect{right, left}
	for si, strip := range sides {
		if !hasArea(strip) {
			continue
		}
		xc := strip.X + strip.W/2
		for i := range 2 {
			py := strip.Y + strip.H*(0.30+0.40*float32(i)) + par*2
			fillGlow(p, xc, py, 12, boltAccent.Alpha(0.22*al), boltAccent.Alpha(0))
		}
		for b := range 2 {
			y0 := strip.Y + 16 + (strip.H-52)*hash(b+si*3, tickBack, 181)
			y1 := min(strip.Y+strip.H-12, y0+30+30*hash(b+si*3, tickBack, 182))
			x1 := xc + (hash(b+si*3, tickBack, 183)-0.5)*8 + par*1.5
			sl.drawBoltWidth(p, xc, y0, x1, y1, 5, 2.6, 0.45*al, b+31+si*7, tickBack, arcBase, wScale*1.2)
		}
		for b := range 2 {
			y0 := strip.Y + 20 + (strip.H-60)*hash(b+si*5+11, tickFront, 185)
			y1 := min(strip.Y+strip.H-12, y0+26+28*hash(b+si*5+11, tickFront, 186))
			x1 := xc + (hash(b+si*5+11, tickFront, 187)-0.5)*7 - par*1.2
			sl.drawBoltWidth(p, xc, y0, x1, y1, 5, 2.2, (0.65+0.25*frac)*al, b+51+si*9, tickFront, arcBase, wScale)
		}
		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		for i := range 8 {
			show := reveal(frac, hash(i, 191+si, 9)*0.5)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 191+si, 1)
			phase := float32(math.Mod(float64(secs*(0.9+0.9*seed)+seed*4.0+float32(si)*0.31), 1))
			px := xc + (hash(i, 191+si, 2)-0.5)*8 + par*1.4
			py := strip.Y + 12 + (strip.H-24)*hash(i, 191+si, 3) - phase*8
			sl.addDot(px, py, 2.8+1.8*seed, boltAccent.Mix(boltLight, 0.4+0.5*hash(i, 191+si, 4)), (1-phase)*(0.65+0.3*seed)*al*show)
		}
		sl.drawDots(p)
	}

	if !hasArea(bottom) {
		return
	}
	// Plasma ground plane with a bright rim.
	p.FillGradient(ui.Rect{X: bottom.X + 2, Y: bottom.Y + bottom.H*0.40, W: bottom.W - 4, H: bottom.H * 0.60}, ui.LinearGradient{
		From: boltDeep.Alpha(0.45 * al), To: boltBed.Alpha(0.85 * al), Angle: 180,
	}, 3)
	p.Fill(ui.Rect{X: bottom.X + 6, Y: bottom.Y + bottom.H - 2, W: bottom.W - 12, H: 1}, boltAccent.Alpha(0.40*al), 0)
	for i := range 3 {
		px := bottom.X + bottom.W*(0.18+0.32*float32(i)) + par*(2-float32(i))*1.4
		fillGlow(p, px, bottom.Y+bottom.H*0.65, min(12, bottom.H), boltAccent.Alpha(0.22*al), boltAccent.Alpha(0))
	}
	// Back arcs (dim, thick, slow) and front arcs (bright, fast).
	for b := range 3 {
		x0 := bottom.X + 10 + (bottom.W-40)*hash(b, tickBack, 107) + par*3
		x1 := min(bottom.X+bottom.W-8, x0+40+80*hash(b, tickBack, 108))
		y1 := bottom.Y + bottom.H*0.35 + 6*hash(b, tickBack, 109)
		sl.drawBoltWidth(p, x0, bottom.Y+bottom.H-3, x1, y1, 5, 2.8, 0.45*al, b+3, tickBack, arcBase, wScale*1.25)
	}
	for b := range 3 {
		x0 := bottom.X + 10 + (bottom.W-40)*hash(b, tickFront, 111) - par*2
		x1 := min(bottom.X+bottom.W-8, x0+36+72*hash(b, tickFront, 112))
		y1 := bottom.Y + bottom.H*0.35 + 5*hash(b, tickFront, 113)
		sl.drawBoltWidth(p, x0, bottom.Y+bottom.H-3, x1, y1, 6, 2.4, (0.65+0.25*frac)*al, b+17, tickFront, arcBase, wScale)
	}
	// Sparks and drifting plasma orbs.
	sl.partRects = sl.partRects[:0]
	sl.partData = sl.partData[:0]
	for i := range 14 {
		show := reveal(frac, hash(i, 193, 9)*0.55)
		if show <= 0.004 {
			continue
		}
		seed := hash(i, 193, 1)
		phase := float32(math.Mod(float64(secs*(0.9+0.9*seed)+seed*4.0), 1))
		px := bottom.X + 10 + (bottom.W-20)*seed + 3*float32(math.Sin(float64(secs*5+seed*9))) + par*2
		py := bottom.Y + bottom.H - 2 - phase*(bottom.H-4)
		sl.addDot(px, py, 2.8+2.0*seed, boltAccent.Mix(boltLight, 0.4+0.5*hash(i, 193, 2)), (1-phase)*(0.65+0.3*seed)*al*show)
	}
	sl.drawDots(p)
}
