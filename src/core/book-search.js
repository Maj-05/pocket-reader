export const resultLimit = 30

function bodyText(chapter) {
  if (!chapter?.html) return typeof chapter?.text === 'string' ? chapter.text : ''
  if (typeof chapter.html !== 'string') return ''
  // Keep EPUB markup inert. Read only text, never attributes or image data.
  const template = document.createElement('template')
  template.innerHTML = chapter.html
  const body = template.content
  for (const el of body.querySelectorAll('script,style,template')) el.remove()
  for (const el of body.querySelectorAll('p,h1,h2,h3,h4,h5,h6,br')) el.after(' ')
  return body.textContent
}

export async function findChapters(chapters, query, signal) {
  const term = query.trim().replace(/\s+/g, ' ')
  const hits = []
  if (!term) return { hits, truncated: false }
  const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
  let start = performance.now()
  for (const [index, chapter] of chapters.entries()) {
    if (performance.now() - start > 12) {
      await new Promise(resolve => setTimeout(resolve, 0))
      start = performance.now()
    }
    if (signal.aborted) return
    const text = bodyText(chapter).replace(/\s+/g, ' ')
    const match = literal.exec(text)
    if (!match) continue
    if (hits.length === resultLimit) return { hits, truncated: true }
    let from = Math.max(0, match.index - 30)
    let to = match.index + match[0].length + 42
    // Avoid cutting a supplementary character in half at either edge.
    if (/[\uDC00-\uDFFF]/.test(text.charAt(from))) from--
    if (/[\uDC00-\uDFFF]/.test(text.charAt(to))) to++
    const snippet = (from ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '')
    hits.push({ index, title: chapter.title, snippet })
  }
  return { hits, truncated: false }
}
