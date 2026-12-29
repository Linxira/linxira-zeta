// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/thinkfx"
)

// syncThinkingFx reads the selected thinking-effort element and intensity
// from the document's composer effort node (dock) or an open picker level
// slider (layer, which previews a pending level and takes precedence). It
// updates the shared border state and the signal that reserves the border
// gutter; an absent/off token leaves the standard layout untouched.
func (s *renderShared) syncThinkingFx(doc *Document) {
	if s == nil {
		return
	}
	element := thinkfx.Off
	frac := float32(0)
	hasPicker := false
	if doc != nil && doc.Nodes != nil {
		if dock := doc.Nodes[regionDock]; dock != nil {
			if el, f, ok := findEffortFx(dock); ok {
				element, frac = el, f
			}
		}
		if layer := doc.Nodes[regionLayer]; layer != nil {
			if el, f, ok := findPickerLevelFx(layer); ok {
				element, frac = el, f
				hasPicker = true
			}
		}
	}
	s.fxElement = element
	s.fxFrac = frac
	enabled := element.Valid()
	if s.fxEnabled != nil && s.fxEnabled.Peek() != enabled {
		s.fxEnabled.Set(enabled)
	}
	if s.fxBorder != nil {
		s.fxBorder.SetElement(element)
		s.fxBorder.SetLevel(frac)
		if !enabled || !hasPicker {
			s.fxBorder.SetDragging(false)
		}
	}
}

// borderForRoot returns the border scene for a rebuilt surface root, seeding
// it from the previous scene so a toggle or layout change never snaps. Call
// inside a view (ui.NewAnimated belongs to the window).
func (s *renderShared) borderForRoot(enabled bool) *thinkfx.Border {
	if s == nil || !enabled || !s.fxElement.Valid() {
		return nil
	}
	seed := thinkfx.BorderSeed{}
	if s.fxBorder != nil {
		seed = s.fxBorder.Seed()
	} else {
		seed.DisplayedFrac = s.fxFrac
		if idx := s.fxElement.Index(); idx >= 0 {
			seed.Mix[idx] = 1
		}
	}
	seed.Element = s.fxElement
	seed.TargetFrac = s.fxFrac
	border := thinkfx.NewBorder(seed)
	s.fxBorder = border
	return border
}

func findEffortFx(n *Node) (thinkfx.Element, float32, bool) {
	if n == nil || nodeHidden(n) {
		return thinkfx.Off, 0, false
	}
	if n.Kind == "effort" {
		if el := thinkfx.ParseElement(asString(n.Props["fx"])); el.Valid() {
			return el, thinkfx.EffortFraction(asString(n.Props["level"])), true
		}
	}
	for _, child := range n.Children {
		if el, frac, ok := findEffortFx(child); ok {
			return el, frac, true
		}
	}
	return thinkfx.Off, 0, false
}

func findPickerLevelFx(n *Node) (thinkfx.Element, float32, bool) {
	if n == nil || nodeHidden(n) {
		return thinkfx.Off, 0, false
	}
	if n.Kind == "picker" {
		if level := asRecord(n.Props["level"]); level != nil {
			disabled := asBoolOr(level["disabled"], false) || asString(level["disabled"]) != ""
			if el := thinkfx.ParseElement(asString(level["fx"])); !disabled && el.Valid() {
				steps := make([]string, 0, len(asArray(level["steps"])))
				for _, raw := range asArray(level["steps"]) {
					rec := asRecord(raw)
					if rec == nil {
						continue
					}
					id := firstString(asString(rec["id"]), asString(rec["label"]))
					if id != "" {
						steps = append(steps, id)
					}
				}
				value := asString(level["value"])
				return el, thinkfx.PickerLevelFraction(value, steps), true
			}
		}
	}
	for _, child := range n.Children {
		if el, frac, ok := findPickerLevelFx(child); ok {
			return el, frac, true
		}
	}
	return thinkfx.Off, 0, false
}
