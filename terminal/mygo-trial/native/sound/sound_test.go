// SPDX-License-Identifier: Apache-2.0

package sound

import (
	"errors"
	"math"
	"testing"

	"github.com/egoist/mygo/audio"
)

func TestSynthesizedCuesAreBoundedAndNonSilent(t *testing.T) {
	cues := []Cue{CueCompletion, CueInput, CueError, CueBell}
	samplesByCue := make(map[Cue][]float32, len(cues))
	for _, cue := range cues {
		samples := Synthesize(cue)
		if len(samples) == 0 {
			t.Fatalf("%s produced no samples", cue)
		}
		if dur := float64(len(samples)) / SampleRate; dur < 0.05 || dur > 1.0 {
			t.Errorf("%s duration = %.3fs, want 0.05..1.0s", cue, dur)
		}
		peak := 0.0
		sumSquares := 0.0
		for i, sample := range samples {
			v := float64(sample)
			if math.IsNaN(v) || math.IsInf(v, 0) {
				t.Fatalf("%s sample %d is not finite: %v", cue, i, sample)
			}
			if math.Abs(v) > 1 {
				t.Fatalf("%s sample %d exceeds [-1, 1]: %v", cue, i, sample)
			}
			if a := math.Abs(v); a > peak {
				peak = a
			}
			sumSquares += v * v
		}
		if peak < 0.02 {
			t.Errorf("%s peak = %.4f, want a clearly audible tone", cue, peak)
		}
		if peak > 0.5 {
			t.Errorf("%s peak = %.4f, want a subtle tone", cue, peak)
		}
		rms := math.Sqrt(sumSquares / float64(len(samples)))
		if rms < 0.01 {
			t.Errorf("%s RMS = %.4f, want non-silent", cue, rms)
		}
		if math.Abs(float64(samples[0])) > 0.01 {
			t.Errorf("%s first sample = %v, want a click-free start", cue, samples[0])
		}
		if math.Abs(float64(samples[len(samples)-1])) > 0.01 {
			t.Errorf("%s last sample = %v, want a click-free end", cue, samples[len(samples)-1])
		}
		samplesByCue[cue] = samples
	}
	for i, a := range cues {
		for _, b := range cues[i+1:] {
			sa, sb := samplesByCue[a], samplesByCue[b]
			if len(sa) == len(sb) && equalSamples(sa, sb) {
				t.Errorf("%s and %s are not distinct tones", a, b)
			}
		}
	}
	if Synthesize(Cue("unknown")) != nil {
		t.Fatal("unknown cue should produce no samples")
	}
}

func equalSamples(a, b []float32) bool {
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestCueForNotificationMapping(t *testing.T) {
	cases := []struct {
		name                string
		typ, urgency, sound string
		wantCue             Cue
		wantSound           bool
	}{
		{"completion type", "completion", "", "", CueCompletion, true},
		{"done type", "done", "", "", CueCompletion, true},
		{"error type", "error", "", "", CueError, true},
		{"failed type", "failed", "", "", CueError, true},
		{"input type", "input", "", "", CueInput, true},
		{"input required type", "input-required", "", "", CueInput, true},
		{"input underscore type", "input_required", "", "", CueInput, true},
		{"input space type", "Input Required", "", "", CueInput, true},
		{"waiting type", "waiting", "", "", CueInput, true},
		{"zeta ask type", "ask", "", "", CueInput, true},
		{"zeta console type", "console", "", "", CueInput, true},
		{"critical urgency", "", "critical", "", CueError, true},
		{"high urgency", "", "HIGH", "", CueError, true},
		{"default completion", "", "", "", CueCompletion, true},
		{"explicit sound", "input", "", "error", CueError, true},
		{"bell sound", "completion", "", "bell", CueBell, true},
		{"silent suppresses", "error", "critical", "silent", "", false},
		{"silent case insensitive", "error", "", " Silent ", "", false},
		{"none sound suppresses", "completion", "", "none", "", false},
		{"unknown sound falls back to type", "error", "", "mystery", CueError, true},
	}
	for _, tc := range cases {
		cue, ok := CueForNotification(tc.typ, tc.urgency, tc.sound)
		if ok != tc.wantSound || cue != tc.wantCue {
			t.Errorf("%s: got (%q, %v), want (%q, %v)", tc.name, cue, ok, tc.wantCue, tc.wantSound)
		}
	}
}

func TestResolvePack(t *testing.T) {
	cases := map[string]Pack{
		"":       PackZeta,
		"zeta":   PackZeta,
		" ZETA ": PackZeta,
		"none":   PackNone,
		"NONE":   PackNone,
		"off":    PackNone,
		"silent": PackNone,
		"other":  PackZeta,
	}
	for raw, want := range cases {
		if got := ResolvePack(raw); got != want {
			t.Errorf("ResolvePack(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestAudioPlayerLogsUnavailableOutputOnce(t *testing.T) {
	logs := 0
	var lastFormat string
	player := &AudioPlayer{
		sounds:    make(map[Cue]*audio.Sound),
		playSound: func(*audio.Sound) {},
		audioErr:  func() error { return errors.New("audio: no audio output") },
		logf: func(format string, args ...any) {
			logs++
			lastFormat = format
		},
	}
	player.Play(CueCompletion)
	player.Play(CueError)
	if logs != 1 {
		t.Fatalf("logged %d times, want once", logs)
	}
	if lastFormat == "" {
		t.Fatal("log message missing")
	}
}

func TestAudioPlayerCachesSoundsAndUsesMyGoAudio(t *testing.T) {
	var played []*audio.Sound
	player := &AudioPlayer{
		playSound: func(s *audio.Sound) { played = append(played, s) },
		audioErr:  func() error { return nil },
	}
	player.Play(CueBell)
	player.Play(CueBell)
	if len(played) != 2 {
		t.Fatalf("played %d times, want 2", len(played))
	}
	if played[0] == nil || played[0] != played[1] {
		t.Fatal("same cue should reuse the cached audio.Sound")
	}
	if played[0].Duration() <= 0 {
		t.Fatal("cached sound has no duration")
	}
	// Unknown cues are ignored without touching playback.
	player.Play(Cue("unknown"))
	if len(played) != 2 {
		t.Fatalf("unknown cue reached playback: %d plays", len(played))
	}
}
