import { useEffect, useId, useRef } from 'react'

/** Exact vector logo from logo.html rendered cleanly at any size. */
export function BrandLogo({ size = 38, className = '' }) {
  const uid = useId().replace(/:/g, '')
  const navyId = `sarmNavy_${uid}`
  const cyanId = `sarmCyan_${uid}`
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 512 512"
      className={className}
      aria-label="Sar M Audit"
      style={{ display: 'block', flexShrink: 0, borderRadius: Math.round(size * 0.21) }}
    >
      <defs>
        <linearGradient id={navyId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#061D48" />
          <stop offset="100%" stopColor="#000D30" />
        </linearGradient>
        <linearGradient id={cyanId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#00E5FF" />
          <stop offset="100%" stopColor="#00BDEB" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="105" fill={`url(#${navyId})`} />
      <path
        fill="#FFFFFF"
        d="M280 106 H153 C98 106 62 139 62 190 C62 230 85 253 120 272 L194 312 C218 325 217 356 185 356 H65 V406 H188 C242 406 272 372 272 326 C272 290 252 266 218 247 L141 206 C110 189 124 156 154 156 H280 Z"
      />
      <path
        fill={`url(#${cyanId})`}
        d="M197 197 Q197 182 212 182 H248 Q255 182 261 189 L317 245 L407 146 Q413 140 421 140 H439 Q452 140 452 153 V382 Q452 394 440 394 H412 Q400 394 400 382 V225 L327 307 Q317 318 307 307 L226 226 L197 226 Z"
      />
    </svg>
  )
}

/** Five-second post-login canvas animation matching reveal.html. */
export function LogoRevealOverlay({ onComplete }) {
  const canvasRef = useRef(null)
  const progressRef = useRef(null)
  const doneRef = useRef(onComplete)
  doneRef.current = onComplete

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const c = canvas.getContext('2d')
    if (!c) return

    const clamp = (x) => Math.max(0, Math.min(1, x))
    const ease = (x) => 1 - Math.pow(1 - clamp(x), 3)
    const smooth = (x) => {
      const clamped = clamp(x)
      return clamped * clamped * (3 - 2 * clamped)
    }

    const S_PATH = 'M 280 78 H 194 C 142 78 139 130 177 153 L 239 193 C 276 217 265 260 225 260 H 151'
    const M_PATH = 'M 224 123 L 280 179 L 346 100 L 346 260'

    const makePath = (d) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      node.setAttribute('d', d)
      return { shape: new Path2D(d), node, length: node.getTotalLength() }
    }
    const s = makePath(S_PATH)
    const m = makePath(M_PATH)

    function strokePath(p, v, color, glow) {
      if (v <= 0) return
      c.save()
      c.lineWidth = 38
      c.lineJoin = 'round'
      c.lineCap = 'butt'
      c.strokeStyle = color
      c.setLineDash([p.length * v, p.length + 2])
      c.shadowColor = glow
      c.shadowBlur = 24 * Math.sin(v * Math.PI)
      c.stroke(p.shape)
      if (v < 0.995) {
        const pt = p.node.getPointAtLength(p.length * v)
        c.beginPath()
        c.arc(pt.x, pt.y, 4, 0, Math.PI * 2)
        c.shadowBlur = 28
        c.fillStyle = '#fff'
        c.fill()
      }
      c.restore()
    }

    function draw(t) {
      c.setTransform(2, 0, 0, 2, 0, 0)
      c.globalAlpha = 1
      const bg = c.createRadialGradient(480, 255, 5, 480, 290, 620)
      bg.addColorStop(0, '#10294a')
      bg.addColorStop(1, '#030817')
      c.fillStyle = bg
      c.fillRect(0, 0, 960, 600)

      const intro = ease(t / 0.72)
      const settle = smooth((t - 2.35) / 0.8)

      c.save()
      c.translate(480, 290 - 37 * settle)
      const k = (0.72 + 0.28 * intro) * (0.84 - 0.07 * settle)
      c.scale(k, k)
      c.translate(-250, -169)
      c.globalAlpha = intro
      c.beginPath()
      c.roundRect(76, -2, 348, 342, 72)
      const tile = c.createLinearGradient(76, 0, 424, 340)
      tile.addColorStop(0, '#092755')
      tile.addColorStop(0.55, '#03183f')
      tile.addColorStop(1, '#000d30')
      c.fillStyle = tile
      c.shadowBlur = 55
      c.shadowColor = '#00cfff24'
      c.shadowOffsetY = 15
      c.fill()
      c.shadowBlur = 0
      c.shadowOffsetY = 0
      c.strokeStyle = '#4488c655'
      c.lineWidth = 1.3
      c.stroke()

      c.save()
      c.clip()
      const cyan = c.createLinearGradient(220, 120, 350, 260)
      cyan.addColorStop(0, '#36edff')
      cyan.addColorStop(1, '#00bce9')
      strokePath(s, smooth((t - 0.38) / 1.24), '#ffffff', '#91eaff')
      strokePath(m, smooth((t - 1.35) / 1.12), cyan, '#00eaff')

      const sweep = clamp((t - 2.48) / 0.82)
      if (sweep > 0 && sweep < 1) {
        const x = -80 + sweep * 720
        const shine = c.createLinearGradient(x - 85, 0, x + 85, 45)
        shine.addColorStop(0, '#ffffff00')
        shine.addColorStop(0.5, '#c6f7ff30')
        shine.addColorStop(1, '#ffffff00')
        c.fillStyle = shine
        c.fillRect(76, -2, 348, 342)
      }
      c.restore()
      c.restore()

      const word = ease((t - 2.67) / 0.92)
      c.save()
      c.globalAlpha = word
      c.translate(480, 461 + 22 * (1 - word))
      c.font = '800 54px Arial, sans-serif'
      c.textAlign = 'center'
      c.fillStyle = '#f6faff'
      c.fillText('Sar M Audit', 0, 0)
      c.restore()

      const line = ease((t - 3.13) / 0.72)
      c.globalAlpha = line
      const grad = c.createLinearGradient(395, 0, 565, 0)
      grad.addColorStop(0, '#00d8f000')
      grad.addColorStop(0.5, '#00d8f0')
      grad.addColorStop(1, '#00d8f000')
      c.fillStyle = grad
      c.fillRect(480 - 85 * line, 486, 170 * line, 2)
      c.globalAlpha = 1

      if (progressRef.current) {
        progressRef.current.style.width = `${100 * clamp(t / 5)}%`
      }
    }

    let rafId = 0
    const start = performance.now()
    const tick = (now) => {
      const t = Math.min(5, Math.max(0, (now - start) / 1000))
      draw(t)
      if (t < 5) {
        rafId = requestAnimationFrame(tick)
      } else {
        doneRef.current?.()
      }
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [])

  return (
    <div className="reveal-overlay" role="dialog" aria-label="Sar M Audit logo reveal">
      <div className="reveal-stage">
        <canvas ref={canvasRef} width={1920} height={1200} className="reveal-canvas" aria-label="Animated Sar M Audit logo" />
        <div className="reveal-track">
          <div ref={progressRef} className="reveal-progress" />
        </div>
        <div className="reveal-footer">
          <span>WELCOME TO SAR M AUDIT</span>
          <button type="button" className="reveal-skip" onClick={() => doneRef.current?.()}>
            Skip
          </button>
        </div>
      </div>
    </div>
  )
}
