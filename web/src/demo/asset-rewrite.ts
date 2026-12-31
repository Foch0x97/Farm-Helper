const STATIC_PREFIXES = [
  '/icon.png',
  '/icon-dark.png',
  '/favicon.png',
  '/favicon-dark.png',
  '/restaurant/',
  '/ranch-assets/',
  '/land-assets/',
  '/nav-icons/',
  '/activity-assets/',
  '/activity-center/',
  '/game-config/',
]

export function getDemoBaseUrl(): string {
  const raw = String(import.meta.env.BASE_URL || '/').trim()
  if (!raw || raw === '/')
    return '/'
  return raw.endsWith('/') ? raw : `${raw}/`
}

export function rewriteDemoAssetUrl(url: string): string {
  if (!url || typeof url !== 'string')
    return url
  const base = getDemoBaseUrl()
  if (base === '/')
    return url
  if (url.startsWith(base))
    return url
  if (STATIC_PREFIXES.some(prefix => url === prefix || url.startsWith(prefix))) {
    return `${base}${url.slice(1)}`
  }
  return url
}

let installed = false

export function installDemoAssetRewriter() {
  if (installed || typeof window === 'undefined')
    return
  installed = true
  const base = getDemoBaseUrl()
  if (base === '/')
    return

  // 1. Hook window.fetch for JSON catalogs (/restaurant/restaurant.json, /game-config/*.json)
  const nativeFetch = window.fetch.bind(window)
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string') {
      return nativeFetch(rewriteDemoAssetUrl(input), init)
    }
    if (input instanceof URL) {
      return nativeFetch(input, init)
    }
    if (input instanceof Request) {
      const nextUrl = rewriteDemoAssetUrl(input.url.replace(window.location.origin, ''))
      if (nextUrl !== input.url && nextUrl.startsWith(base)) {
        return nativeFetch(new Request(`${window.location.origin}${nextUrl}`, input), init)
      }
    }
    return nativeFetch(input, init)
  }) as typeof window.fetch

  // 2. Hook HTMLImageElement.prototype.src so Vue :src="/restaurant/..." automatically maps to /Farm-Helper/restaurant/...
  const imgSrcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
  if (imgSrcDesc?.set && imgSrcDesc.get) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      enumerable: imgSrcDesc.enumerable,
      get() {
        return imgSrcDesc.get!.call(this)
      },
      set(val: string) {
        imgSrcDesc.set!.call(this, rewriteDemoAssetUrl(String(val ?? '')))
      },
    })
  }

  // 3. Hook Element.prototype.setAttribute for SVG <image :href>, <img src>, <link href>
  const nativeSetAttr = Element.prototype.setAttribute
  Element.prototype.setAttribute = function patchedSetAttribute(name: string, value: string) {
    if ((name === 'src' || name === 'href' || name === 'xlink:href') && typeof value === 'string') {
      return nativeSetAttr.call(this, name, rewriteDemoAssetUrl(value))
    }
    return nativeSetAttr.call(this, name, value)
  }

  const nativeSetAttrNS = Element.prototype.setAttributeNS
  Element.prototype.setAttributeNS = function patchedSetAttributeNS(ns: string | null, name: string, value: string) {
    if ((name === 'href' || name === 'xlink:href') && typeof value === 'string') {
      return nativeSetAttrNS.call(this, ns, name, rewriteDemoAssetUrl(value))
    }
    return nativeSetAttrNS.call(this, ns, name, value)
  }
}
