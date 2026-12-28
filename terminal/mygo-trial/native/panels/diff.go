// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// DiffLineKind classifies one line of a unified diff.
type DiffLineKind uint8

const (
	DiffMeta DiffLineKind = iota
	DiffHeader
	DiffHunk
	DiffContext
	DiffAdd
	DiffDel
)

// DiffLine is one rendered line of a unified diff.
type DiffLine struct {
	Kind DiffLineKind
	Text string
}

// ParseUnifiedDiff splits patch text into typed lines without losing content.
func ParseUnifiedDiff(patch string) []DiffLine {
	patch = strings.ReplaceAll(patch, "\r\n", "\n")
	raw := strings.Split(patch, "\n")
	if len(raw) > 0 && raw[len(raw)-1] == "" {
		raw = raw[:len(raw)-1]
	}
	lines := make([]DiffLine, 0, len(raw))
	for _, line := range raw {
		kind := DiffContext
		switch {
		case strings.HasPrefix(line, "diff --git "), strings.HasPrefix(line, "index "),
			strings.HasPrefix(line, "--- "), strings.HasPrefix(line, "+++ "),
			strings.HasPrefix(line, "new file mode "), strings.HasPrefix(line, "deleted file mode "),
			strings.HasPrefix(line, "rename from "), strings.HasPrefix(line, "rename to "):
			kind = DiffMeta
			if strings.HasPrefix(line, "--- ") || strings.HasPrefix(line, "+++ ") || strings.HasPrefix(line, "diff --git ") {
				kind = DiffHeader
			}
		case strings.HasPrefix(line, "@@ "):
			kind = DiffHunk
		case strings.HasPrefix(line, "+"):
			kind = DiffAdd
		case strings.HasPrefix(line, "-"):
			kind = DiffDel
		}
		lines = append(lines, DiffLine{Kind: kind, Text: line})
	}
	return lines
}

// DiffView renders parsed unified diff lines natively.
type DiffView struct {
	lines *ui.Signal[[]DiffLine]
}

// NewDiffView creates a reactive diff view.
func NewDiffView(patch string) *DiffView {
	return &DiffView{lines: ui.NewSignalFunc(ParseUnifiedDiff(patch), equalDiffLines)}
}

func equalDiffLines(a, b []DiffLine) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// Set updates the patch source.
func (v *DiffView) Set(patch string) { v.lines.Set(ParseUnifiedDiff(patch)) }

// View renders the diff inside an inset well whose single scrollport
// owns both axes. Rows keep their intrinsic width so long NoWrap lines
// stay reachable horizontally instead of being clipped.
func (v *DiffView) View() ui.Element {
	return ui.Column().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Padding(theme.SpaceSM), s.Align(s.Stretch), s.Background(s.Palette.Background),
	).Children(func() {
		ui.ScrollView().Style(
			s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Overflow(s.ScrollBoth),
			s.Background(theme.CodeBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.CodeBorder),
			s.Radius(theme.RadiusMD),
		).Children(func() {
			ui.Column().Style(
				s.MinWidth(s.Fill), s.Align(s.Stretch), s.Padding(theme.SpaceXS, 0),
			).Children(func() {
				ui.Dynamic(func() {
					for _, line := range v.lines.Get() {
						diffLineRow(line)
					}
				})
			})
		})
	})
}

func diffLineRow(line DiffLine) {
	text := line.Text
	if text == "" {
		text = " "
	}
	ui.Row().Style(diffRowStyle(line.Kind)).Children(func() {
		ui.Box().Style(diffGutterStyle(line.Kind))
		ui.Text(text).Selectable().Style(diffTextStyle(line.Kind))
	})
}

func diffRowStyle(kind DiffLineKind) s.Attr {
	base := s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Stretch), s.Gap(theme.SpaceXS),
	)
	switch kind {
	case DiffAdd:
		return s.Of(base, s.Padding(theme.Hairline, theme.SpaceMD), s.Background(theme.BgAdd))
	case DiffDel:
		return s.Of(base, s.Padding(theme.Hairline, theme.SpaceMD), s.Background(theme.BgDel))
	case DiffHunk:
		return s.Of(base, s.Padding(theme.Hairline, theme.SpaceMD), s.Background(s.Palette.Surface))
	case DiffHeader:
		return s.Of(base, s.Padding(theme.SpaceTiny, theme.SpaceMD), s.Background(s.Palette.Surface))
	default:
		return s.Of(base, s.Padding(theme.Hairline, theme.SpaceMD))
	}
}

func diffGutterStyle(kind DiffLineKind) s.Attr {
	rail := s.Transparent
	switch kind {
	case DiffAdd:
		rail = theme.TextAdd
	case DiffDel:
		rail = theme.TextDel
	case DiffHunk:
		rail = s.Palette.Accent
	case DiffHeader, DiffMeta:
		rail = s.Palette.TextMuted
	}
	return s.Of(
		s.Width(s.Px(theme.ActiveLine)), s.MinWidth(s.Px(theme.ActiveLine)),
		s.NoShrink(true), s.AlignSelf(s.Stretch), s.Background(rail),
	)
}

func diffTextStyle(kind DiffLineKind) s.Attr {
	base := s.Of(
		s.FontSize(theme.FontSM), s.NoWrap(true), s.NoShrink(true), s.AlignSelf(s.Start),
	)
	switch kind {
	case DiffAdd:
		return s.Of(base, s.TextColor(theme.TextAdd))
	case DiffDel:
		return s.Of(base, s.TextColor(theme.TextDel))
	case DiffHunk:
		return s.Of(base, s.TextColor(s.Palette.Accent), s.FontWeight(s.Semibold))
	case DiffHeader:
		return s.Of(base, s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
	case DiffMeta:
		return s.Of(base, theme.TextMuted)
	default:
		return s.Of(base, s.TextColor(s.Palette.Text))
	}
}
