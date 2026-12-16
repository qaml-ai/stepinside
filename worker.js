import app, { TourJob } from './index.js'
export { TourJob }

const types = {
  html: 'text/html; charset=utf-8',
  js: 'application/javascript',
  mjs: 'application/javascript',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  glb: 'model/gltf-binary',
  wasm: 'application/wasm',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
}

export default {
  async fetch(request, env, ctx) {
    const { hostname, pathname: path, search } = new URL(request.url)
    if (hostname === 'www.stepinside.app')
      return Response.redirect('https://stepinside.app' + path + search, 301)
    if (path === '/_headers' || path.endsWith('/_headers')) return new Response('Not found', { status: 404 })
    const res = await app.fetch(request, env, ctx)
    if (res.status >= 300 && res.status < 400) return res
    if (!res.ok && res.status !== 304) return res
    let ext
    if (path === '/' || path.endsWith('/')) ext = 'html'
    else ext = /\.([^.\/]+)$/.exec(path)?.[1].toLowerCase()
    // Extensionless viewer entries (/house/:id) are HTML.
    if (!ext && /^\/house\//.test(path)) ext = 'html'
    const type = ext && Object.hasOwn(types, ext) ? types[ext] : null
    if (!type) return res
    const headers = new Headers(res.headers)
    headers.set('Content-Type', type)
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  },
}
