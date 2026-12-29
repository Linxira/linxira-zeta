// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package thinkfx

import (
	"math"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// drawGrassTufts draws tapered grass blades growing upward from the bottom
// of a border strip and swaying with the wind. grow scales blade height;
// swayAmp scales how far the tips lean.
func drawGrassTufts(p *ui.Painter, sc ui.Rect, a, secs, swayAmp, freq, grow float32, count, salt int) {
	if a <= 0.004 || sc.W <= 2 || sc.H <= 2 {
		return
	}
	base := sc.Y + sc.H
	u := stripScale(sc)
	bw := max(1.0, 0.80+0.45*float32(math.Sqrt(float64(u))))
	if grow <= 0.05 {
		grow = 0.05
	}
	grassA := s.Hex("#86c95e")
	grassB := s.Hex("#559a44")
	margin := min(8*u, sc.W*0.05)
	for i := range count {
		tx := sc.X + margin + max(1, sc.W-2*margin)*hash(i, salt, 1)
		sway := float32(math.Sin(float64(secs*freq+float32(i)*0.7+hash(i, salt, 4)*6.283))) * swayAmp
		for k := range 3 {
			h := (3.5 + 5.5*hash(i*3+k, salt, 2)) * u * grow
			col := grassA
			if k%2 == 1 {
				col = grassB
			}
			alpha := (0.55 + 0.35*hash(i, salt, 3)) * a
			x0 := tx + float32(k-1)*bw*1.15
			lean := sway * (0.35 + 0.22*float32(k)) * h * 0.42
			// Three tapered segments: a shaded base, a bending middle and a
			// thin tip, so blades read as grass rather than uniform bars.
			p.Fill(ui.Rect{X: x0, Y: base - h*0.42, W: bw, H: h * 0.42},
				col.Mix(grassB, 0.40).Alpha(alpha), bw*0.5)
			p.Fill(ui.Rect{X: x0 + lean*0.28, Y: base - h*0.76, W: bw * 0.72, H: h * 0.40},
				col.Mix(grassB, 0.18).Alpha(alpha), bw*0.36)
			p.Fill(ui.Rect{X: x0 + lean*0.68, Y: base - h, W: bw * 0.42, H: h * 0.32},
				col.Alpha(alpha), bw*0.21)
		}
	}
}

// drawLilyPad paints a shadowed lily pad ellipse with a cut notch and
// radial veins so it reads as a pad floating on the border pond.
func drawLilyPad(p *ui.Painter, cx, cy, r, a, secs float32, salt int) {
	if r < 0.6 {
		return
	}
	// Shadow ellipse on the water, offset below for a little height.
	p.Fill(ui.Rect{X: cx - r*1.02, Y: cy + r*0.12, W: r * 2.04, H: r * 0.50},
		waterBed.Alpha(0.30*a), r*0.25)
	col := s.Hex("#3f8a58").Mix(s.Hex("#78c77c"), 0.30+0.35*hash(salt, 75, 4))
	// Darker rim under a lighter top face gives the pad thickness.
	p.Fill(ui.Rect{X: cx - r, Y: cy - r*0.30, W: 2 * r, H: r * 0.62},
		col.Mix(waterBed, 0.42).Alpha(0.95*a), r*0.31)
	p.FillGradient(ui.Rect{X: cx - r*0.92, Y: cy - r*0.35, W: r * 1.84, H: r * 0.54}, ui.LinearGradient{
		From:  col.Mix(s.Hex("#b6e88e"), 0.30).Alpha(0.96 * a),
		To:    col.Mix(waterBed, 0.20).Alpha(0.95 * a),
		Angle: 180,
	}, r*0.27)

	// Cut notch: a wedge from the center to the pad edge.
	notch := -0.55 + 1.10*hash(salt, 75, 5)
	nc := s.Hex("#14313b").Mix(waterDeep, 0.45).Alpha(0.88 * a)
	edgeY := r * 0.27
	var wedge ui.Path
	wedge.MoveTo(cx, cy-r*0.04)
	wedge.LineTo(cx+float32(math.Cos(float64(notch-0.12)))*r*1.02, cy-r*0.04+float32(math.Sin(float64(notch-0.12)))*edgeY)
	wedge.LineTo(cx+float32(math.Cos(float64(notch+0.12)))*r*1.02, cy-r*0.04+float32(math.Sin(float64(notch+0.12)))*edgeY)
	wedge.Close()
	p.FillPath(&wedge, nc)

	// Fine radial veins opposite the notch.
	veinCol := col.Mix(waterBed, 0.55).Alpha(0.38 * a)
	vw := max(0.5, r*0.035)
	for i := range 3 {
		ang := notch + 1.15 + float32(i)*0.95
		p.Line(cx, cy-r*0.04,
			cx+float32(math.Cos(float64(ang)))*r*0.72,
			cy-r*0.04+float32(math.Sin(float64(ang)))*edgeY*0.72, vw, veinCol)
	}

	shimmer := 0.28 + 0.12*float32(math.Sin(float64(secs*1.7+float32(salt))))
	p.Fill(ui.Rect{X: cx - r*0.70, Y: cy - r*0.28, W: r * 1.25, H: r * 0.13},
		waterLight.Alpha(shimmer*a), r*0.065)
}

// drawLotus paints a layered lotus flower whose pointed petals fan open as
// bloom rises from 0 (closed bud) to 1 (fully open).
func drawLotus(p *ui.Painter, cx, cy, u, bloom, a, secs float32, salt int) {
	if u < 0.2 {
		return
	}
	// Reflection/shadow on the water.
	p.Fill(ui.Rect{X: cx - (4.5*bloom+1)*u, Y: cy + 1.2*u, W: (9*bloom + 2) * u, H: 1.8 * u},
		waterBed.Alpha(0.35*a), 0.9*u)
	spread := 10 + 54*bloom // degrees from vertical to the outermost petal
	petalLen := (3.0 + 4.4*bloom) * u
	petalW := (1.9 + 1.3*bloom) * u
	breathe := 1 + 0.04*float32(math.Sin(float64(secs*2.2+float32(salt))))

	// Back layer: five deeper pink petals.
	outerCol := s.Hex("#e06f9f").Mix(s.Hex("#ffb7d4"), 0.25+0.35*bloom)
	for k := range 5 {
		ang := (float32(k) - 2) * spread * 0.62
		h := petalLen * (0.90 + 0.10*float32(k%2)) * breathe
		drawLotusPetal(p, cx, cy, petalW, h, ang, outerCol, (0.78+0.18*bloom)*a)
	}
	// Front layer: three lighter petals, slightly shorter and narrower.
	frontCol := s.Hex("#ffb3cf").Mix(s.Hex("#fff0f6"), 0.35+0.45*bloom)
	for k := range 3 {
		ang := (float32(k) - 1) * spread * 0.58
		h := petalLen * (0.74 + 0.06*float32(k%2)) * breathe
		drawLotusPetal(p, cx, cy, petalW*0.82, h, ang, frontCol, (0.86+0.12*bloom)*a)
	}
	// Golden heart.
	p.FillRadialGradient(ui.Rect{X: cx - 2.4*u, Y: cy - 2.6*u, W: 4.8 * u, H: 4.8 * u}, ui.RadialGradient{
		Radius: 2.4 * u,
		Stops: []ui.GradientStop{
			{Color: s.Hex("#ffe28a").Alpha(0.95 * a), At: 0},
			{Color: s.Hex("#ffb347").Alpha(0.50 * a), At: 0.6},
			{Color: s.Hex("#ffb347").Alpha(0), At: 1},
		},
	}, 2.4*u)
}

// drawLotusPetal paints one pointed petal from (cx, cy) upward, rotated by
// ang degrees around its base.
func drawLotusPetal(p *ui.Painter, cx, cy, w, h, ang float32, col s.Color, alpha float32) {
	if alpha <= 0.004 || h <= 0.5 {
		return
	}
	p.Transform(ui.Rotation(ang).Around(cx, cy), func() {
		var petal ui.Path
		petal.MoveTo(cx, cy)
		petal.CubeTo(cx-w*0.95, cy-h*0.30, cx-w*0.60, cy-h*0.78, cx, cy-h)
		petal.CubeTo(cx+w*0.60, cy-h*0.78, cx+w*0.95, cy-h*0.30, cx, cy)
		petal.Close()
		p.FillPath(&petal, col.Alpha(alpha))
		// Soft center crease.
		var vein ui.Path
		vein.MoveTo(cx, cy-h*0.12)
		vein.QuadTo(cx, cy-h*0.52, cx, cy-h*0.84)
		p.StrokePath(&vein, max(0.5, w*0.10), s.Hex("#ffffff").Alpha(alpha*0.28))
	})
}

// drawFlame paints one curved flame tongue rising from base.
func drawFlame(p *ui.Painter, x, base, h, sway, halfW float32, col s.Color, alpha float32) {
	if alpha <= 0.004 || h <= 0.5 {
		return
	}
	var f ui.Path
	f.MoveTo(x-halfW, base)
	f.CubeTo(x-halfW*1.10, base-h*0.32, x-halfW*0.55+sway*0.25, base-h*0.62, x+sway, base-h)
	f.CubeTo(x+halfW*0.55+sway*0.45, base-h*0.60, x+halfW*1.05, base-h*0.28, x+halfW, base)
	f.Close()
	p.FillPath(&f, col.Alpha(alpha))
}
