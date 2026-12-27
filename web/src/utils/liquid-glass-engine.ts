export interface LiquidGlassSettingsInput {
  refraction: number
  blur: number
  sat: number
}

export interface RoundRectNormal {
  d: number
  ox: number
  oy: number
}

export interface SnellLut {
  lut: Float32Array
  maxAbs: number
}

export interface SquircleMaps {
  dispUrl: string
  specUrl: string
  maxAbs: number
}

interface HostEntry {
  el: HTMLElement
  fid: string
  topOnly: boolean
  lastW: number
  lastH: number
  lastR: number
  resizeTimer: number
  observer: ResizeObserver | null
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const MAP_CACHE_LIMIT = 32
const mapCache = new Map<string, SquircleMaps>()
const hostEntries = new Set<HostEntry>()
const hostMap = new WeakMap<HTMLElement, HostEntry>()

let defsEl: SVGDefsElement | null = null
let fidCounter = 0
let currentSettings: LiquidGlassSettingsInput = { refraction: 22, blur: 4, sat: 150 }
let pointerListenerBound = false
let pointerRafId = 0
let lastPointerX = 0
let lastPointerY = 0
let syncTimer = 0

/** Convex Squircle surface height profile (C3-smooth optical bevel). x ∈ [0, 1] */
export function convexSquircleHeight(x: number): number {
  const t = Math.max(0, Math.min(1, x))
  return Math.pow(Math.max(0, 1 - (1 - t) ** 4), 0.25)
}

/** Exact analytical rounded-rectangle SDF and unit outward normal (zero corner kink). */
export function exactRoundRectNormal(px: number, py: number, hw: number, hh: number, r: number): RoundRectNormal {
  const rr = Math.max(0, Math.min(r, hw, hh))
  const innerW = Math.max(0, hw - rr)
  const innerH = Math.max(0, hh - rr)
  const ax = Math.abs(px)
  const ay = Math.abs(py)
  const qx = ax - innerW
  const qy = ay - innerH
  const sx = px >= 0 ? 1 : -1
  const sy = py >= 0 ? 1 : -1

  if (qx > 0 && qy > 0) {
    const distFromCenter = Math.hypot(qx, qy) || 1e-6
    return {
      d: distFromCenter - rr,
      ox: (qx / distFromCenter) * sx,
      oy: (qy / distFromCenter) * sy,
    }
  }
  const d = Math.max(qx, qy) - rr
  if (qx >= qy)
    return { d, ox: sx, oy: 0 }
  return { d, ox: 0, oy: sy }
}

/** Precompute 1D Snell-Descartes ray-traced radial deflection LUT for the squircle bevel. */
export function computeSnellSquircleLut(bezelPx: number, thicknessPx: number, ior = 1.5, samples = 160): SnellLut {
  const safeSamples = Math.max(8, samples)
  const lut = new Float32Array(safeSamples)
  const safeBezel = Math.max(1, bezelPx)
  const eta = 1 / Math.max(1.01, ior)
  const eps = 1 / 1024
  const baseHeight = thicknessPx * 0.45
  let maxAbs = 0

  for (let i = 0; i < safeSamples; i++) {
    const x = i / (safeSamples - 1)
    if (i === 0 || i === safeSamples - 1) {
      lut[i] = 0
      continue
    }
    const h0 = convexSquircleHeight(Math.max(0, x - eps))
    const h1 = convexSquircleHeight(Math.min(1, x + eps))
    const slope = ((h1 - h0) / (2 * eps)) * (thicknessPx / safeBezel)
    const theta1 = Math.atan(Math.abs(slope))
    const sinTheta2 = Math.max(-1, Math.min(1, Math.sin(theta1) * eta))
    const theta2 = Math.asin(sinTheta2)
    const hAtX = convexSquircleHeight(x) * thicknessPx + baseHeight
    const sign = slope >= 0 ? 1 : -1
    const disp = sign * hAtX * Math.tan(theta1 - theta2)
    const taper = x < 0.04 ? x / 0.04 : (x > 0.96 ? (1 - x) / 0.04 : 1)
    const val = disp * taper
    lut[i] = val
    if (Math.abs(val) > maxAbs)
      maxAbs = Math.abs(val)
  }

  return { lut, maxAbs: Math.max(0.001, maxAbs) }
}

/** Generate proportional displacement + specular maps with LRU caching (max 32 entries). */
export function buildSquircleMaps(
  w: number,
  h: number,
  r: number,
  bezelPx: number,
  thicknessPx: number,
  topOnly = false,
): SquircleMaps | null {
  if (typeof document === 'undefined')
    return null

  const rw = Math.max(2, Math.round(w))
  const rh = Math.max(2, Math.round(h))
  const rr = Math.max(0, Math.min(r, rw / 2, rh / 2))
  const maxAllowedBezel = topOnly ? Math.min(28, rh * 0.45) : Math.min(rw, rh) * 0.48
  const bezel = Math.max(4, Math.min(bezelPx, maxAllowedBezel))
  const key = `${Math.round(rw / 2) * 2}x${Math.round(rh / 2) * 2}_r${Math.round(rr)}_b${Math.round(bezel)}_t${Math.round(thicknessPx)}_${topOnly ? 1 : 0}`

  const cached = mapCache.get(key)
  if (cached) {
    mapCache.delete(key)
    mapCache.set(key, cached)
    return cached
  }

  const texScale = Math.min(1, 960 / Math.max(rw, rh))
  const cw = Math.max(16, Math.round(rw * texScale))
  const ch = Math.max(16, Math.round(rh * texScale))
  const cr = rr * texScale
  const cBezel = Math.max(3, bezel * texScale)

  const { lut, maxAbs } = computeSnellSquircleLut(bezel, thicknessPx, 1.5, 160)
  const lastIdx = lut.length - 1

  const cDisp = document.createElement('canvas')
  cDisp.width = cw
  cDisp.height = ch
  const ctxD = cDisp.getContext('2d')
  const cSpec = document.createElement('canvas')
  cSpec.width = cw
  cSpec.height = ch
  const ctxS = cSpec.getContext('2d')
  if (!ctxD || !ctxS)
    return null

  const imgD = ctxD.createImageData(cw, ch)
  const imgS = ctxS.createImageData(cw, ch)
  const dataD = imgD.data
  const dataS = imgS.data

  const hw = cw / 2
  const hh = ch / 2
  const lx = -0.65
  const ly = -0.76

  for (let y = 0; y < ch; y++) {
    const py = y + 0.5 - hh
    for (let x = 0; x < cw; x++) {
      const px = x + 0.5 - hw
      const idx = (y * cw + x) * 4

      if (topOnly) {
        const insideDist = y + 0.5
        if (insideDist >= 0 && insideDist < cBezel) {
          const t = insideDist / cBezel
          const fIdx = t * lastIdx
          const i0 = Math.floor(fIdx)
          const i1 = Math.min(lastIdx, i0 + 1)
          const frac = fIdx - i0
          const dispVal = lut[i0]! * (1 - frac) + lut[i1]! * frac
          const normDisp = dispVal / maxAbs
          dataD[idx] = 128
          dataD[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + normDisp * 127)))
          dataD[idx + 2] = 128
          dataD[idx + 3] = 255

          const rimBand = Math.exp(-(((insideDist - 1.0) / Math.max(2.0, cBezel * 0.22)) ** 2))
          dataS[idx] = 255
          dataS[idx + 1] = 255
          dataS[idx + 2] = 255
          dataS[idx + 3] = Math.round(Math.min(1, rimBand * 0.65) * 255)
        }
        else {
          dataD[idx] = 128
          dataD[idx + 1] = 128
          dataD[idx + 2] = 128
          dataD[idx + 3] = 255
          dataS[idx + 3] = 0
        }
        continue
      }

      const info = exactRoundRectNormal(px, py, hw, hh, cr)
      const insideDist = -info.d
      if (insideDist >= 0 && insideDist < cBezel) {
        const t = insideDist / cBezel
        const fIdx = t * lastIdx
        const i0 = Math.floor(fIdx)
        const i1 = Math.min(lastIdx, i0 + 1)
        const frac = fIdx - i0
        const dispVal = lut[i0]! * (1 - frac) + lut[i1]! * frac
        const normDisp = dispVal / maxAbs
        // Inward sampling for convex surface: sample along -outwardNormal
        const dx = -info.ox * normDisp
        const dy = -info.oy * normDisp
        dataD[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)))
        dataD[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)))
        dataD[idx + 2] = 128
        dataD[idx + 3] = 255

        const rimBand = Math.exp(-(((insideDist - 1.1) / Math.max(2.2, cBezel * 0.22)) ** 2))
        const dot = info.ox * lx + info.oy * ly
        const specTop = Math.max(0, dot) ** 3.0 * 0.72
        const specBot = Math.max(0, -dot) ** 3.8 * 0.36
        const alpha = Math.min(1, rimBand * (specTop + specBot + 0.04))
        dataS[idx] = 255
        dataS[idx + 1] = 255
        dataS[idx + 2] = 255
        dataS[idx + 3] = Math.round(alpha * 255)
      }
      else {
        dataD[idx] = 128
        dataD[idx + 1] = 128
        dataD[idx + 2] = 128
        dataD[idx + 3] = 255
        dataS[idx + 3] = 0
      }
    }
  }

  ctxD.putImageData(imgD, 0, 0)
  ctxS.putImageData(imgS, 0, 0)
  const result: SquircleMaps = {
    dispUrl: cDisp.toDataURL('image/png'),
    specUrl: cSpec.toDataURL('image/png'),
    maxAbs,
  }

  if (mapCache.size >= MAP_CACHE_LIMIT) {
    const oldestKey = mapCache.keys().next().value
    if (oldestKey)
      mapCache.delete(oldestKey)
  }
  mapCache.set(key, result)
  return result
}

function svgEl(tag: string, attrs: Record<string, string | number> = {}): SVGElement {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs))
    node.setAttribute(k, String(v))
  return node
}

function effectiveBezelAndThickness(w: number, h: number, refraction: number, topOnly: boolean) {
  const normRef = Math.max(0, Math.min(40, refraction)) / 22
  const baseBezel = topOnly ? 16 : Math.min(22, Math.max(12, Math.min(w, h) * 0.32))
  const bezel = baseBezel
  const thickness = Math.max(2, 18 * normRef)
  return { bezel, thickness }
}

/** Create or update a 1:1 userSpaceOnUse SVG filter implementing 4A Convex Squircle Snell optics. */
export function syncLiquidGlassFilter(
  defs: SVGDefsElement,
  fid: string,
  w: number,
  h: number,
  r: number,
  settings: LiquidGlassSettingsInput,
  topOnly = false,
): boolean {
  const rw = Math.max(2, Math.round(w))
  const rh = Math.max(2, Math.round(h))
  const { bezel, thickness } = effectiveBezelAndThickness(rw, rh, settings.refraction, topOnly)
  const maps = buildSquircleMaps(rw, rh, r, bezel, thickness, topOnly)
  if (!maps)
    return false

  let filter = defs.querySelector(`#${fid}`) as SVGFilterElement | null
  if (!filter) {
    filter = svgEl('filter', { id: fid }) as SVGFilterElement
    defs.appendChild(filter)
  }
  filter.setAttribute('filterUnits', 'userSpaceOnUse')
  filter.setAttribute('x', '0')
  filter.setAttribute('y', '0')
  filter.setAttribute('width', String(rw))
  filter.setAttribute('height', String(rh))
  filter.setAttribute('color-interpolation-filters', 'sRGB')
  filter.innerHTML = ''

  // Step 1: Pre-blur backdrop BEFORE refracting so curved rim bends light cleanly
  let srcRef = 'SourceGraphic'
  const blurStd = Math.max(0, settings.blur * 0.5)
  if (blurStd > 0.05) {
    filter.appendChild(svgEl('feGaussianBlur', {
      in: 'SourceGraphic',
      stdDeviation: blurStd.toFixed(2),
      edgeMode: 'duplicate',
      result: 'blurred',
    }))
    srcRef = 'blurred'
  }

  // Step 2: 1:1 analytical SDF displacement map
  filter.appendChild(svgEl('feImage', {
    href: maps.dispUrl,
    x: 0,
    y: 0,
    width: rw,
    height: rh,
    preserveAspectRatio: 'none',
    result: 'dispMap',
  }))

  // Step 3: Subtle Cauchy RGB chromatic dispersion (4A signature 7% spread)
  const sR = maps.maxAbs * 1.07
  const sG = maps.maxAbs
  const sB = maps.maxAbs * 0.93
  filter.appendChild(svgEl('feDisplacementMap', { in: srcRef, in2: 'dispMap', scale: sR.toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'dispR' }))
  filter.appendChild(svgEl('feDisplacementMap', { in: srcRef, in2: 'dispMap', scale: sG.toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'dispG' }))
  filter.appendChild(svgEl('feDisplacementMap', { in: srcRef, in2: 'dispMap', scale: sB.toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'dispB' }))
  filter.appendChild(svgEl('feColorMatrix', { in: 'dispR', type: 'matrix', values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'cR' }))
  filter.appendChild(svgEl('feColorMatrix', { in: 'dispG', type: 'matrix', values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'cG' }))
  filter.appendChild(svgEl('feColorMatrix', { in: 'dispB', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', result: 'cB' }))
  filter.appendChild(svgEl('feBlend', { in: 'cR', in2: 'cG', mode: 'screen', result: 'rg' }))
  filter.appendChild(svgEl('feBlend', { in: 'rg', in2: 'cB', mode: 'screen', result: 'refracted' }))

  // Step 4: Saturation lift (keeps refracted colors vibrant like native Liquid Glass)
  const satRatio = Math.max(1, Math.min(2.2, settings.sat / 100))
  filter.appendChild(svgEl('feColorMatrix', {
    in: 'refracted',
    type: 'saturate',
    values: satRatio.toFixed(2),
    result: 'saturated',
  }))

  // Step 5: Exact rounded-corner specular highlight pass
  filter.appendChild(svgEl('feImage', {
    href: maps.specUrl,
    x: 0,
    y: 0,
    width: rw,
    height: rh,
    preserveAspectRatio: 'none',
    result: 'specMap',
  }))
  filter.appendChild(svgEl('feBlend', {
    in: 'specMap',
    in2: 'saturated',
    mode: 'screen',
    result: 'finalOut',
  }))

  return true
}

function canTrackPointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    return false
  if (window.matchMedia('(pointer: coarse)').matches)
    return false
  return currentSettings.refraction > 0
}

function updatePointerAngles() {
  pointerRafId = 0
  if (!canTrackPointer())
    return
  for (const entry of hostEntries) {
    if (entry.topOnly)
      continue
    const rect = entry.el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0)
      continue
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const angle = Math.atan2(lastPointerY - cy, lastPointerX - cx) * (180 / Math.PI) + 90
    entry.el.style.setProperty('--lg-angle', `${angle.toFixed(1)}deg`)
  }
}

function onPointerMove(e: PointerEvent) {
  if (!canTrackPointer())
    return
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  if (!pointerRafId)
    pointerRafId = window.requestAnimationFrame(updatePointerAngles)
}

function ensurePointerListener() {
  if (pointerListenerBound || typeof window === 'undefined')
    return
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  pointerListenerBound = true
}

function syncHost(entry: HostEntry) {
  const { el, fid, topOnly } = entry
  if (currentSettings.refraction <= 0 || !defsEl) {
    el.style.removeProperty('--lg-element-filter')
    el.setAttribute('data-lg-active', '0')
    return
  }
  const w = Math.round(el.clientWidth || el.offsetWidth)
  const h = Math.round(el.clientHeight || el.offsetHeight)
  if (w < 8 || h < 8)
    return
  const r = Number.parseFloat(getComputedStyle(el).borderRadius) || Math.min(w, h) / 2
  entry.lastW = w
  entry.lastH = h
  entry.lastR = r

  const ok = syncLiquidGlassFilter(defsEl, fid, w, h, r, currentSettings, topOnly)
  if (ok) {
    el.style.setProperty('--lg-element-filter', `url(#${fid})`)
    el.setAttribute('data-lg-active', '1')
    el.setAttribute('data-lg-fid', fid)
  }
}

export function mountLiquidGlassDefs(defs: SVGDefsElement | null) {
  defsEl = defs
  if (defsEl) {
    for (const entry of hostEntries)
      syncHost(entry)
  }
}

export function registerLiquidGlassHost(el: HTMLElement, mode?: string) {
  if (typeof window === 'undefined' || hostMap.has(el))
    return
  const topOnly = mode === 'top-edge'
  const fid = `lg-inst-${++fidCounter}`
  const entry: HostEntry = {
    el,
    fid,
    topOnly,
    lastW: 0,
    lastH: 0,
    lastR: 0,
    resizeTimer: 0,
    observer: null,
  }
  if (topOnly)
    el.setAttribute('data-lg-mode', 'top-edge')

  hostEntries.add(entry)
  hostMap.set(el, entry)
  ensurePointerListener()

  if (typeof ResizeObserver !== 'undefined') {
    entry.observer = new ResizeObserver(() => {
      const nextW = Math.round(el.clientWidth || el.offsetWidth)
      const nextH = Math.round(el.clientHeight || el.offsetHeight)
      if (Math.abs(nextW - entry.lastW) < 2 && Math.abs(nextH - entry.lastH) < 2)
        return
      window.clearTimeout(entry.resizeTimer)
      entry.resizeTimer = window.setTimeout(() => {
        syncHost(entry)
      }, 100)
    })
    entry.observer.observe(el)
  }

  window.requestAnimationFrame(() => syncHost(entry))
}

export function unregisterLiquidGlassHost(el: HTMLElement) {
  const entry = hostMap.get(el)
  if (!entry)
    return
  entry.observer?.disconnect()
  window.clearTimeout(entry.resizeTimer)
  hostEntries.delete(entry)
  hostMap.delete(el)
  el.style.removeProperty('--lg-element-filter')
  el.removeAttribute('data-lg-active')
  el.removeAttribute('data-lg-fid')
  el.removeAttribute('data-lg-mode')
  if (defsEl)
    defsEl.querySelector(`#${entry.fid}`)?.remove()
}

export function updateAllLiquidGlassSettings(settings: LiquidGlassSettingsInput) {
  currentSettings = {
    refraction: Number(settings.refraction) || 0,
    blur: Number(settings.blur) || 0,
    sat: Number(settings.sat) || 150,
  }
  if (typeof window === 'undefined')
    return
  window.clearTimeout(syncTimer)
  syncTimer = window.setTimeout(() => {
    for (const entry of hostEntries)
      syncHost(entry)
  }, 40)
}
