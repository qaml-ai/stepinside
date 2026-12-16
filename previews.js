export const hiddenTours = new Set([
  '845b1014-fb2a-4dbe-ae63-4a21669226b6',
  'd3977791-c9a7-598b-ab5d-f95b179acca3',
  '0d8572d9-2bf8-259b-3469-3c39ba3f53c5',
])

export function escapeHtml(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

export function housePreview(origin, id, meta, image) {
  const address = meta.address || meta.facts?.address || meta.title || 'Property tour'
  const title = escapeHtml(address + ' — stepinside')
  const description = escapeHtml('Explore ' + address + ' in an interactive 3D walkthrough.')
  const src = escapeHtml(image || origin + '/day.jpg')
  const tags = `<title>${title}</title>
    <link rel="icon" href="/mark.svg" type="image/svg+xml">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${origin}/house/${id}">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:image" content="${src}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${title}">
    <meta name="twitter:description" content="${description}">
    <meta name="twitter:image" content="${src}">`
  return new HTMLRewriter()
    .on('title, link[rel~="icon"]', { element(el) { el.remove() } })
    .on('head', { element(head) { head.prepend(tags, { html: true }) } })
}
