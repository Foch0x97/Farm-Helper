import type { Directive, DirectiveBinding } from 'vue'
import { registerLiquidGlassHost, unregisterLiquidGlassHost } from '@/utils/liquid-glass-engine'

const rimMap = new WeakMap<HTMLElement, HTMLSpanElement>()

export const vLiquidGlass: Directive<HTMLElement, string | undefined> = {
  mounted(el, binding: DirectiveBinding<string | undefined>) {
    if (typeof window === 'undefined')
      return
    const rim = document.createElement('span')
    rim.className = 'lg-fresnel-rim'
    rim.setAttribute('aria-hidden', 'true')
    el.appendChild(rim)
    rimMap.set(el, rim)
    registerLiquidGlassHost(el, binding.value)
  },
  unmounted(el) {
    const rim = rimMap.get(el)
    if (rim) {
      rim.remove()
      rimMap.delete(el)
    }
    unregisterLiquidGlassHost(el)
  },
}
