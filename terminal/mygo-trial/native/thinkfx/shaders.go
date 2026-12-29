// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package thinkfx

import (
	"sync"

	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/shader"
)

// Shader sources in MyGo's Go-syntax Kage dialect (docs/ui/shaders.md).
// Compiled lazily on the first enabled draw so an Off theme pays no startup
// cost; values are set through Values lookups so per-frame draws allocate
// nothing.

// fireballSrc is the burning fireball: a rolling orb of fire with a hot
// core, layered flame tongues licking off its rim and a soft halo. Its
// size and heat follow Power; at Power 0 it returns transparent.
const fireballSrc = `package main

var Time float
var Power float

func hash(v uint) uint {
	s := v*747796405 + 2891336453
	w := ((s >> ((s >> 28) + 4)) ^ s) * 277803737
	return (w >> 22) ^ w
}

func corner(h uint) float {
	return float(hash(h)>>8)*(2.0/16777216.0) - 1.0
}

func vnoise(p vec2) float {
	fl := floor(p)
	f := p - fl
	w := f*f*(3.0 - 2.0*f)
	x0 := uint(int(fl.x))
	y0 := uint(int(fl.y))
	a := corner(x0 + y0*57)
	b := corner(x0 + 1 + y0*57)
	c := corner(x0 + (y0+1)*57)
	d := corner(x0 + 1 + (y0+1)*57)
	return mix(mix(a, b, w.x), mix(c, d, w.x), w.y)
}

func Fragment(dst vec4, pos vec2) vec4 {
	sz := rectSize()
	p := (pos - sz*0.5)/(sz.x*0.5)
	d := length(p)
	if d > 1.0 || Power <= 0.0 {
		return vec4(0)
	}
	t := Time
	ang := atan2(p.y, p.x)
	roll := vec2(cos(ang + t*0.9), sin(ang + t*0.9))*d
	n1 := vnoise(vec2(roll.x*2.4 + 3.1, roll.y*2.4 - t*1.5))
	n2 := vnoise(vec2(p.x*4.6 + 7.7, p.y*4.6 - t*3.1))
	turb := n1*0.62 + n2*0.38
	up := max(0.0, -p.y/max(d, 0.001))
	lobes := 0.5 + 0.5*sin(ang*7.0 - t*4.0)
	lobes = lobes*lobes
	crown := up*up*up
	// Outer translucent flame tongues (red-orange).
	outerR := min(0.97, 0.72 + 0.06*turb + (0.12 + 0.14*lobes + 0.08*turb)*crown)
	outer := 1.0 - smoothstep(outerR - 0.17, outerR + 0.05, d)
	// Middle orange flame body.
	midR := min(0.86, 0.58 + 0.05*turb + (0.10 + 0.10*lobes + 0.06*turb)*crown)
	mid := 1.0 - smoothstep(midR - 0.11, midR + 0.05, d)
	// Inner yellow flame core and white-hot center.
	core := 1.0 - smoothstep(0.24, 0.40, d + 0.04*turb)
	hot := 1.0 - smoothstep(0.0, 0.20, d)
	// Soft halo behind the orb.
	halo := (1.0 - smoothstep(0.58, 1.0, d))*0.24*Power
	outRGB := vec3(1.0, 0.34, 0.10)*halo
	outA := halo
	// Outer layer.
	a := outer*0.62*Power
	if a > 0.0 {
		outRGB = vec3(0.92, 0.17, 0.04)*a + outRGB*(1.0 - a)
		outA = a + outA*(1.0 - a)
	}
	// Middle layer.
	a = mid*0.88*Power
	if a > 0.0 {
		outRGB = vec3(1.0, 0.46, 0.08)*a + outRGB*(1.0 - a)
		outA = a + outA*(1.0 - a)
	}
	// Inner yellow core.
	a = core*0.96*Power
	if a > 0.0 {
		outRGB = vec3(1.0, 0.84, 0.36)*a + outRGB*(1.0 - a)
		outA = a + outA*(1.0 - a)
	}
	// White-hot center.
	a = hot*0.95*Power
	if a > 0.0 {
		outRGB = vec3(1.0, 0.98, 0.88)*a + outRGB*(1.0 - a)
		outA = a + outA*(1.0 - a)
	}
	if outA <= 0.0 {
		return vec4(0)
	}
	return vec4(outRGB, outA)
}
`

// waterSrc is the active water body: a surface wave whose height rises
// with Power, a deep-to-surface gradient, drifting light sheen and a
// bright meniscus. The rect is clipped to the rail by the caller.
const waterSrc = `package main

var Time float
var Power float

func Fragment(dst vec4, pos vec2) vec4 {
	sz := rectSize()
	x := pos.x
	y := pos.y / sz.y
	w1 := 0.030*sin(x*0.050 + Time*2.0)
	w2 := 0.016*sin(x*0.095 - Time*3.3 + 1.4)
	w3 := 0.008*sin(x*0.185 + Time*4.6 + 0.6)
	surf := mix(0.88, 0.10, Power) + (w1 + w2 + w3)*(0.45 + 0.55*Power)
	if y < surf - 0.10 {
		return vec4(0)
	}
	a := smoothstep(surf - 0.07, surf + 0.03, y)
	if a <= 0.0 {
		return vec4(0)
	}
	depth := clamp((y - surf)/max(1.0 - surf, 0.001), 0.0, 1.0)
	col := mix(vec3(0.44, 0.82, 0.97), vec3(0.06, 0.25, 0.39), smoothstep(0.0, 0.9, depth))
	s1 := sin(x*0.060 + y*7.0 + Time*1.5)
	s2 := sin(x*0.031 - y*4.0 - Time*0.9 + 2.0)
	sheen := max(s1*s2, 0.0)*(1.0 - depth*0.8)*(0.35 + 0.65*Power)
	col = mix(col, vec3(0.78, 0.96, 1.0), sheen*0.42)
	men := 1.0 - smoothstep(0.0, 0.12, abs(y - surf))
	col = mix(col, vec3(0.88, 0.98, 1.0), men*0.80)
	a = a * smoothstep(0.0, 0.06, Power)
	return vec4(col*a, a)
}
`

// vortexSrc is the air fan: a spinning spiral whose blade count (Blades)
// and speed/strength grow with Power.
const vortexSrc = `package main

var Time float
var Power float
var Blades float

func Fragment(dst vec4, pos vec2) vec4 {
	sz := rectSize()
	p := (pos - sz*0.5)/(sz.x*0.5)
	d := length(p)
	if d > 1.0 || Blades <= 0.0 {
		return vec4(0)
	}
	ang := atan2(p.y, p.x)
	spin := Time*(1.2 + 1.5*Blades + 1.6*Power + 5.0*Power*Power)
	phase := ang*Blades + d*4.2 - spin
	arm := 0.5 + 0.5*sin(phase)
	blade := arm*arm*arm
	trail := 0.5 + 0.5*sin(phase - 0.9)
	trail = trail*trail*trail*trail
	fade := smoothstep(0.0, 0.08, Power)
	ring := smoothstep(1.0, 0.86, d)
	inner := smoothstep(0.10, 0.30, d)
	a := (blade*0.88 + trail*0.34)*ring*inner*(0.55 + 0.45*Power)*fade
	eye := (1.0 - smoothstep(0.0, 0.20, d))*0.95*fade
	if eye > a {
		a = eye*0.95
	}
	if a <= 0.0 {
		return vec4(0)
	}
	col := mix(vec3(0.36, 0.74, 0.72), vec3(0.95, 1.0, 0.99), clamp(blade + trail*0.35, 0.0, 1.0))
	col = mix(col, vec3(1.0, 1.0, 1.0), clamp(eye, 0.0, 1.0))
	return vec4(col*a, a)
}
`

// leafSrc is a small fluttering leaf for DrawInstances: instanceData(0)
// is its rotation in radians and instanceData(1) its alpha.
const leafSrc = `package main

func Fragment(dst vec4, pos vec2) vec4 {
	sz := rectSize()
	c := pos/sz - 0.5
	ang := instanceData(0)
	ca := cos(ang)
	sa := sin(ang)
	p := vec2(c.x*ca - c.y*sa, c.x*sa + c.y*ca)*2.0
	if abs(p.y) > 1.0 {
		return vec4(0)
	}
	alpha := instanceData(1)
	tint := instanceData(2)
	w := 0.58*sqrt(max(0.0, 1.0 - p.y*p.y))*(0.72 + 0.28*(1.0 - p.y)*0.5)
	d := abs(p.x) / max(w, 0.001)
	if d > 1.0 {
		return vec4(0)
	}
	body := 1.0 - smoothstep(0.72, 1.0, d)
	// Midrib and diagonal side veins.
	rib := (1.0 - smoothstep(0.0, 0.10, abs(p.x)))*(1.0 - smoothstep(0.55, 0.95, abs(p.y)))
	side := (1.0 - smoothstep(0.0, 0.07, abs(abs(p.x)*1.5 - abs(p.y)*0.75 - 0.08)))*(1.0 - smoothstep(0.35, 0.88, abs(p.y)))
	vein := max(rib, side*0.7)
	deep := mix(vec3(0.14, 0.40, 0.12), vec3(0.28, 0.58, 0.16), tint)
	light := mix(vec3(0.44, 0.80, 0.28), vec3(0.70, 0.92, 0.40), tint)
	col := mix(light, deep, smoothstep(0.15, 0.95, d))
	col = mix(col, vec3(0.82, 0.96, 0.56), vein*0.65)
	a := body*alpha
	if a <= 0.0 {
		return vec4(0)
	}
	return vec4(col*a, a)
}
`

// dotSrc is a soft glowing particle for DrawInstances: instanceData(0..3)
// are r, g, b and alpha.
const dotSrc = `package main

func Fragment(dst vec4, pos vec2) vec4 {
	sz := rectSize()
	c := vec4(instanceData(0), instanceData(1), instanceData(2), instanceData(3))
	d := length(pos - sz*0.5)/(sz.x*0.5)
	a := 1.0 - smoothstep(0.0, 1.0, d)
	a = a*c.a
	return vec4(c.rgb*a, a)
}
`

// bubbleSrc is a water bubble ring for DrawInstances: instanceData(0) is
// its alpha.
const bubbleSrc = `package main

func Fragment(dst vec4, pos vec2) vec4 {
	sz := rectSize()
	p := (pos - sz*0.5)/(sz.x*0.5)
	d := length(p)
	if d > 1.0 {
		return vec4(0)
	}
	alpha := instanceData(0)
	ring := smoothstep(1.0, 0.72, d)*smoothstep(0.42, 0.68, d)
	hi := 1.0 - smoothstep(0.0, 0.30, length(p - vec2(-0.34, -0.34)))
	a := (ring*0.85 + hi*0.75)*alpha
	if a <= 0.0 {
		return vec4(0)
	}
	return vec4(vec3(0.78, 0.96, 1.0)*a, a)
}
`

var (
	shaderOnce sync.Once

	fireballShader *shader.Shader
	waterShader    *shader.Shader
	vortexShader   *shader.Shader
	dotShader      *shader.Shader
	bubbleShader   *shader.Shader
	leafShader     *shader.Shader

	fireballTimeU  shader.Uniform
	fireballPowerU shader.Uniform
	fireballValues *shader.Values

	waterTimeU  shader.Uniform
	waterPowerU shader.Uniform
	waterValues *shader.Values

	vortexTimeU   shader.Uniform
	vortexPowerU  shader.Uniform
	vortexBladesU shader.Uniform
	vortexValues  *shader.Values
)

// ensureShaders compiles the element shaders on the first enabled draw.
func ensureShaders() {
	shaderOnce.Do(func() {
		fireballShader = shader.MustCompile(fireballSrc)
		waterShader = shader.MustCompile(waterSrc)
		vortexShader = shader.MustCompile(vortexSrc)
		dotShader = shader.MustCompile(dotSrc)
		bubbleShader = shader.MustCompile(bubbleSrc)
		leafShader = shader.MustCompile(leafSrc)

		fireballTimeU = fireballShader.Uniform("Time")
		fireballPowerU = fireballShader.Uniform("Power")
		fireballValues = fireballShader.NewValues()

		waterTimeU = waterShader.Uniform("Time")
		waterPowerU = waterShader.Uniform("Power")
		waterValues = waterShader.NewValues()

		vortexTimeU = vortexShader.Uniform("Time")
		vortexPowerU = vortexShader.Uniform("Power")
		vortexBladesU = vortexShader.Uniform("Blades")
		vortexValues = vortexShader.NewValues()
	})
}

func drawFireball(p *ui.Painter, r ui.Rect, secs, power float32) {
	fireballValues.Float(fireballTimeU, secs).Float(fireballPowerU, power)
	fireballShader.Draw(p, r, shader.Options{Values: fireballValues})
}

func drawWater(p *ui.Painter, r ui.Rect, secs, power float32) {
	waterValues.Float(waterTimeU, secs).Float(waterPowerU, power)
	waterShader.Draw(p, r, shader.Options{Values: waterValues})
}

func drawVortex(p *ui.Painter, r ui.Rect, secs, power, blades float32) {
	vortexValues.Float(vortexTimeU, secs).Float(vortexPowerU, power).Float(vortexBladesU, blades)
	vortexShader.Draw(p, r, shader.Options{Values: vortexValues})
}
