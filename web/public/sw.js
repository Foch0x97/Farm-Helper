// 仅提供主屏应用生命周期。页面和接口始终使用网络，不缓存登录状态或旧版本页面。
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})
self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate' && new URL(event.request.url).origin === self.location.origin)
    event.respondWith(fetch(event.request))
})
