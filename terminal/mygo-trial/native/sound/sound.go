// SPDX-License-Identifier: Apache-2.0

// Package sound synthesizes Zeta Terminal's own notification and bell tones
// and plays them through MyGo's audio package. Every sample is generated in
// Go, so the host ships no audio files and uses no licensed or system sounds.
package sound

import (
	"log"
	"math"
	"strings"
	"sync"

	"github.com/egoist/mygo/audio"
)

// SampleRate is the mono sample rate of every synthesized cue.
const SampleRate = 44100

// Cue identifies one short synthesized tone.
type Cue string

const (
	// CueCompletion is a gentle rising two-note chime.
	CueCompletion Cue = "completion"
	// CueInput is a pair of soft pulses asking for input or attention.
	CueInput Cue = "input"
	// CueError is a low descending two-note tone.
	CueError Cue = "error"
	// CueBell is a short bell-like tone for a terminal BEL.
	CueBell Cue = "bell"
)

// Pack identifies a notification sound pack.
type Pack string

const (
	// PackZeta plays Zeta Terminal's own synthesized tones.
	PackZeta Pack = "zeta"
	// PackNone silences Zeta Terminal's tones.
	PackNone Pack = "none"
)

// ResolvePack maps the term:notificationsound setting to a known pack.
// Missing and unknown values use Zeta's own pack.
func ResolvePack(raw string) Pack {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case string(PackNone), "off", "silent":
		return PackNone
	default:
		return PackZeta
	}
}

// CueForNotification maps OSC 9/99 notification metadata to a cue. It returns
// ok=false when the sender asked for silence with Sound: "silent" (or
// "none"/"off").
func CueForNotification(typ, urgency, sound string) (Cue, bool) {
	soundName := normalizeCueName(sound)
	switch soundName {
	case "silent", "none", "off":
		return "", false
	}
	if cue, ok := cueByName(soundName); ok {
		return cue, true
	}
	if cue, ok := cueByName(normalizeCueName(typ)); ok {
		return cue, true
	}
	switch normalizeCueName(urgency) {
	case "critical", "high":
		return CueError, true
	}
	return CueCompletion, true
}

func normalizeCueName(raw string) string {
	name := strings.ToLower(strings.TrimSpace(raw))
	name = strings.ReplaceAll(name, "_", "-")
	name = strings.ReplaceAll(name, " ", "-")
	return name
}

func cueByName(name string) (Cue, bool) {
	switch name {
	case "completion", "complete", "completed", "done", "success", "finished":
		return CueCompletion, true
	case "input", "input-required", "inputrequired", "needs-input", "waiting", "attention", "permission", "question", "prompt", "warning", "warn", "ask", "console":
		return CueInput, true
	case "error", "failed", "failure", "critical", "urgent":
		return CueError, true
	case "bell":
		return CueBell, true
	default:
		return "", false
	}
}

type note struct {
	freq    float64
	dur     float64
	gain    float64
	partial float64
	bell    bool
}

// Synthesize returns mono float32 samples in [-1, 1] for cue at SampleRate.
// It returns nil for an unknown cue. The result is deterministic and
// independent of any audio device.
func Synthesize(cue Cue) []float32 {
	switch cue {
	case CueCompletion:
		return renderTone([]note{
			{freq: 523.25, dur: 0.13, gain: 0.20},
			{freq: 783.99, dur: 0.20, gain: 0.22},
		}, 0.004)
	case CueInput:
		return renderTone([]note{
			{freq: 659.25, dur: 0.10, gain: 0.18},
			{dur: 0.04},
			{freq: 659.25, dur: 0.13, gain: 0.18},
		}, 0.004)
	case CueError:
		return renderTone([]note{
			{freq: 392.00, dur: 0.15, gain: 0.19, partial: 0.22},
			{freq: 329.63, dur: 0.22, gain: 0.19, partial: 0.22},
		}, 0.005)
	case CueBell:
		return renderTone([]note{
			{freq: 880.00, dur: 0.26, gain: 0.22, bell: true},
		}, 0.003)
	default:
		return nil
	}
}

func renderTone(notes []note, attack float64) []float32 {
	total := 0
	for _, n := range notes {
		total += int(math.Round(n.dur * SampleRate))
	}
	out := make([]float32, total)
	pos := 0
	for _, n := range notes {
		frames := int(math.Round(n.dur * SampleRate))
		if n.freq <= 0 {
			pos += frames
			continue
		}
		for i := range frames {
			t := float64(i) / SampleRate
			phase := 2 * math.Pi * n.freq * t
			v := math.Sin(phase)
			if n.partial > 0 {
				v += n.partial * math.Sin(2*phase)
			}
			if n.bell {
				v = math.Sin(phase) + 0.35*math.Sin(1.5*phase) + 0.18*math.Sin(2.76*phase)
				v /= 1.53
			}
			out[pos+i] = float32(n.gain * envelope(t, n.dur, attack) * v)
		}
		pos += frames
	}
	return out
}

func envelope(t, dur, attack float64) float64 {
	if t < 0 || t >= dur {
		return 0
	}
	if attack <= 0 {
		attack = 0.003
	}
	if t < attack {
		return t / attack
	}
	decay := math.Exp(-3.5 * (t - attack) / math.Max(dur-attack, 1e-6))
	remaining := dur - t
	fadeLen := math.Min(0.02, dur*0.25)
	if remaining < fadeLen {
		decay *= remaining / fadeLen
	}
	return decay
}

// Player plays a synthesized cue. The shell uses an AudioPlayer in
// production; tests replace it with a recorder.
type Player interface {
	Play(cue Cue)
}

// AudioPlayer plays synthesized cues through MyGo's audio package. It caches
// one Sound per cue and logs an unavailable audio output once instead of
// failing or repeating log lines.
type AudioPlayer struct {
	mu     sync.Mutex
	sounds map[Cue]*audio.Sound
	logged bool

	// Seams for tests; nil uses the MyGo audio package and log.Printf.
	playSound func(*audio.Sound)
	audioErr  func() error
	logf      func(string, ...any)
}

// NewAudioPlayer returns a player backed by MyGo's audio output.
func NewAudioPlayer() *AudioPlayer {
	return &AudioPlayer{sounds: make(map[Cue]*audio.Sound)}
}

// Play starts cue over any earlier playback. Audio-output failures are
// reported through audio.Err, logged once, and never panic.
func (p *AudioPlayer) Play(cue Cue) {
	if p == nil {
		return
	}
	p.mu.Lock()
	snd := p.sounds[cue]
	if snd == nil {
		samples := Synthesize(cue)
		if len(samples) == 0 {
			p.mu.Unlock()
			return
		}
		if p.sounds == nil {
			p.sounds = make(map[Cue]*audio.Sound)
		}
		snd = audio.NewSound(SampleRate, 1, samples)
		p.sounds[cue] = snd
	}
	play := p.playSound
	errFn := p.audioErr
	logf := p.logf
	p.mu.Unlock()

	if play != nil {
		play(snd)
	} else {
		snd.Play()
	}
	if errFn == nil {
		errFn = audio.Err
	}
	if err := errFn(); err != nil {
		p.mu.Lock()
		first := !p.logged
		p.logged = true
		p.mu.Unlock()
		if first {
			if logf == nil {
				logf = log.Printf
			}
			logf("Zeta Terminal notification sound unavailable: %v", err)
		}
	}
}
