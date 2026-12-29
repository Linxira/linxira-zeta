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

const (
	railHalfBase = 13
	thumbRBase   = 13
)

// SliderSeed is the persistent state carried across view rebuilds so a
// re-created slider row continues from the last displayed position instead of
// snapping. Times are painter-clock values (ui.Tester compatible).
type SliderSeed struct {
	Element      Element
	Displayed    float32
	Knob         float32
	Target       float32
	KnobTarget   float32
	ChangedAt    time.Time
	DragAt       time.Time
	Dragging     bool
	DragActive   bool
	Start        time.Time
	MaxStep      int
	TargetDirty  bool
	HasAnimation bool
}

// SliderState is one thinking-effort slider's element effect state. It is
// created inside a view (ui.NewAnimated belongs to the window) and seeded from
// the previous row's state when the picker sheet rebuilds.
type SliderState struct {
	scratch

	element Element
	seed    SliderSeed

	fracAnim *ui.Animated
	knobAnim *ui.Animated

	displayed  float32
	knob       float32
	target     float32
	knobTarget float32

	changedAt   time.Time
	dragAt      time.Time
	start       time.Time
	maxStep     int
	dragging    bool
	dragActive  bool
	targetDirty bool
	reduce      bool
}

// NewSliderState builds a slider state for element, seeded from seed. Call it
// inside a view; when element is Off it allocates no animation values.
func NewSliderState(element Element, seed SliderSeed) *SliderState {
	st := &SliderState{
		scratch:    newScratch(),
		element:    element,
		seed:       seed,
		displayed:  seed.Displayed,
		knob:       seed.Knob,
		target:     seed.Target,
		knobTarget: seed.KnobTarget,
		changedAt:  seed.ChangedAt,
		dragAt:     seed.DragAt,
		start:      seed.Start,
		maxStep:    seed.MaxStep,
		dragging:   seed.Dragging,
		dragActive: seed.DragActive,
	}
	if element.Valid() && ui.Current() != nil {
		ensureShaders()
		st.fracAnim = ui.NewAnimated(seed.Displayed, MotionCurve)
		st.knobAnim = ui.NewAnimated(seed.Knob, MotionCurve)
		if seed.Target != seed.Displayed {
			st.fracAnim.Set(seed.Target)
		}
		if seed.KnobTarget != seed.Knob {
			st.knobAnim.Set(seed.KnobTarget)
		}
		st.seed.HasAnimation = true
	}
	return st
}

// Seed returns the values to carry into the next rebuilt row.
func (st *SliderState) Seed() SliderSeed {
	if st == nil {
		return SliderSeed{}
	}
	out := st.seed
	out.Element = st.element
	out.Displayed = st.displayed
	out.Knob = st.knob
	out.Target = st.target
	out.KnobTarget = st.knobTarget
	out.ChangedAt = st.changedAt
	out.DragAt = st.dragAt
	out.Dragging = st.dragging
	out.DragActive = st.dragActive
	out.Start = st.start
	out.MaxStep = st.maxStep
	out.TargetDirty = st.targetDirty
	out.HasAnimation = st.fracAnim != nil
	return out
}

// SetElement switches the slider's element without resetting its position.
func (st *SliderState) SetElement(element Element) {
	if st == nil || st.element == element {
		return
	}
	st.element = element
	if element.Valid() {
		ensureShaders()
	}
}

// SetTarget sets the normalized intensity and knob position targets. The
// displayed values ease toward them along MotionCurve.
func (st *SliderState) SetTarget(frac, knob float32) {
	if st == nil {
		return
	}
	frac = max(0, min(1, frac))
	knob = max(0, min(1, knob))
	if frac == st.target && knob == st.knobTarget {
		return
	}
	st.target = frac
	st.knobTarget = knob
	st.targetDirty = true
	if !st.dragging {
		if st.fracAnim != nil {
			st.fracAnim.Set(frac)
		}
		if st.knobAnim != nil {
			st.knobAnim.Set(knob)
		}
	}
}

// Press starts a pointer drag at the current painter time.
func (st *SliderState) Press() {
	if st == nil {
		return
	}
	st.dragging = true
	st.dragAt = st.start
}

// Move tracks the pointer directly while dragging.
func (st *SliderState) Move(frac float32) {
	if st == nil {
		return
	}
	frac = max(0, min(1, frac))
	st.dragging = true
	st.dragAt = st.start
	if st.fracAnim != nil {
		st.fracAnim.Jump(frac)
	}
	if st.knobAnim != nil {
		st.knobAnim.Jump(frac)
	}
	st.displayed = frac
	st.knob = frac
}

// Release ends a pointer drag and eases back to the step targets.
func (st *SliderState) Release() {
	if st == nil {
		return
	}
	st.dragging = false
	st.dragAt = st.start
	if st.fracAnim != nil {
		st.fracAnim.Set(st.target)
	}
	if st.knobAnim != nil {
		st.knobAnim.Set(st.knobTarget)
	}
}

// FracNow is the displayed normalized intensity for painting and tests.
func (st *SliderState) FracNow() float32 {
	if st == nil {
		return 0
	}
	if st.reduce {
		return st.target
	}
	if st.fracAnim != nil {
		return st.fracAnim.Peek()
	}
	return st.target
}

// KnobNow is the displayed knob position for painting and tests.
func (st *SliderState) KnobNow() float32 {
	if st == nil {
		return 0
	}
	if st.reduce {
		return st.knobTarget
	}
	if st.knobAnim != nil {
		return st.knobAnim.Peek()
	}
	return st.knobTarget
}

// Animating reports whether the slider is still moving or its drag/changed
// particles are still settling.
func (st *SliderState) Animating(now time.Time) bool {
	if st == nil || !st.element.Valid() {
		return false
	}
	if st.dragging || st.dragActive {
		return true
	}
	if st.fracAnim != nil && !st.fracAnim.Settled() {
		return true
	}
	if st.knobAnim != nil && !st.knobAnim.Settled() {
		return true
	}
	if !st.changedAt.IsZero() && now.Sub(st.changedAt) < 900*time.Millisecond {
		return true
	}
	return false
}

// Draw paints the element rail, thumb and drag particles in r (the picker's
// track box). knobFrac is the thumb position along the rail; frac is the
// normalized intensity heat. It reports whether another frame is needed.
func (st *SliderState) Draw(p *ui.Painter, r ui.Rect, now time.Time, maxStep int, knobFrac float32, reduce bool) bool {
	if st == nil || !st.element.Valid() || r.W < 2*SliderTrackInset+20 || r.H < 24 {
		return false
	}
	ensureShaders()
	st.reduce = reduce
	if reduce {
		if st.fracAnim != nil {
			st.fracAnim.Jump(st.target)
		}
		if st.knobAnim != nil {
			st.knobAnim.Jump(st.knobTarget)
		}
	}
	st.maxStep = max(1, maxStep)
	if st.start.IsZero() {
		st.start = now
	}
	if st.targetDirty {
		st.changedAt = now
		st.targetDirty = false
	}
	if st.dragging {
		st.dragAt = now
	}
	frac := max(0, min(1, st.FracNow()))
	knob := max(0, min(1, knobFrac))
	if st.knobAnim != nil && !reduce {
		knob = max(0, min(1, st.knobAnim.Peek()))
	} else if st.reduce {
		knob = max(0, min(1, st.knobTarget))
	}
	st.displayed = frac
	st.knob = knob
	secs := float32(now.Sub(st.start).Seconds())
	if secs < 0 {
		secs = 0
	}
	changedAgo := float32(2)
	if !st.changedAt.IsZero() {
		changedAgo = max(0, min(2, float32(now.Sub(st.changedAt).Seconds())))
	}
	if st.dragging {
		st.dragAt = now
	}
	dragAgo := float32(1)
	if !st.dragAt.IsZero() {
		dragAgo = max(0, float32(now.Sub(st.dragAt).Seconds()))
	}
	st.dragActive = st.dragging || dragAgo < 0.10

	cy := float32(math.Round(float64(r.Y + r.H - 30)))
	left := float32(math.Round(float64(r.X + SliderTrackInset)))
	right := float32(math.Round(float64(r.X + r.W - SliderTrackInset)))
	x := float32(math.Round(float64(left + (right-left)*knob)))

	animating := st.drawElement(p, left, right, cy, x, frac, secs, changedAgo)
	if st.fracAnim != nil && !reduce && math.Abs(float64(st.fracAnim.Target()-frac)) > 0.0005 {
		animating = true
	}
	if st.knobAnim != nil && !reduce && math.Abs(float64(st.knobAnim.Target()-knob)) > 0.0005 {
		animating = true
	}
	if changedAgo < 1.2 || st.dragActive {
		animating = true
	}
	if reduce {
		return false
	}
	return animating
}

// SliderTrackInset keeps the demo rail's 10 DIP overhang inside the picker
// track box.
const SliderTrackInset = 14

func railRect(left, right, cy float32) ui.Rect {
	x := float32(math.Round(float64(left - 10)))
	y := float32(math.Round(float64(cy - railHalfBase)))
	w := float32(math.Round(float64(right - left + 20)))
	return ui.Rect{X: x, Y: y, W: w, H: 2 * railHalfBase}
}

// drawElement paints the rail base, the element's intensity effect and its
// thumb. frac is the eased intensity from 0 (Off) to 1 (top of the ladder).
// It reports whether the card should keep asking for animation frames.
func (sl *SliderState) drawElement(p *ui.Painter, left, right, cy, x, frac, secs, changedAgo float32) bool {
	switch sl.element {
	case Earth:
		return sl.drawEarth(p, left, right, cy, x, frac, secs, changedAgo)
	case Water:
		return sl.drawWaterEffect(p, left, right, cy, x, frac, secs, changedAgo)
	case Fire:
		return sl.drawFire(p, left, right, cy, x, frac, secs, changedAgo)
	case Air:
		return sl.drawAir(p, left, right, cy, x, frac, secs, changedAgo)
	case Lightning:
		return sl.drawLightning(p, left, right, cy, x, frac, secs, changedAgo)
	}
	return false
}

// fanBlades returns the air fan's continuous blade amount for an intensity:
// none at Off, fading in to 2 blades and morphing smoothly up to 4 blades
// as the level rises, so blade changes never pop.
func fanBlades(frac float32) float32 {
	if frac <= 0.002 {
		return 0
	}
	fade := smooth01(frac / 0.16)
	morph := smooth01((frac - 0.16) / 0.84)
	return fade * (2 + 2*morph)
}

// railBevel adds a crisp top highlight and bottom shade to a rail, so the
// track reads as a recessed groove.
func railBevel(p *ui.Painter, rail ui.Rect, tint s.Color, frac float32) {
	p.Fill(ui.Rect{X: rail.X + 10, Y: rail.Y + 1, W: rail.W - 20, H: 1}, tint.Alpha(0.10+0.12*frac), 0.5)
	p.Fill(ui.Rect{X: rail.X + 10, Y: rail.Y + rail.H - 2, W: rail.W - 20, H: 1}, s.Hex("#000000").Alpha(0.35), 0.5)
}

// fillLines draws crisp whole-DIP hairlines along the active fill's top and
// bottom edges and a bright 1 DIP edge at the current value.
func fillLines(p *ui.Painter, rail ui.Rect, x float32, frac float32, tint s.Color) {
	fade := smooth01(frac / 0.08)
	if fade <= 0.004 {
		return
	}
	w := float32(math.Round(float64(x - rail.X - 3)))
	if w < 1 {
		return
	}
	p.Fill(ui.Rect{X: rail.X + 3, Y: rail.Y + 2, W: w, H: 1}, tint.Alpha((0.36+0.32*frac)*fade), 0)
	p.Fill(ui.Rect{X: rail.X + 3, Y: rail.Y + rail.H - 3, W: w, H: 1}, tint.Alpha((0.14+0.14*frac)*fade), 0)
	p.Fill(ui.Rect{X: rail.X + 3 + w, Y: rail.Y + 2, W: 1, H: rail.H - 4}, tint.Alpha((0.40+0.45*frac)*fade), 0)
}

// ---------------------------------------------------------------- Earth

func (sl *SliderState) drawEarth(p *ui.Painter, left, right, cy, x, frac, secs, changedAgo float32) bool {
	rail := railRect(left, right, cy)
	// Stone slab rail with deep carved strata.
	p.Fill(rail, earthSoil, 10)
	var railPath ui.Path
	roundRect(&railPath, rail.X+0.5, rail.Y+0.5, rail.W-1, rail.H-1, 10)
	p.StrokePath(&railPath, 1.2, earthDeep.Alpha(0.65+0.30*frac))
	railBevel(p, rail, earthLight, frac)

	bands := [4]float32{cy - 10, cy - 3, cy + 4, cy + 10}
	for i, yy := range bands {
		c := earthDeep.Alpha(0.36 + 0.26*frac)
		if i%2 == 1 {
			c = earthLight.Alpha(0.10 + 0.16*frac)
		}
		p.Line(rail.X+6, yy, rail.X+rail.W-6, yy, 1.2, c)
	}

	// Active stone, warmed by the level, with glowing strata and seams.
	fade := smooth01(frac / 0.08)
	activeW := float32(math.Round(float64(max(0, x-rail.X))))
	if activeW > 0 && fade > 0.004 {
		p.Clip(rail, 10, func() {
			p.FillGradient(ui.Rect{X: rail.X, Y: rail.Y, W: activeW, H: rail.H}, ui.LinearGradient{
				Angle: 0,
				Stops: []ui.GradientStop{
					{Color: earthSoil.Mix(earthDeep, 0.30+0.25*frac).Alpha(fade), At: 0},
					{Color: earthSoil.Mix(earthDeep, 0.62+0.30*frac).Alpha(fade), At: 1},
				},
			}, 0)
			p.FillGradient(ui.Rect{X: rail.X, Y: cy + 1, W: activeW, H: rail.Y + rail.H - cy - 1}, ui.LinearGradient{
				Angle: 0,
				Stops: []ui.GradientStop{
					{Color: earthAccent.Alpha(0), At: 0},
					{Color: earthAccent.Alpha((0.16 + 0.18*frac) * fade), At: 1},
				},
			}, 0)
			for i, yy := range bands {
				p.Line(rail.X+6, yy, x, yy, 1.2, earthLight.Alpha((0.24+0.34*frac-0.04*float32(i))*fade))
			}
			// Jagged mineral seams glowing along the active stone.
			for i := range 2 {
				baseY := cy - 5 + float32(i)*10
				prevX, prevY := rail.X+8, baseY
				const steps = 16
				for k := 1; k <= steps; k++ {
					px := rail.X + 8 + (activeW-8)*float32(k)/steps
					if px > x-4 {
						break
					}
					py := baseY + (hash(i, k, 7)-0.5)*4
					p.Line(prevX, prevY, px, py, 1, earthAccent.Alpha((0.16+0.22*frac)*(0.5+0.5*hash(k, i, 9))*fade))
					prevX, prevY = px, py
				}
			}
			fillLines(p, rail, x, frac, earthLight)
			if frac > 0.01 {
				p.FillRadialGradient(ui.Rect{X: x - 30, Y: cy - 30, W: 60, H: 60}, ui.RadialGradient{
					Radius: 30,
					Stops: []ui.GradientStop{
						{Color: earthAccent.Alpha(0.30 * frac * fade), At: 0},
						{Color: earthAccent.Alpha(0), At: 1},
					},
				}, 30)
			}
		})
	}

	// Gravel, pebbles and small stones: richer and brighter with intensity.
	// A fixed pool of particles fades in by threshold, so the count never
	// pops as frac changes.
	for i := range 56 {
		show := reveal(frac, hash(i, 3, 9)*0.78)
		if show <= 0.004 {
			continue
		}
		px := rail.X + 8 + (rail.W-16)*hash(i, 3, 1)
		py := cy - 10 + 20*hash(i, 3, 2)
		r := 1.0 + 2.0*hash(i, 3, 3)
		a := 0.14 + 0.12*frac
		if px <= x {
			a = 0.34 + 0.42*frac*hash(i, 3, 4)
		}
		p.Fill(ui.Rect{X: px - r, Y: py - r + 0.8, W: r * 2, H: r * 2}, earthSoil.Alpha(0.55*show), r)
		p.Fill(ui.Rect{X: px - r, Y: py - r, W: r * 2, H: r * 2}, earthLight.Alpha(a*show), r)
	}
	// Fine soil grains scattered along the slab.
	for i := range 52 {
		show := reveal(frac, hash(i, 41, 9)*0.82)
		if show <= 0.004 {
			continue
		}
		px := rail.X + 6 + (rail.W-12)*hash(i, 41, 1)
		py := cy - 10 + 20*hash(i, 41, 2)
		r := 0.5 + 0.9*hash(i, 41, 3)
		a := 0.16 + 0.18*frac*hash(i, 41, 4)
		if px > x {
			a = 0.07 + 0.06*frac
		}
		p.Fill(ui.Rect{X: px - r, Y: py - r, W: r * 2, H: r * 2}, earthLight.Alpha(a*show), r)
	}

	// Stop notches as small standing stones; warm blend follows displayed level.
	pos := frac * float32(max(1, sl.maxStep))
	offFade := smooth01(frac / 0.08)
	for i := range sl.maxStep + 1 {
		sx := left + (right-left)*float32(i)/float32(max(1, sl.maxStep))
		h := 6 + 5*frac
		warm := smooth01(pos-float32(i)+1) * offFade
		c := earthDeep.Alpha(0.85).Mix(earthAccent.Alpha(0.45+0.55*frac), warm)
		p.Fill(ui.Rect{X: sx - 1.2, Y: cy - h, W: 2.4, H: h * 2}, c, 1.2)
	}

	// Dust kicked up while the rock moves (DrawInstances soft particles).
	if changedAgo < 0.85 && frac > 0.001 {
		k := changedAgo / 0.85
		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		n := 19
		for i := range n {
			show := reveal(frac, hash(i, 7, 9)*0.6)
			if show <= 0.004 {
				continue
			}
			ang := hash(i, 7, 1) * math.Pi
			dist := (8 + 26*k*(0.4+0.6*hash(i, 7, 2))) * (0.6 + 0.6*frac)
			dx := float32(math.Cos(float64(ang))) * dist
			dy := -float32(math.Sin(float64(ang))) * dist * 0.45
			size := 6 + 8*(1-k)*hash(i, 7, 3)
			alpha := (1 - k) * (0.35 + 0.45*hash(i, 7, 4)) * (0.5 + 0.5*frac) * show
			col := earthDeep.Mix(earthLight, 0.35+0.45*hash(i, 7, 5))
			sl.addDot(x+dx, cy+dy, size, col, alpha)
		}
		sl.drawDots(p)
	}

	// Warm glow behind the rock, scaled by intensity.
	if frac > 0.01 {
		glowA := (0.24 + 0.10*float32(math.Sin(float64(secs)*1.6))) * frac
		p.FillRadialGradient(ui.Rect{X: x - 30, Y: cy - 30, W: 60, H: 60}, ui.RadialGradient{
			Radius: 30,
			Stops: []ui.GradientStop{
				{Color: earthAccent.Alpha(glowA), At: 0},
				{Color: earthAccent.Alpha(0), At: 1},
			},
		}, 30)
	}

	drawFacetedRock(p, x, cy, thumbRBase*16/13, secs, frac)

	// Soil, gravel and dust thrown from the thumb while dragging the rail.
	if sl.dragActive {
		dx := x
		p.FillRadialGradient(ui.Rect{X: dx - 24, Y: cy - 24, W: 48, H: 48}, ui.RadialGradient{
			Radius: 24,
			Stops: []ui.GradientStop{
				{Color: earthLight.Alpha((0.24 + 0.18*frac) * 0.9), At: 0},
				{Color: earthLight.Alpha(0), At: 1},
			},
		}, 24)

		// Impact rings expanding from the drag point.
		for i := range 2 {
			k := float32(math.Mod(float64(secs*1.6+float32(i)*0.5), 1))
			var ring ui.Path
			ring.Circle(dx, cy, 5+14*k)
			p.StrokePath(&ring, 1.3, earthLight.Alpha((1-k)*(0.35+0.30*frac)))
		}

		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		n := 30
		for i := range n {
			show := reveal(frac, hash(i, 23, 9)*0.5)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 23, 1)
			speed := 1.1 + 0.9*hash(i, 23, 2)
			phase := float32(math.Mod(float64(secs*speed+seed*5.0), 1))
			vx := (hash(i, 23, 3) - 0.5) * (58 + 38*frac)
			vy := -(20 + 24*hash(i, 23, 4)) * (0.6 + 0.4*frac)
			px := dx + vx*phase
			py := cy - 2 + vy*phase + 44*phase*phase
			size := 4.5 + 6*(1-phase)*seed
			alpha := (1 - phase) * (0.50 + 0.35*seed) * (0.65 + 0.35*frac) * show
			col := earthDeep.Mix(earthLight, 0.5+0.45*hash(i, 23, 5))
			sl.addDot(px, py, size, col, alpha)
		}
		sl.drawDots(p)

		// Solid gravel pebbles arcing out of the drag point.
		for i := range 18 {
			show := reveal(frac, hash(i, 29, 9)*0.5)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 29, 1)
			phase := float32(math.Mod(float64(secs*(1.5+0.7*seed)+seed*4.0), 1))
			vx := (hash(i, 29, 2) - 0.5) * (56 + 40*frac)
			vy := -(22 + 26*hash(i, 29, 3)) * (0.6 + 0.4*frac)
			px := dx + vx*phase
			py := cy + 2 + vy*phase + 46*phase*phase
			r := 2.8 + 2.8*seed
			a := (1 - phase) * 0.98 * show
			p.Fill(ui.Rect{X: px - r - 0.8, Y: py - r - 0.4, W: 2*r + 1.6, H: 2*r + 1.6}, earthSoil.Alpha(a*0.7), (r+0.8)*0.7)
			c := earthDeep.Mix(earthLight, 0.55+0.45*hash(i, 29, 4)).Alpha(a)
			p.Fill(ui.Rect{X: px - r, Y: py - r, W: 2 * r, H: 2 * r}, c, r*0.7)
		}
	}

	return frac > 0.002 || changedAgo < 0.85 || sl.dragActive
}

func drawFacetedRock(p *ui.Painter, cx, cy, radius, secs, frac float32) {
	var shadow ui.Path
	shadow.Circle(cx, cy+radius+2, radius*0.72)
	p.FillPath(&shadow, s.Hex("#000000").Alpha(0.32))

	var rock ui.Path
	var pts [7][2]float32
	for i := range pts {
		ang := float64(float32(i)/7*2*math.Pi - math.Pi/2)
		rr := radius * (0.86 + 0.18*hash(i, 11, 1))
		pts[i] = [2]float32{cx + rr*float32(math.Cos(ang)), cy + rr*float32(math.Sin(ang))}
		if i == 0 {
			rock.MoveTo(pts[i][0], pts[i][1])
		} else {
			rock.LineTo(pts[i][0], pts[i][1])
		}
	}
	rock.Close()
	p.FillPath(&rock, earthSoil.Mix(earthDeep, 0.35+0.5*frac))
	p.StrokePath(&rock, 1.7, earthDeep.Mix(earthAccent, 0.25+0.75*frac))

	// Top-left facet catching light.
	var facet ui.Path
	facet.MoveTo(cx-2, cy-radius*0.78)
	facet.LineTo(cx+radius*0.62, cy-radius*0.2)
	facet.LineTo(cx+radius*0.15, cy+radius*0.12)
	facet.LineTo(cx-radius*0.45, cy-radius*0.1)
	facet.Close()
	p.FillPath(&facet, earthLight.Alpha(0.18+0.36*frac))

	// Lower-right shadow facet for depth.
	var shade ui.Path
	shade.MoveTo(cx+radius*0.62, cy-radius*0.2)
	shade.LineTo(cx+radius*0.8, cy+radius*0.35)
	shade.LineTo(cx+radius*0.15, cy+radius*0.12)
	shade.Close()
	p.FillPath(&shade, earthSoil.Alpha(0.55))

	if frac > 0.01 {
		// A slow breathing glint, scaled by intensity.
		glint := (0.40 + 0.25*float32(math.Sin(float64(secs)*1.4))) * frac
		var dot ui.Path
		dot.Circle(cx-radius*0.28, cy-radius*0.3, 1.8+0.6*frac)
		p.FillPath(&dot, earthLight.Alpha(glint))
	}
}

// ---------------------------------------------------------------- Water

func (sl *SliderState) drawWaterEffect(p *ui.Painter, left, right, cy, x, frac, secs, changedAgo float32) bool {
	rail := railRect(left, right, cy)
	p.Fill(rail, waterBed, 12)
	var railPath ui.Path
	roundRect(&railPath, rail.X+0.5, rail.Y+0.5, rail.W-1, rail.H-1, 12)
	p.StrokePath(&railPath, 1, waterDeep.Alpha(0.42+0.36*frac))
	railBevel(p, rail, waterLight, frac)

	if frac > 0.002 {
		activeW := float32(math.Round(float64(max(0, x-rail.X))))
		if activeW > 1 {
			active := ui.Rect{X: rail.X, Y: rail.Y, W: activeW, H: rail.H}
			p.Clip(rail, 12, func() {
				drawWater(p, active, secs, frac)
				fillLines(p, rail, x, frac, waterLight)
			})
			// Bright surface glint and a softer secondary sheen line.
			sl.drawWaveLine(p, rail.X+4, x-2, cy-9+7*(1-frac), secs, waterLight.Alpha(0.62*frac), 1.6, 1.4)
			sl.drawWaveLine(p, rail.X+6, x-4, cy-3+5*(1-frac), secs+1.1, waterAccent.Alpha(0.28*frac), 1.0, 1.1)
		}
	}

	// Bubbles drifting up in the active water (DrawInstances rings).
	if frac > 0.02 && x > rail.X+8 {
		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		n := 12
		span := x - rail.X - 6
		for i := range n {
			show := reveal(frac, hash(i, 5, 9)*0.65)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 5, 1)
			speed := 0.25 + 0.35*hash(i, 5, 2)
			phase := float32(math.Mod(float64(secs*speed+seed), 1))
			bx := rail.X + 6 + span*(0.08+0.84*seed)
			by := cy + 9 - phase*(9+8*frac)
			size := 6 + 5*seed
			alpha := (1 - phase) * (0.45 + 0.45*frac) * show
			sl.partRects = append(sl.partRects, ui.Rect{X: bx - size/2, Y: by - size/2, W: size, H: size})
			sl.partData = append(sl.partData, alpha)
		}
		// Micro-bubbles for finer sparkle.
		for i := range 11 {
			show := reveal(frac, hash(i, 43, 9)*0.65)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 43, 1)
			speed := 0.4 + 0.4*hash(i, 43, 2)
			phase := float32(math.Mod(float64(secs*speed+seed*2.0), 1))
			bx := rail.X + 8 + span*(0.05+0.90*hash(i, 43, 3))
			by := cy + 9 - phase*(10+8*frac)
			size := 3 + 2*seed
			alpha := (1 - phase) * (0.40 + 0.35*frac) * show
			sl.partRects = append(sl.partRects, ui.Rect{X: bx - size/2, Y: by - size/2, W: size, H: size})
			sl.partData = append(sl.partData, alpha)
		}
		p.Clip(rail, 12, func() {
			bubbleShader.DrawInstances(p, shader.Instances{Rects: sl.partRects, Data: sl.partData, Stride: 1}, shader.Options{})
		})
	}

	// Ripples after movement.
	if changedAgo < 0.9 && frac > 0.002 {
		k := changedAgo / 0.9
		for i := range 2 {
			rr := 18 + (12+float32(i)*9)*k
			var ring ui.Path
			ring.Circle(x, cy, rr)
			p.StrokePath(&ring, 1.3, waterLight.Alpha((1-k)*0.75/(1+float32(i))*frac))
		}
	}

	// Soft continuous pulse around the droplet.
	if frac > 0.01 {
		pulse := 0.5 + 0.5*float32(math.Sin(float64(secs)*2.0))
		var halo ui.Path
		halo.Circle(x, cy, 16+pulse*3)
		p.StrokePath(&halo, 1, waterAccent.Alpha((0.14+0.12*pulse)*frac))
	}

	drawDroplet(p, x, cy, frac, secs, thumbRBase)

	// Droplets falling and splashing from the thumb while dragging.
	if sl.dragActive && frac > 0.01 {
		dx := x
		pulse := 0.5 + 0.5*float32(math.Sin(float64(secs)*6.0))
		p.FillRadialGradient(ui.Rect{X: dx - 22, Y: cy - 22, W: 44, H: 44}, ui.RadialGradient{
			Radius: 22,
			Stops: []ui.GradientStop{
				{Color: waterLight.Alpha((0.34 + 0.22*pulse) * frac), At: 0},
				{Color: waterLight.Alpha(0), At: 1},
			},
		}, 22)
		// Rings expanding where the thumb disturbs the water.
		for i := range 2 {
			k := float32(math.Mod(float64(secs*1.8+float32(i)*0.5), 1))
			var ring ui.Path
			ring.Circle(dx, cy, 6+16*k)
			p.StrokePath(&ring, 1.2, waterLight.Alpha((1-k)*(0.40+0.30*frac)))
		}
		// Bright bead at the source of the drips.
		p.Fill(ui.Rect{X: dx - 3, Y: cy - 1, W: 6, H: 6}, waterLight.Alpha((0.75+0.25*pulse)*frac), 3)
		n := 16
		for i := range n {
			show := reveal(frac, hash(i, 31, 9)*0.55)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 31, 1)
			speed := 1.2 + 0.9*hash(i, 31, 2)
			phase := float32(math.Mod(float64(secs*speed+seed*3.0), 1))
			px := dx + (seed-0.5)*36
			startY := cy + 3 + 5*hash(i, 31, 3)
			endY := cy + 22
			y := startY + phase*(endY-startY)
			w := 3.0 + 1.0*seed
			h := 4.5 + 6.0*phase
			p.Fill(ui.Rect{X: px - w/2, Y: y - h/2, W: w, H: h}, waterLight.Alpha((0.95-0.30*phase)*frac*show), w/2)
			if phase > 0.70 {
				k := (phase - 0.70) / 0.30
				var ring ui.Path
				ring.Circle(px, endY+2, 2+5*k)
				p.StrokePath(&ring, 1.3, waterLight.Alpha((1-k)*0.85*frac*show))
				p.Fill(ui.Rect{X: px - 5*k - 1.2, Y: endY - 6*k - 1.2, W: 2.4, H: 2.4}, waterLight.Alpha((1-k)*0.9*frac*show), 1.2)
				p.Fill(ui.Rect{X: px + 5*k - 1.2, Y: endY - 7*k - 1.2, W: 2.4, H: 2.4}, waterLight.Alpha((1-k)*0.9*frac*show), 1.2)
			}
		}
	}

	return frac > 0.002 || changedAgo < 0.9 || sl.dragActive
}

func drawDroplet(p *ui.Painter, cx, cy, frac, secs, r float32) {
	k := r / 13
	var shadow ui.Path
	shadow.Circle(cx, cy+15*k, 10*k)
	p.FillPath(&shadow, s.Hex("#000000").Alpha(0.30))

	// Dry pebble at Off; glassy droplet as intensity rises.
	var drop ui.Path
	drop.Circle(cx, cy, r)
	p.FillPath(&drop, s.Hex("#15262f").Mix(waterDeep, 0.25+0.55*frac))

	if frac > 0.002 {
		pulse := 0.85 + 0.15*float32(math.Sin(float64(secs)*2.4))
		p.FillRadialGradient(ui.Rect{X: cx - r, Y: cy - r, W: 2 * r, H: 2 * r}, ui.RadialGradient{
			Radius: r,
			Stops: []ui.GradientStop{
				{Color: waterAccent.Alpha((0.32 + 0.36*frac) * pulse), At: 0.1},
				{Color: waterAccent.Alpha(0), At: 1},
			},
		}, r)
	}
	p.StrokePath(&drop, 1.2+0.4*k, waterDeep.Mix(waterAccent, 0.15+0.85*frac))

	if frac > 0.01 {
		var hi ui.Path
		hi.Circle(cx-4*k, cy-5*k, (3.0+1.2*frac)*k)
		p.FillPath(&hi, waterLight.Alpha(0.22+0.55*frac))
		var glint ui.Path
		glint.Circle(cx+4*k, cy+5*k, (1.2+0.5*frac)*k)
		p.FillPath(&glint, waterLight.Alpha(0.12+0.40*frac))
	}
}

// ---------------------------------------------------------------- Fire

func (sl *SliderState) drawFire(p *ui.Painter, left, right, cy, x, frac, secs, changedAgo float32) bool {
	rail := railRect(left, right, cy)
	// Cold charcoal rail: at Off there is no fire at all.
	p.Fill(rail, fireBed, 10)
	var railPath ui.Path
	roundRect(&railPath, rail.X+0.5, rail.Y+0.5, rail.W-1, rail.H-1, 10)
	p.StrokePath(&railPath, 1, fireDeep.Alpha(0.32+0.38*frac))
	railBevel(p, rail, fireAccent, frac)

	// Charcoal flecks.
	for i := range 18 {
		px := rail.X + 10 + (rail.W-20)*hash(i, 17, 1)
		py := cy - 8 + 16*hash(i, 17, 2)
		r := 0.8 + 1.2*hash(i, 17, 3)
		p.Fill(ui.Rect{X: px - r, Y: py - r, W: 2 * r, H: 2 * r}, s.Hex("#241a17").Alpha(0.55+0.3*hash(i, 17, 4)), r)
	}

	if frac > 0.002 {
		activeW := float32(math.Round(float64(max(0, x-rail.X))))
		if activeW > 1 {
			p.Clip(rail, 10, func() {
				p.FillGradient(ui.Rect{X: rail.X, Y: rail.Y, W: activeW, H: rail.H}, ui.LinearGradient{
					Angle: 0,
					Stops: []ui.GradientStop{
						{Color: s.Hex("#231310").Mix(fireDeep, 0.18+0.25*frac), At: 0},
						{Color: s.Hex("#2a1712").Mix(fireDeep, 0.45+0.40*frac), At: 1},
					},
				}, 0)
				// Jagged glowing cracks along the heated rail.
				for i := range 3 {
					baseY := cy - 6 + float32(i)*6
					prevX, prevY := rail.X+8, baseY
					const steps = 14
					for k := 1; k <= steps; k++ {
						px := rail.X + 8 + (activeW-8)*float32(k)/steps
						if px > x-4 {
							break
						}
						py := baseY + (hash(i, k, 2)-0.5)*5
						fl := 0.35 + 0.35*float32(math.Sin(float64(secs*2.6+float32(k)*0.9+float32(i))))
						p.Line(prevX, prevY, px, py, 1.1+0.5*frac, fireAccent.Alpha((0.20+0.35*fl)*(0.35+0.65*frac)))
						prevX, prevY = px, py
					}
				}
				// Hot base glow along the active rail.
				p.FillGradient(ui.Rect{X: rail.X, Y: cy + 3, W: activeW, H: 10}, ui.LinearGradient{
					Angle: 0,
					Stops: []ui.GradientStop{
						{Color: fireAccent.Alpha(0), At: 0},
						{Color: fireAccent.Alpha(0.26 * frac), At: 1},
					},
				}, 0)
				fillLines(p, rail, x, frac, fireLight)
			})
		}
	}

	// Stop coals: cold until the level warms them; the warm blend follows the
	// displayed level so switching steps never pops.
	pos := frac * float32(max(1, sl.maxStep))
	offFade := smooth01(frac / 0.08)
	for i := range sl.maxStep + 1 {
		sx := left + (right-left)*float32(i)/float32(max(1, sl.maxStep))
		var coal ui.Path
		coal.Circle(sx, cy, 2.2+1.2*frac)
		warm := smooth01(pos-float32(i)+1) * offFade
		c := s.Hex("#33221c").Mix(fireDeep.Mix(fireAccent, 0.35+0.65*frac), warm)
		p.FillPath(&coal, c)
	}

	if frac > 0.002 {
		fb := (32 + 30*frac) * thumbRBase / 13
		fby := cy - 6 - 12*frac

		// Halo around the fireball.
		p.FillRadialGradient(ui.Rect{X: x - fb*0.62, Y: fby - fb*0.62, W: fb * 1.24, H: fb * 1.24}, ui.RadialGradient{
			Radius: fb * 0.62,
			Stops: []ui.GradientStop{
				{Color: fireAccent.Alpha((0.22 + 0.10*float32(math.Sin(float64(secs)*3.0))) * frac), At: 0},
				{Color: fireAccent.Alpha(0), At: 1},
			},
		}, fb*0.62)

		// Burning fireball: layered outer/mid/inner flames and white-hot core.
		drawFireball(p, ui.Rect{X: x - fb/2, Y: fby - fb/2, W: fb, H: fb}, secs, frac)

		// Embers and sparks (DrawInstances soft dots).
		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		n := 34
		for i := range n {
			show := reveal(frac, hash(i, 9, 9)*0.65)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 9, 1)
			speed := 0.4 + 0.6*hash(i, 9, 2)
			phase := float32(math.Mod(float64(secs*speed+seed), 1))
			spread := 16 + 34*frac
			px := x + (seed-0.5)*spread + (5+10*frac)*float32(math.Sin(float64(secs*2.4+seed*7)))
			py := fby - fb*0.28 - phase*(7+11*frac)
			size := 5 + 6*(1-phase)*seed*(0.5+0.5*frac)
			alpha := (1 - phase) * (0.55 + 0.45*seed) * (0.55 + 0.45*frac) * show
			col := fireAccent.Mix(fireLight, 0.25+0.65*hash(i, 9, 3))
			sl.addDot(px, py, size, col, alpha)
		}
		// A few sparks jumping off the rail.
		for i := range 7 {
			show := reveal(frac, hash(i, 19, 9)*0.65)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 19, 1)
			phase := float32(math.Mod(float64(secs*(0.5+0.5*seed)+seed*3.0), 1))
			px := rail.X + 10 + max(1, x-rail.X-16)*seed
			py := cy - 2 - phase*18
			sl.addDot(px, py, 4+3*seed, fireLight, (1-phase)*0.70*frac*show)
		}
		// Fine hot sparks glittering around the fireball's crown.
		for i := range 18 {
			show := reveal(frac, hash(i, 47, 9)*0.65)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 47, 1)
			speed := 0.8 + 0.9*hash(i, 47, 2)
			phase := float32(math.Mod(float64(secs*speed+seed*4.0), 1))
			px := x + (seed-0.5)*(fb*0.9) + 4*float32(math.Sin(float64(secs*4.0+seed*9)))
			py := fby - fb*0.25 - phase*(6+10*frac)
			sl.addDot(px, py, 3.2+2.4*seed, fireLight.Mix(s.Hex("#fff6d8"), 0.5+0.4*hash(i, 47, 3)), (1-phase)*(0.70+0.25*seed)*frac*show)
		}
		sl.drawDots(p)
	}

	drawEmber(p, x, cy, frac, secs, thumbRBase)

	// Bright sparks and a flash at the thumb while dragging the rail,
	// drawn over the thumb so the drag origin reads clearly.
	if frac > 0.002 && sl.dragActive {
		dx := x
		fl := 0.55 + 0.45*float32(math.Sin(float64(secs)*14.0))
		p.FillRadialGradient(ui.Rect{X: dx - 26, Y: cy - 26, W: 52, H: 52}, ui.RadialGradient{
			Radius: 26,
			Stops: []ui.GradientStop{
				{Color: fireLight.Alpha((0.50 + 0.35*fl) * (0.5 + 0.5*frac)), At: 0},
				{Color: fireAccent.Alpha(0), At: 1},
			},
		}, 26)
		// Expanding flash ring at the pointer.
		for i := range 2 {
			k := float32(math.Mod(float64(secs*2.4+float32(i)*0.5), 1))
			var ring ui.Path
			ring.Circle(dx, cy, 5+18*k)
			p.StrokePath(&ring, 1.2, fireLight.Alpha((1-k)*(0.50+0.30*frac)))
		}
		// Bright core bead at the source.
		p.Fill(ui.Rect{X: dx - 3.5, Y: cy - 3.5, W: 7, H: 7}, fireLight.Alpha((0.80+0.20*fl)*(0.6+0.4*frac)), 3.5)

		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		for i := range 28 {
			show := reveal(frac, hash(i, 37, 9)*0.5)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 37, 1)
			speed := 1.4 + 1.2*hash(i, 37, 2)
			phase := float32(math.Mod(float64(secs*speed+seed*4.0), 1))
			ang := (hash(i, 37, 3) - 0.5) * 2.6
			dist := (8 + 44*phase) * (0.65 + 0.45*frac)
			px := dx + float32(math.Sin(float64(ang)))*dist
			py := cy - 2 - float32(math.Cos(float64(ang)))*dist + 24*phase*phase
			size := 6 + 6*(1-phase)*seed
			alpha := (1 - phase) * (0.85 + 0.15*seed) * (0.55 + 0.45*frac) * show
			col := fireAccent.Mix(fireLight, 0.55+0.45*hash(i, 37, 4))
			if hash(i, 37, 5) > 0.65 {
				col = fireLight.Mix(s.Hex("#fff6d8"), 0.55+0.35*hash(i, 37, 6))
			}
			sl.addDot(px, py, size, col, alpha)
		}
		sl.drawDots(p)
	}

	return frac > 0.002 || changedAgo < 0.8 || sl.dragActive
}

func drawEmber(p *ui.Painter, cx, cy, frac, secs, r float32) {
	k := r / 13
	var shadow ui.Path
	shadow.Circle(cx, cy+15*k, 10*k)
	p.FillPath(&shadow, s.Hex("#000000").Alpha(0.30))

	// Cold coal at Off; glowing ember as intensity rises.
	var coal ui.Path
	coal.Circle(cx, cy, r)
	p.FillPath(&coal, s.Hex("#33231d").Mix(fireDeep, 0.20+0.55*frac))
	p.StrokePath(&coal, 1.2+0.3*k, fireDeep.Mix(fireAccent, 0.12+0.88*frac))

	if frac > 0.002 {
		pulse := 0.85 + 0.15*float32(math.Sin(float64(secs)*3.4))
		p.FillRadialGradient(ui.Rect{X: cx - 10*k, Y: cy - 10*k, W: 20 * k, H: 20 * k}, ui.RadialGradient{
			Radius: 10 * k,
			Stops: []ui.GradientStop{
				{Color: fireLight.Alpha((0.30 + 0.55*frac) * pulse), At: 0.05},
				{Color: fireAccent.Alpha((0.28 + 0.35*frac) * pulse), At: 0.55},
				{Color: fireAccent.Alpha(0), At: 1},
			},
		}, 10*k)
		ca := 0.30 + 0.55*frac
		p.Line(cx-5*k, cy-2*k, cx+1*k, cy+4*k, 1.2*k, fireLight.Alpha(ca))
		p.Line(cx+1*k, cy+4*k, cx+6*k, cy-1*k, 1.0*k, fireAccent.Alpha(ca))
		p.Line(cx-2*k, cy+5*k, cx-5*k, cy+8*k, 1.0*k, fireAccent.Alpha(ca*0.8))
	}
}

// ---------------------------------------------------------------- Air

func (sl *SliderState) drawAir(p *ui.Painter, left, right, cy, x, frac, secs, changedAgo float32) bool {
	rail := railRect(left, right, cy)
	p.Fill(rail, airBed, 12)
	var railPath ui.Path
	roundRect(&railPath, rail.X+0.5, rail.Y+0.5, rail.W-1, rail.H-1, 12)
	p.StrokePath(&railPath, 1, airDeep.Alpha(0.32+0.40*frac))
	railBevel(p, rail, airLight, frac)

	// Active air fill with crisp fill lines.
	activeW := float32(math.Round(float64(max(0, x-rail.X))))
	if frac > 0.002 && activeW > 1 {
		p.Clip(rail, 12, func() {
			p.FillGradient(ui.Rect{X: rail.X, Y: rail.Y, W: activeW, H: rail.H}, ui.LinearGradient{
				Angle: 0,
				Stops: []ui.GradientStop{
					{Color: airDeep.Alpha(0.10 + 0.12*frac), At: 0},
					{Color: airDeep.Alpha(0.30 + 0.30*frac), At: 1},
				},
			}, 0)
			fillLines(p, rail, x, frac, airLight)
		})
	}

	// Stop ticks as small wind chevrons; warm blend follows the displayed level.
	pos := frac * float32(max(1, sl.maxStep))
	offFade := smooth01(frac / 0.08)
	for i := range sl.maxStep + 1 {
		sx := float32(math.Round(float64(left + (right-left)*float32(i)/float32(max(1, sl.maxStep)))))
		warm := smooth01(pos-float32(i)+1) * offFade
		c := airDeep.Alpha(0.55+0.25*frac).Mix(airAccent.Alpha(0.55+0.45*frac), warm)
		p.Line(sx-2.5, cy-4, sx+1.5, cy, 1.3, c)
		p.Line(sx+1.5, cy, sx-2.5, cy+4, 1.3, c)
	}

	blades := fanBlades(frac)
	wind := 0.7 + 1.5*frac

	// Everything that moves stays inside the track region, so gusts, motes,
	// leaves and the fan never spill outside the slider at either end.
	clip := ui.Rect{X: rail.X - 4, Y: rail.Y - 10, W: rail.W + 8, H: rail.H + 20}
	p.Clip(clip, 16, func() {
		if frac > 0.002 {
			// Two faint drift dashes along the whole channel.
			drift := float32(math.Mod(float64(secs*0.05*wind), 1))
			sl.drawStreak(p, rail.X+8, rail.X+rail.W-8, cy-3, drift, 0.26, secs*0.4, airBed, airAccent, 0.10+0.16*frac, 1.1, 1.2+1.0*frac)
			drift2 := float32(math.Mod(float64(secs*0.05*wind+0.55), 1))
			sl.drawStreak(p, rail.X+8, rail.X+rail.W-8, cy+3, drift2, 0.20, secs*0.4+1.3, airBed, airAccent, 0.08+0.13*frac, 1.0, 1.0+0.8*frac)

			if x > rail.X+24 {
				// Stronger gusts sliding up to the fan.
				slides := [4]float32{0.04, 0.30, 0.54, 0.72}
				ys := [4]float32{cy - 8, cy - 2, cy + 4, cy + 9}
				speeds := [4]float32{0.14, 0.20, 0.11, 0.17}
				for i := range 4 {
					slide := float32(math.Mod(float64(secs*speeds[i]*wind+slides[i]), 1))
					sl.drawStreak(p, rail.X+8, x-6, ys[i], slide, 0.36, secs+float32(i)*0.7, airBed, airAccent,
						(0.40+0.42*frac)/(1+0.16*float32(i)), 2.1-0.22*float32(i), 2.2+2.2*frac)
				}
			}

			// Trailing wisps behind the fan, only where the rail has room.
			if x-42 > rail.X+8 {
				for i := range 3 {
					yy := cy - 7 + float32(i)*7
					slide := float32(math.Mod(float64(secs*(0.55+0.15*float32(i))*(0.6+1.2*frac)), 1))
					sl.drawStreak(p, x-42, x-6, yy, slide*0.6, 0.42, secs+float32(i)*0.8, airBed, airAccent,
						0.26+0.36*frac, 1.3, 1.8+1.2*frac)
				}
			}

			// Fine motes and wind fluff (catkins) drifting in the active air.
			sl.partRects = sl.partRects[:0]
			sl.partData = sl.partData[:0]
			span := max(1, x-rail.X-8)
			n := 19
			for i := range n {
				show := reveal(frac, hash(i, 13, 9)*0.65)
				if show <= 0.004 {
					continue
				}
				seed := hash(i, 13, 1)
				phase := float32(math.Mod(float64(secs*(0.30+0.45*seed)*(0.6+1.0*frac)+seed*2.0), 1))
				px := rail.X + 8 + span*phase
				if px > x+4 {
					continue
				}
				py := cy - 11 + 22*hash(i, 13, 2) + 3*float32(math.Sin(float64(secs*2.4+seed*7)))
				size := 6 + 4*seed
				alpha := (0.30 + 0.55*(1-phase)) * frac * show
				col := airAccent.Mix(airLight, 0.3+0.5*seed)
				sl.addDot(px, py, size, col, alpha)
			}
			for i := range 13 {
				show := reveal(frac, hash(i, 53, 9)*0.65)
				if show <= 0.004 {
					continue
				}
				seed := hash(i, 53, 1)
				phase := float32(math.Mod(float64(secs*(0.12+0.16*seed)*(0.6+1.2*frac)+seed*3.0), 1))
				px := rail.X + 10 + span*(0.04+0.92*phase)
				if px > x+6 {
					continue
				}
				py := cy - 12 + 24*hash(i, 53, 2) + 4*float32(math.Sin(float64(secs*1.8+seed*8)))
				size := 10 + 6*seed
				alpha := (0.22 + 0.24*(1-phase)) * (0.55 + 0.45*frac) * show
				sl.addDot(px, py, size, airLight, alpha)
				sl.addDot(px, py, 3.2+1.6*seed, s.Hex("#ffffff"), alpha*1.4)
			}
			sl.drawDots(p)

			// Green tree leaves fluttering, spinning and drifting with the wind.
			sl.partRects = sl.partRects[:0]
			sl.leafData = sl.leafData[:0]
			leafSpan := max(1, x-rail.X-14)
			for i := range 10 {
				show := reveal(frac, hash(i, 59, 9)*0.6)
				if show <= 0.004 {
					continue
				}
				seed := hash(i, 59, 1)
				speed := (0.10 + 0.16*hash(i, 59, 2)) * (0.7 + 1.5*frac)
				phase := float32(math.Mod(float64(secs*speed+seed*4.0), 1))
				px := rail.X + 10 + leafSpan*phase
				if px > x+2 {
					continue
				}
				py := cy - 10 + 20*hash(i, 59, 3) + 4*float32(math.Sin(float64(secs*(2.2+1.5*frac)+seed*9)))
				size := 10 + 6*seed
				angle := float32(secs)*(1.8+3.0*frac)*(0.8+0.7*seed) + float32(i)*1.3 + 0.9*float32(math.Sin(float64(secs*(4.5+2.0*frac)+seed*7)))
				edge := float32(math.Sin(float64(phase) * math.Pi))
				alpha := (0.40 + 0.55*edge) * frac * show
				sl.partRects = append(sl.partRects, ui.Rect{X: px - size/2, Y: py - size/2, W: size, H: size})
				sl.leafData = append(sl.leafData, angle, alpha, hash(i, 59, 5))
			}
			if len(sl.partRects) > 0 {
				leafShader.DrawInstances(p, shader.Instances{Rects: sl.partRects, Data: sl.leafData, Stride: 3}, shader.Options{})
			}

			// Rings pulsing off the fan while dragging the rail.
			if sl.dragActive {
				for i := range 3 {
					k := float32(math.Mod(float64(secs*2.2+float32(i)*0.33), 1))
					var ring ui.Path
					ring.Circle(x, cy, 16+16*k)
					p.StrokePath(&ring, 1.3, airAccent.Alpha((1-k)*(0.45+0.30*frac)))
				}
			}
		}

		drawVortexThumb(p, x, cy, frac, secs, blades, thumbRBase)
	})

	return frac > 0.002 || changedAgo < 0.8 || sl.dragActive
}

func drawVortexThumb(p *ui.Painter, cx, cy, frac, secs, blades, r float32) {
	k := r / 13
	var shadow ui.Path
	shadow.Circle(cx, cy+15*k, 10*k)
	p.FillPath(&shadow, s.Hex("#000000").Alpha(0.30))

	if frac <= 0.002 {
		// Still air at Off: a plain, calm ring.
		var ring ui.Path
		ring.Circle(cx, cy, r)
		p.FillPath(&ring, s.Hex("#16282b"))
		p.StrokePath(&ring, 1.0+0.4*k, airDeep.Alpha(0.8))
		var eye ui.Path
		eye.Circle(cx, cy, 2.6*k)
		p.FillPath(&eye, airDeep.Alpha(0.9))
		return
	}

	p.FillRadialGradient(ui.Rect{X: cx - 28*k, Y: cy - 28*k, W: 56 * k, H: 56 * k}, ui.RadialGradient{
		Radius: 28 * k,
		Stops: []ui.GradientStop{
			{Color: airAccent.Alpha(0.18 + 0.18*frac), At: 0},
			{Color: airAccent.Alpha(0), At: 1},
		},
	}, 28*k)
	pulse := 0.5 + 0.5*float32(math.Sin(float64(secs)*float64(3.0+4.0*frac)))
	var halo ui.Path
	halo.Circle(cx, cy, (17+pulse*3)*k)
	p.StrokePath(&halo, 1.1*k, airAccent.Alpha((0.16+0.16*pulse)*frac))

	var outer ui.Path
	outer.Circle(cx, cy, r*15/13)
	p.FillPath(&outer, s.Hex("#132a2c").Mix(airDeep, 0.30*frac))
	p.StrokePath(&outer, 1.0+0.5*k, airAccent.Alpha(0.58+0.40*frac))

	drawVortex(p, ui.Rect{X: cx - 14*k, Y: cy - 14*k, W: 28 * k, H: 28 * k}, secs, frac, blades)

	var eye ui.Path
	eye.Circle(cx, cy, 2.4*k)
	p.FillPath(&eye, airLight.Alpha(0.78+0.2*frac))
}

// ---------------------------------------------------------------- Lightning

func (sl *SliderState) drawLightning(p *ui.Painter, left, right, cy, x, frac, secs, changedAgo float32) bool {
	rail := railRect(left, right, cy)
	p.Fill(rail, boltBed, 12)
	var railPath ui.Path
	roundRect(&railPath, rail.X+0.5, rail.Y+0.5, rail.W-1, rail.H-1, 12)
	p.StrokePath(&railPath, 1, boltDeep.Alpha(0.45+0.35*frac))
	railBevel(p, rail, boltLight, frac)

	// Active violet fill with crisp fill lines.
	activeW := float32(math.Round(float64(max(0, x-rail.X))))
	if frac > 0.002 && activeW > 1 {
		p.Clip(rail, 12, func() {
			p.FillGradient(ui.Rect{X: rail.X, Y: rail.Y, W: activeW, H: rail.H}, ui.LinearGradient{
				Angle: 0,
				Stops: []ui.GradientStop{
					{Color: boltDeep.Alpha(0.20 + 0.20*frac), At: 0},
					{Color: boltAccent.Alpha(0.30 + 0.26*frac), At: 1},
				},
			}, 0)
			for i := range 2 {
				yy := cy - 5 + float32(i)*10
				p.Line(rail.X+6, yy, rail.X+activeW-4, yy, 1, boltLight.Alpha(0.12+0.18*frac))
			}
			fillLines(p, rail, x, frac, boltLight)
			if frac > 0.01 {
				p.FillRadialGradient(ui.Rect{X: x - 30, Y: cy - 30, W: 60, H: 60}, ui.RadialGradient{
					Radius: 30,
					Stops: []ui.GradientStop{
						{Color: boltAccent.Alpha(0.30 * frac), At: 0},
						{Color: boltAccent.Alpha(0), At: 1},
					},
				}, 30)
			}
		})
	}

	// Step markers as small bolt diamonds; warm blend follows the displayed level.
	pos := frac * float32(max(1, sl.maxStep))
	offFade := smooth01(frac / 0.08)
	for i := range sl.maxStep + 1 {
		sx := float32(math.Round(float64(left + (right-left)*float32(i)/float32(max(1, sl.maxStep)))))
		var d ui.Path
		d.MoveTo(sx, cy-3.2).LineTo(sx+3, cy).LineTo(sx, cy+3.2).LineTo(sx-3, cy).Close()
		warm := smooth01(pos-float32(i)+1) * offFade
		c := boltDeep.Alpha(0.75).Mix(boltDeep.Mix(boltAccent, 0.35+0.65*frac), warm)
		p.FillPath(&d, c)
	}

	// Plasma halo and arcs jumping from the thumb.
	if frac > 0.002 {
		tick := int(math.Floor(float64(secs * 14)))
		p.FillRadialGradient(ui.Rect{X: x - 34, Y: cy - 34, W: 68, H: 68}, ui.RadialGradient{
			Radius: 34,
			Stops: []ui.GradientStop{
				{Color: boltAccent.Alpha((0.24 + 0.10*float32(math.Sin(float64(secs)*8.0))) * frac), At: 0},
				{Color: boltAccent.Alpha(0), At: 1},
			},
		}, 34)
		for i := range 6 {
			show := reveal(frac, hash(i, 17, 9)*0.65)
			if show <= 0.004 {
				continue
			}
			seed := i + 17
			dir := hash(i, tick, 121)
			length := (22 + 54*frac) * (0.6 + 0.6*hash(i, tick, 122))
			var ex, ey float32
			if dir < 0.45 {
				ex = x + (dir-0.225)*2.2*length
				ey = cy + (hash(i, tick, 123)-0.5)*12
			} else {
				ex = x + (hash(i, tick, 124)-0.5)*2*length
				ey = cy - length*(0.55+0.55*hash(i, tick, 125))
			}
			ex = max(rail.X+6, min(rail.X+rail.W-6, ex))
			ey = max(cy-24, min(cy+12, ey))
			sl.drawBolt(p, x, cy, ex, ey, 6, 5.0+2.5*frac, (0.70+0.30*frac)*show, seed, tick, boltBed)
		}
		// Crackling sparks (DrawInstances soft dots).
		sl.partRects = sl.partRects[:0]
		sl.partData = sl.partData[:0]
		for i := range 20 {
			show := reveal(frac, hash(i, 127, 9)*0.65)
			if show <= 0.004 {
				continue
			}
			seed := hash(i, 127, 1)
			phase := float32(math.Mod(float64(secs*(1.2+1.0*seed)+seed*5.0), 1))
			ang := hash(i, 127, 2) * 2 * math.Pi
			dist := (6 + 34*phase) * (0.5 + 0.6*frac)
			px := x + float32(math.Cos(float64(ang)))*dist
			py := cy + float32(math.Sin(float64(ang)))*dist*0.7 - 4*phase
			sl.addDot(px, py, 4+4*(1-phase)*seed, boltAccent.Mix(boltLight, 0.4+0.5*hash(i, 127, 3)), (1-phase)*(0.6+0.35*seed)*frac*show)
		}
		sl.drawDots(p)
	}

	drawPlasmaThumb(p, x, cy, frac, secs, thumbRBase)

	// Crackling drag arcs anchored at the thumb.
	if frac > 0.002 && sl.dragActive {
		tick := int(math.Floor(float64(secs * 16)))
		for i := range 5 {
			show := reveal(frac, hash(i, 41, 9)*0.5)
			if show <= 0.004 {
				continue
			}
			seed := i + 41
			ang := hash(i, tick, 131) * 2 * math.Pi
			dist := (20 + 30*frac) * (0.6 + 0.5*hash(i, tick, 132))
			ex := max(rail.X+6, min(rail.X+rail.W-6, x+float32(math.Cos(float64(ang)))*dist))
			ey := max(cy-24, min(cy+12, cy+float32(math.Sin(float64(ang)))*dist*0.6-4))
			sl.drawBolt(p, x, cy, ex, ey, 5, 4.5, show, seed, tick, boltBed)
		}
	}

	return frac > 0.002 || changedAgo < 0.8 || sl.dragActive
}

func drawPlasmaThumb(p *ui.Painter, cx, cy, frac, secs, r float32) {
	k := r / 13
	var shadow ui.Path
	shadow.Circle(cx, cy+15*k, 10*k)
	p.FillPath(&shadow, s.Hex("#000000").Alpha(0.30))

	if frac <= 0.002 {
		// Inert dark orb at Off.
		var orb ui.Path
		orb.Circle(cx, cy, r)
		p.FillPath(&orb, s.Hex("#1b1830"))
		p.StrokePath(&orb, 1.0+0.4*k, boltDeep.Alpha(0.7))
		var core ui.Path
		core.Circle(cx, cy, 3*k)
		p.FillPath(&core, boltDeep.Alpha(0.85))
		return
	}
	pulse := 0.8 + 0.2*float32(math.Sin(float64(secs)*9.0))
	p.FillRadialGradient(ui.Rect{X: cx - 15*k, Y: cy - 15*k, W: 30 * k, H: 30 * k}, ui.RadialGradient{
		Radius: 15 * k,
		Stops: []ui.GradientStop{
			{Color: boltAccent.Alpha((0.32 + 0.35*frac) * pulse), At: 0.1},
			{Color: boltAccent.Alpha(0), At: 1},
		},
	}, 15*k)
	var orb ui.Path
	orb.Circle(cx, cy, r)
	p.FillPath(&orb, s.Hex("#241d3f").Mix(boltDeep, 0.25+0.45*frac))
	p.StrokePath(&orb, 1.0+0.5*k, boltDeep.Mix(boltAccent, 0.25+0.75*frac))

	// Crackling mini-arcs inside the orb.
	tick := int(math.Floor(float64(secs * 14)))
	for i := range 2 {
		var bp ui.Path
		a0 := hash(i, tick, 137) * 2 * math.Pi
		x0 := cx + float32(math.Cos(float64(a0)))*4*k
		y0 := cy + float32(math.Sin(float64(a0)))*4*k
		x1 := cx + float32(math.Cos(float64(a0+2.4)))*(9+3*frac)*k
		y1 := cy + float32(math.Sin(float64(a0+2.4)))*(9+3*frac)*k
		bp.MoveTo(x0, y0)
		for k2 := 1; k2 <= 3; k2++ {
			t := float32(k2) / 3
			bp.LineTo(x0+(x1-x0)*t+(hash(i, k2, tick+1)-0.5)*4*k, y0+(y1-y0)*t+(hash(i, k2+3, tick+2)-0.5)*4*k)
		}
		p.StrokePath(&bp, 1.1*k, boltLight.Alpha(0.65+0.30*frac))
	}
	p.FillRadialGradient(ui.Rect{X: cx - 7*k, Y: cy - 7*k, W: 14 * k, H: 14 * k}, ui.RadialGradient{
		Radius: 7 * k,
		Stops: []ui.GradientStop{
			{Color: boltLight.Alpha((0.55 + 0.35*frac) * pulse), At: 0},
			{Color: boltAccent.Alpha(0.25 * frac), At: 0.6},
			{Color: boltAccent.Alpha(0), At: 1},
		},
	}, 7*k)
}

// ---------------------------------------------------------------- particles
