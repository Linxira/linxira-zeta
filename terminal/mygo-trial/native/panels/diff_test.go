// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"fmt"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"
)

// TestDiffViewKeepsLongLinesReachableBothAxes guards the scroll contract:
// one scrollport owns both axes, long NoWrap lines keep their intrinsic
// width instead of being clipped, and content lines render unchanged.
func TestDiffViewKeepsLongLinesReachableBothAxes(t *testing.T) {
	const width, height = 320, 160
	longAdd := "+" + strings.Repeat("add ", 90)
	longDel := "-" + strings.Repeat("del ", 90)
	longCtx := " " + strings.Repeat("ctx ", 90)

	var patch strings.Builder
	patch.WriteString("diff --git a/long.go b/long.go\n")
	patch.WriteString("--- a/long.go\n")
	patch.WriteString("+++ b/long.go\n")
	patch.WriteString("@@ -1,44 +1,44 @@\n")
	patch.WriteString(longDel + "\n")
	patch.WriteString(longAdd + "\n")
	patch.WriteString(longCtx + "\n")
	for i := range 40 {
		fmt.Fprintf(&patch, " context line %02d\n", i)
	}

	const header = "diff --git a/long.go b/long.go"
	const last = " context line 39"
	view := NewDiffView(patch.String())
	tt := ui.NewTester(func() { view.View() }, width, height)
	defer tt.Close()

	for _, want := range []string{
		header, "--- a/long.go", "+++ b/long.go", "@@ -1,44 +1,44 @@",
		longDel, longAdd, longCtx, " context line 00", last,
	} {
		if !tt.HasText(want) {
			t.Fatalf("diff line %q missing; texts=%v", want, tt.Texts())
		}
	}

	beforeAdd, ok := tt.Find(longAdd)
	if !ok {
		t.Fatalf("long add line missing; texts=%v", tt.Texts())
	}
	if beforeAdd.W <= width {
		t.Fatalf("long add line width = %v, want wider than %v viewport", beforeAdd.W, width)
	}
	beforeHeader, ok := tt.Find(header)
	if !ok {
		t.Fatal("diff header missing")
	}
	beforeLast, ok := tt.Find(last)
	if !ok {
		t.Fatal("last context line missing")
	}

	center := ui.Point{X: width / 2, Y: height / 2}
	tt.Scroll(center, 0, 5000)
	afterHeader, ok := tt.Find(header)
	if !ok {
		t.Fatal("diff header missing after vertical scroll")
	}
	if afterHeader.Y >= beforeHeader.Y-10 {
		t.Fatalf("vertical scroll did not move content: header Y %v -> %v", beforeHeader.Y, afterHeader.Y)
	}
	afterLast, ok := tt.Find(last)
	if !ok {
		t.Fatal("last context line missing after vertical scroll")
	}
	if afterLast.Y >= beforeLast.Y-10 || afterLast.Y < 0 || afterLast.Y+afterLast.H > height {
		t.Fatalf("last line not reached by vertical scroll: before %+v after %+v in height %v", beforeLast, afterLast, height)
	}

	tt.Scroll(center, 5000, 0)
	afterAdd, ok := tt.Find(longAdd)
	if !ok {
		t.Fatal("long add line missing after horizontal scroll")
	}
	if afterAdd.X >= beforeAdd.X-10 {
		t.Fatalf("horizontal scroll did not move content: add X %v -> %v", beforeAdd.X, afterAdd.X)
	}
	if afterAdd.X+afterAdd.W > width {
		t.Fatalf("long line tail still clipped after horizontal scroll: %+v in width %v", afterAdd, width)
	}
}
