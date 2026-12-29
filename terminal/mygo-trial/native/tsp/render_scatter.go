// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"math"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

type scatterPointData struct {
	id     string
	x      float64
	y      float64
	size   float64
	label  string
	group  string
	tag    string
	title  string
	px     float32
	py     float32
	radius float32
}

// scatterChartView draws the Frontier scatter: Pareto frontier line, grouped
// dots, selected ring, point labels and a legend. It is the native equivalent
// of the web TSP renderer's scatter plot and the Tern Frontier card.
func (rc *renderContext) scatterChartView(props map[string]any) {
	rawPoints := asArray(props["points"])
	xLog := asBoolOr(props["xLog"], false)
	var points []scatterPointData
	for _, raw := range rawPoints {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		x, okX := asNumber(rec["x"])
		y, okY := asNumber(rec["y"])
		if !okX || !okY || math.IsNaN(x) || math.IsNaN(y) || math.IsInf(x, 0) || math.IsInf(y, 0) {
			continue
		}
		if xLog && x <= 0 {
			continue
		}
		p := scatterPointData{
			id:    asString(rec["id"]),
			x:     x,
			y:     y,
			label: asString(rec["label"]),
			group: asString(rec["group"]),
			tag:   asString(rec["tag"]),
			title: asString(rec["title"]),
		}
		if sz, ok := asNumber(rec["size"]); ok && sz > 0 {
			p.size = sz
		}
		if xLog {
			p.x = math.Log10(x)
		}
		points = append(points, p)
	}
	if len(points) == 0 {
		ui.Text("No data").Style(smallMutedStyle)
		return
	}
	xMin, xMax := points[0].x, points[0].x
	yMin, yMax := points[0].y, points[0].y
	maxSize := 0.0
	for _, p := range points {
		xMin, xMax = math.Min(xMin, p.x), math.Max(xMax, p.x)
		yMin, yMax = math.Min(yMin, p.y), math.Max(yMax, p.y)
		if p.size > maxSize {
			maxSize = p.size
		}
	}
	if xMax-xMin < 1e-9 {
		xMin -= 0.5
		xMax += 0.5
	}
	if yMax-yMin < 1e-9 {
		yMin -= 0.5
		yMax += 0.5
	}
	// 5% breathing room so edge dots and labels stay inside the plot.
	xPad := (xMax - xMin) * 0.06
	yPad := (yMax - yMin) * 0.08
	xMin, xMax = xMin-xPad, xMax+xPad
	yMin, yMax = yMin-yPad, yMax+yPad

	betterX, betterY := 1, 1
	switch asString(props["frontier"]) {
	case "up-left":
		betterX, betterY = -1, 1
	case "down-left":
		betterX, betterY = -1, -1
	case "down-right":
		betterX, betterY = 1, -1
	case "up-right":
		betterX, betterY = 1, 1
	}
	frontier := make(map[int]bool)
	if asString(props["frontier"]) != "" {
		for i, p := range points {
			dominated := false
			for j, rival := range points {
				if i == j {
					continue
				}
				bx := (rival.x - p.x) * float64(betterX)
				by := (rival.y - p.y) * float64(betterY)
				if bx >= 0 && by >= 0 && (bx > 0 || by > 0) {
					dominated = true
					break
				}
			}
			if !dominated {
				frontier[i] = true
			}
		}
	}
	selected := asString(props["selected"])
	groups := make([]string, 0)
	groupIndex := make(map[string]int)
	for _, p := range points {
		if p.group == "" {
			continue
		}
		if _, seen := groupIndex[p.group]; !seen {
			groupIndex[p.group] = len(groups)
			groups = append(groups, p.group)
		}
	}
	colors := []s.Color{
		theme.AccentMark, s.Palette.Success, s.Palette.Warning,
		s.Palette.Danger, s.Palette.Focus, s.Palette.Selection,
	}
	colorFor := func(group string) s.Color {
		idx, ok := groupIndex[group]
		if !ok || len(colors) == 0 {
			return theme.AccentMark
		}
		return colors[idx%len(colors)]
	}

	plotH := float32(190)
	switch asString(props["size"]) {
	case "sm":
		plotH = 140
	case "lg":
		plotH = 240
	}
	yLabel := asString(props["yLabel"])
	xLabel := asString(props["xLabel"])
	xUnit := asString(props["xUnit"])
	yUnit := asString(props["yUnit"])

	ui.Box().Style(s.Of(
		s.Width(s.Fill), s.Height(s.Px(plotH)), s.Position(s.Relative),
	)).Draw(func(p *ui.Painter, r ui.Rect) {
		if r.W <= 8 || r.H <= 8 {
			return
		}
		padL, padR, padT, padB := float32(34), float32(12), float32(26), float32(38)
		plot := ui.Rect{X: r.X + padL, Y: r.Y + padT, W: max32(1, r.W-padL-padR), H: max32(1, r.H-padT-padB)}
		grid := s.Palette.Border.Alpha(0.55)
		for i := 0; i <= 3; i++ {
			y := plot.Y + plot.H*float32(i)/3
			p.Line(plot.X, y, plot.X+plot.W, y, 1, grid)
			x := plot.X + plot.W*float32(i)/3
			p.Line(x, plot.Y, x, plot.Y+plot.H, 1, grid)
		}
		drawText := func(text string, x, y float32, st s.Attr) {
			if text == "" {
				return
			}
			l := p.ShapeText(text, st, 0)
			p.Text(l, x, y, s.Palette.TextMuted)
		}
		labelStyle := s.Of(s.FontSize(fontXS), s.TextColor(s.Palette.TextMuted))
		if yLabel != "" {
			drawText(yLabel, r.X+2, r.Y, labelStyle)
		}
		if xLabel != "" {
			l := p.ShapeText(xLabel, labelStyle, 0)
			drawText(xLabel, r.X+r.W-l.Width-2, r.Y+r.H-l.Height-2, labelStyle)
		}
		// Axis ticks: three values per axis, clamped inside the plot box.
		for i := 0; i <= 2; i++ {
			frac := float32(i) / 2
			yv := yMin + (yMax-yMin)*float64(frac)
			drawText(formatScatterAxis(yv, yUnit), r.X+2, plot.Y+plot.H*(1-frac)-6, labelStyle)
			xv := xMin + (xMax-xMin)*float64(frac)
			if xLog {
				xv = math.Pow(10, xv)
			}
			tick := p.ShapeText(formatScatterAxis(xv, xUnit), labelStyle, 0)
			tx := plot.X + plot.W*frac - tick.Width/2
			if tx < plot.X {
				tx = plot.X
			}
			if tx+tick.Width > plot.X+plot.W {
				tx = plot.X + plot.W - tick.Width
			}
			p.Text(tick, tx, plot.Y+plot.H+5, s.Palette.TextMuted)
		}
		xAt := func(v float64) float32 {
			return plot.X + float32((v-xMin)/(xMax-xMin))*plot.W
		}
		yAt := func(v float64) float32 {
			return plot.Y + plot.H - float32((v-yMin)/(yMax-yMin))*plot.H
		}
		for i := range points {
			points[i].px = xAt(points[i].x)
			points[i].py = yAt(points[i].y)
			rad := float32(3)
			if maxSize > 0 && points[i].size > 0 {
				rad = 3 + float32(points[i].size/maxSize)*3
			}
			if points[i].id == selected {
				rad = 5
			}
			points[i].radius = rad
		}
		// Frontier line: connect frontier points left to right.
		if len(frontier) > 1 {
			order := make([]int, 0, len(frontier))
			for i := range frontier {
				order = append(order, i)
			}
			for i := 1; i < len(order); i++ {
				for j := i; j > 0 && points[order[j]].x < points[order[j-1]].x; j-- {
					order[j], order[j-1] = order[j-1], order[j]
				}
			}
			for i := 1; i < len(order); i++ {
				a, b := points[order[i-1]], points[order[i]]
				p.Line(a.px, a.py, b.px, b.py, 1.5, s.Palette.Accent)
			}
		}
		// Dots: off-frontier points dim, selected ringed.
		for i, pt := range points {
			col := colorFor(pt.group)
			if asString(props["frontier"]) != "" && !frontier[i] && pt.id != selected {
				col = s.Palette.TextMuted.Alpha(0.35)
			}
			var path ui.Path
			path.Circle(pt.px, pt.py, pt.radius)
			p.FillPath(&path, col)
			if pt.id == selected {
				var ring ui.Path
				ring.Circle(pt.px, pt.py, pt.radius+3)
				p.StrokePath(&ring, 2, s.Palette.Accent)
			}
		}
		// Labels for tagged points (selected + frontier from the program).
		// Try above, below, right, then left; skip a label that would collide
		// with one already drawn so the plot stays readable.
		occupied := make([]ui.Rect, 0)
		overlaps := func(a ui.Rect) bool {
			for _, b := range occupied {
				if a.X < b.X+b.W+2 && a.X+a.W+2 > b.X && a.Y < b.Y+b.H+1 && a.Y+a.H+1 > b.Y {
					return true
				}
			}
			return false
		}
		for _, pt := range points {
			if pt.label == "" {
				continue
			}
			l := p.ShapeText(pt.label, s.Of(s.FontSize(fontXS), s.TextColor(s.Palette.Text)), 0)
			candidates := []ui.Rect{
				{X: pt.px - l.Width/2, Y: pt.py - l.Height - 5, W: l.Width, H: l.Height},
				{X: pt.px - l.Width/2, Y: pt.py + pt.radius + 4, W: l.Width, H: l.Height},
				{X: pt.px + pt.radius + 4, Y: pt.py - l.Height/2, W: l.Width, H: l.Height},
				{X: pt.px - pt.radius - 4 - l.Width, Y: pt.py - l.Height/2, W: l.Width, H: l.Height},
			}
			for _, rect := range candidates {
				if rect.X < plot.X || rect.X+rect.W > plot.X+plot.W || rect.Y < r.Y+2 || rect.Y+rect.H > plot.Y+plot.H {
					continue
				}
				if overlaps(rect) {
					continue
				}
				p.Text(l, rect.X, rect.Y, s.Palette.Text)
				occupied = append(occupied, rect)
				break
			}
		}
	})
	if len(groups) > 0 {
		ui.Row().Style(s.Of(
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true),
			s.Padding(2, 2),
		)).Children(func() {
			for i, group := range groups {
				col := colors[i%len(colors)]
				ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4)).Children(func() {
					ui.Box().Style(s.Width(6), s.Height(6), s.Radius(3), s.Background(col))
					ui.Text(group).Style(smallMutedStyle)
				})
			}
		})
	}
	if summary := textProp(props, "summary"); summary != nil && plainText(summary) != "" {
		rc.richText(summary, smallMutedStyle)
	}
}

func formatScatterAxis(v float64, unit string) string {
	text := ""
	if math.Abs(v) >= 100 {
		text = fmt.Sprintf("%.0f", v)
	} else if math.Abs(v) >= 10 {
		text = strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.1f", v), "0"), ".")
	} else {
		text = strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.2f", v), "0"), ".")
	}
	if unit == "" {
		return text
	}
	if strings.HasPrefix(unit, "$") {
		return unit[:1] + text + unit[1:]
	}
	return text + " " + unit
}

func max32(a, b float32) float32 {
	if a > b {
		return a
	}
	return b
}
