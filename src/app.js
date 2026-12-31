/* Pocket Reader —— 本地优先的离线阅读器。所有数据仅存本机。 */
import { validateBackup, localImage, renderChapterBody } from './core/backup.js'
import { findChapters, markHit, resultLimit } from './core/book-search.js'
import * as db from './core/db.js'
import { parseEpub } from './core/epub.js'
import { parseTxt } from './core/txt.js'
import { validateSource, search, getCatalog, getChapter } from './core/source-engine.js'
import { parseOpds, fetchOpdsEntry } from './core/opds.js'

const $ = s => document.querySelector(s)
const $$ = s => [...document.querySelectorAll(s)]

let books = []
let currentBook = null
let chapterIndex = 0
let style = { fontSize: 18, lineHeight: 1.8, width: 42, theme: 'paper', paginate: false }

/* ---------- View navigation ---------- */
function showView(name) {
  if (panel.open) closeSearch()
  clearHit()
  $$('.view').forEach(v => v.classList.toggle('active', v.id === name))
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name))
  if (name !== 'reader') $('#reader').classList.remove('active')
}
$$('.nav-btn').forEach(b => b.onclick = () => showView(b.dataset.view))

/* ---------- Settings ---------- */
async function loadStyle() {
  const s = await db.getSetting('reader-style')
  showStyle(s?.value)
}
function showStyle(value) {
  if (value) { style = { ...style, ...value }; applyStyle() }
  $('#set-font-size').value = style.fontSize
  $('#set-line-height').value = style.lineHeight
  $('#set-width').value = style.width
  $('#set-theme').value = style.theme
  $('#set-paginate').checked = style.paginate
}
function applyStyle() {
  const root = document.documentElement
  root.style.setProperty('--font-size', style.fontSize + 'px')
  root.style.setProperty('--line-height', style.lineHeight)
  root.style.setProperty('--reader-width', style.width + 'em')
  $('#reader-content').dataset.theme = style.theme
  $('#reader-content').classList.toggle('paginate', style.paginate)
  document.body.dataset.readerTheme = style.theme
}
for (const [id, key, parse] of [
  ['#set-font-size', 'fontSize', Number], ['#set-line-height', 'lineHeight', Number],
  ['#set-width', 'width', Number], ['#set-theme', 'theme', String]
]) {
  $(id).addEventListener('input', async e => {
    style[key] = parse(e.target.value); applyStyle()
    await db.putSetting({ id: 'reader-style', value: style })
  })
}
$('#set-paginate').addEventListener('change', async e => {
  style.paginate = e.target.checked; applyStyle()
  await db.putSetting({ id: 'reader-style', value: style })
})

/* ---------- Shelf ---------- */
async function refreshShelf() {
  books = await db.allBooks()
  const q = $('#shelf-search').value.trim().toLowerCase()
  const list = books.filter(b => !q || b.title.toLowerCase().includes(q))
  $('#shelf-empty').style.display = list.length ? 'none' : 'block'
  $('#book-grid').innerHTML = list.map(b => `
    <article class="book" data-id="${escapeHtml(b.id)}">
      <div class="cover">${localImage(b.cover) ? `<img src="${escapeHtml(b.cover)}" alt="">` : '📖'}</div>
      <div class="meta"><strong>${escapeHtml(b.title)}</strong><small>${escapeHtml(b.author || b.format || '')}</small></div>
      <div class="progress" style="width:${Number.isFinite(b.progress) && b.progress >= 0 && b.progress <= 100 ? b.progress : 0}%"></div>
      <button class="del" data-del="${escapeHtml(b.id)}" title="删除">✕</button>
    </article>`).join('')
  $$('.book').forEach(el => el.onclick = e => {
    if (e.target.dataset.del) return
    openBook(el.dataset.id)
  })
  $$('[data-del]').forEach(el => el.onclick = async e => {
    e.stopPropagation()
    const book = books.find(b => b.id === el.dataset.del)
    if (!book || !confirm('确定删除这本书及其全部书签？')) return
    try {
      if (!await db.deleteBook(book)) alert('此书已删除或已更换，正在刷新书架。')
      else deletions?.postMessage(book.id)
    } catch {
      alert('删除失败，书籍和书签均未删除。请重试。')
      return
    }
    await refreshShelf()
  })
}

$('#shelf-search').addEventListener('input', refreshShelf)
$('#file-input').addEventListener('change', async e => {
  const files = [...e.target.files]
  for (const file of files) {
    try {
      const parsed = file.name.toLowerCase().endsWith('.epub') ? await parseEpub(file) : await parseTxt(file)
      const book = {
        id: 'b-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        title: parsed.title, author: parsed.author || '', cover: parsed.cover || null,
        format: file.name.split('.').pop().toLowerCase(),
        chapters: parsed.chapters, chapterIndex: 0, progress: 0, addedAt: Date.now()
      }
      await db.putBook(book)
    } catch (err) { alert(`导入「${file.name}」失败：${err.message}`) }
  }
  e.target.value = ''
  await refreshShelf()
})

/* ---------- Reader ---------- */
function openBook(id) {
  const b = books.find(x => x.id === id)
  if (!b) return
  if (!Array.isArray(b.chapters) || !Number.isInteger(b.chapterIndex ?? 0) ||
      !b.chapters[b.chapterIndex ?? 0]) {
    alert('章节或阅读位置无效，请检查原书或备份')
    return
  }
  currentBook = b
  chapterIndex = b.chapterIndex || 0
  $('#reader').classList.add('active')
  showView('reader')
  $('#reader').classList.add('active')
  renderChapter()
}

async function saveReaderChange(book, operation, action) {
  try {
    const saved = await operation
    if (book !== currentBook) return false
    if (saved) return true
    currentBook = null
    closeDrawer('#style-drawer')
    closeDrawer('#toc-drawer')
    showView('shelf')
    alert('此书已在其他标签页删除或更换，未保存' + action + '。')
    await refreshShelf()
  } catch {
    alert(action + '保存失败，请重试。')
  }
  return false
}

function renderChapter() {
  if (!currentBook) return
  const ch = currentBook.chapters[chapterIndex]
  if (!ch) return
  const el = $('#reader-content')
  clearHit()
  renderChapterBody(el, ch)
  $('#reader-title').textContent = currentBook.title + ' · ' + ch.title
  const pct = Math.round((chapterIndex + 1) / currentBook.chapters.length * 100)
  $('#reader-progress').textContent = `${chapterIndex + 1}/${currentBook.chapters.length} · ${pct}%`
  currentBook.progress = pct
  currentBook.chapterIndex = chapterIndex
  saveReaderChange(currentBook, db.saveProgress(currentBook, chapterIndex, pct), '阅读进度')
  $$('.toc-item').forEach((x, i) => x.classList.toggle('active', i === chapterIndex))
  el.scrollLeft = 0
  el.scrollTop = 0
}

async function gotoChapter(i) {
  if (!currentBook) return
  chapterIndex = Math.max(0, Math.min(currentBook.chapters.length - 1, i))
  renderChapter()
}
$('#reader-prev').onclick = () => gotoChapter(chapterIndex - 1)
$('#reader-next').onclick = () => gotoChapter(chapterIndex + 1)
$('#reader-back').onclick = () => { $('#reader').classList.remove('active'); showView('shelf') }

/* ---------- Current book only ---------- */
const exitHit = $('#exit-hit')
function clearHit() {
  if (exitHit.hidden) return
  for (const mark of $$('#reader-content mark')) mark.replaceWith(mark.textContent)
  exitHit.hidden = true
}
exitHit.onclick = clearHit

const panel = $('#book-search')
const query = $('#book-query')
const results = $('#book-hits')
const status = $('#book-status')
let pendingSearch
const deletions = 'BroadcastChannel' in window ? new BroadcastChannel('pocket-reader:deleted') : null
if (deletions) deletions.onmessage = ({ data }) => {
  if (currentBook?.id === data && (panel.open || !exitHit.hidden)) {
    currentBook = null
    showView('shelf')
    refreshShelf()
  }
}

function clearSearch() {
  pendingSearch?.abort()
  query.value = ''
  results.replaceChildren()
  status.textContent = '输入关键词搜索本书正文'
}
function closeSearch() {
  clearSearch()
  panel.close()
}
$('#reader-find').onclick = () => {
  if (!currentBook) return
  clearSearch()
  panel.showModal()
  query.focus()
}
$('#book-close').onclick = closeSearch
panel.oncancel = clearSearch
window.addEventListener('pagehide', () => { closeSearch(); clearHit() })
$('#book-clear').onclick = () => { clearSearch(); query.focus() }
query.oninput = () => {
  pendingSearch?.abort()
  results.replaceChildren()
  status.textContent = '输入关键词搜索本书正文'
}
$('#book-form').onsubmit = async e => {
  e.preventDefault()
  const book = currentBook
  if (!book || !query.value.trim()) return clearSearch()
  pendingSearch?.abort()
  pendingSearch = new AbortController()
  const { signal } = pendingSearch
  results.replaceChildren()
  status.textContent = '正在搜索…'
  const found = await findChapters(book.chapters, query.value, signal)
  if (signal.aborted || currentBook !== book) return
  const { hits, truncated } = found
  status.textContent = truncated ? '仅显示前 ' + resultLimit + ' 个匹配章节'
    : hits.length ? '找到 ' + hits.length + ' 个匹配章节' : '本书正文中没有匹配内容'
  for (const hit of hits) {
    const button = document.createElement('button')
    const title = document.createElement('strong')
    title.textContent = hit.title || '章节 ' + (hit.index + 1)
    button.append(title, hit.snippet)
    button.onclick = () => {
      closeSearch()
      if (book !== currentBook) return
      gotoChapter(hit.index)
      const mark = markHit($('#reader-content'), hit)
      if (mark) {
        exitHit.hidden = false
        mark.scrollIntoView({ block: 'center', inline: 'center' })
      } else {
        $('#reader').scrollIntoView()
      }
    }
    results.append(button)
  }
}

/* ---------- TOC drawer ---------- */
function openDrawer(sel) { $(sel).classList.add('open'); $(sel).setAttribute('aria-hidden', 'false') }
function closeDrawer(sel) { $(sel).classList.remove('open'); $(sel).setAttribute('aria-hidden', 'true') }
$('#reader-toc-btn').onclick = () => {
  $('#toc-list').innerHTML = currentBook.chapters.map((c, i) =>
    `<button class="toc-item${i === chapterIndex ? ' active' : ''}" data-i="${i}">${escapeHtml(c.title)}</button>`).join('')
  $$('.toc-item').forEach(b => b.onclick = () => { gotoChapter(+b.dataset.i); closeDrawer('#toc-drawer') })
  openDrawer('#toc-drawer')
}
$('#toc-close').onclick = () => closeDrawer('#toc-drawer')

/* ---------- Bookmarks & style drawer ---------- */
$('#btn-style').onclick = async () => {
  const book = currentBook
  if (!book) return
  const bms = await db.bookmarksOf(book.id)
  if (book !== currentBook) return
  $('#bookmark-list').innerHTML = '<h4>书签</h4>' + (bms.length
    ? bms.map(bm => `<div class="bookmark-item"><span>${escapeHtml(bm.label)}</span><button data-bm="${escapeHtml(bm.id)}">跳转</button></div>`).join('')
    : '<p class="hint">还没有书签</p>')
  $$('[data-bm]').forEach(el => el.onclick = async () => {
    const bm = bms.find(x => x.id === el.dataset.bm)
    if (bm) { gotoChapter(bm.chapterIndex); closeDrawer('#style-drawer') }
  })
  openDrawer('#style-drawer')
}
$('#style-close').onclick = () => closeDrawer('#style-drawer')
$('#btn-bookmark').onclick = async () => {
  if (!currentBook) return
  if (!await saveReaderChange(currentBook, db.addBookmark(currentBook, chapterIndex), '书签')) return
  $('#btn-bookmark').textContent = '★ 已收藏'
  setTimeout(() => $('#btn-bookmark').textContent = '☆ 书签', 1200)
}

/* ---------- Sources ---------- */
async function refreshSources() {
  const list = await db.allSources()
  $('#source-list').innerHTML = list.length
    ? list.map(s => `<div class="source-card"><strong>${escapeHtml(s.name)}</strong><small>${escapeHtml(s.id)}</small>
        <div class="row"><button data-edit="${escapeHtml(s.id)}">编辑</button><button data-remove="${escapeHtml(s.id)}">删除</button></div></div>`).join('')
    : '<p class="hint">还没有书源规则。规则由你自行添加，本应用不内置任何来源。</p>'
  $$('[data-edit]').forEach(el => el.onclick = async () => {
    const s = await db.getSource(el.dataset.edit)
    $('#source-json').value = JSON.stringify(s, null, 2)
    $('#source-editor').hidden = false
  })
  $$('[data-remove]').forEach(el => el.onclick = async () => {
    if (!confirm('删除这条规则？')) return
    await db.deleteSource(el.dataset.remove); refreshSources()
  })
}
$('#source-add').onclick = () => {
  $('#source-json').value = ''; $('#source-msg').textContent = ''
  $('#source-results').innerHTML = ''; $('#source-editor').hidden = false
}
$('#source-cancel').onclick = () => { $('#source-editor').hidden = true }
$('#source-save').onclick = async () => {
  try {
    const s = JSON.parse($('#source-json').value)
    const v = validateSource(s)
    if (!v.ok) { $('#source-msg').textContent = '校验失败：' + v.errors.join('；'); return }
    await db.putSource(s)
    $('#source-msg').textContent = '已保存'
    refreshSources()
  } catch (err) { $('#source-msg').textContent = 'JSON 解析失败：' + err.message }
}
$('#source-test').onclick = async () => {
  try {
    const s = JSON.parse($('#source-json').value)
    const key = prompt('输入测试关键词：')
    if (!key) return
    $('#source-msg').textContent = '搜索中…'
    const results = await search(s, key)
    $('#source-results').innerHTML = results.length
      ? results.map(r => `<div class="source-card"><strong>${escapeHtml(r.title)}</strong><small>${escapeHtml(r.url)}</small></div>`).join('')
      : '<p class="hint">没有结果（或规则/网络有问题）</p>'
    $('#source-msg').textContent = `找到 ${results.length} 条结果`
  } catch (err) { $('#source-msg').textContent = '测试失败：' + err.message }
}

/* ---------- OPDS ---------- */
let opdsNext = null
async function loadOpds(url) {
  $('#opds-title').textContent = '加载中…'
  try {
    const data = await parseOpds(url)
    $('#opds-title').textContent = data.title || 'OPDS 目录'
    $('#opds-list').innerHTML = data.entries.map((e, i) => `
      <div class="opds-entry" data-i="${i}"><strong>${escapeHtml(e.title)}</strong>
      <p>${escapeHtml(e.author || '')} ${escapeHtml((e.summary || '').slice(0, 120))}</p>
      ${e.links.acquisition ? '<button data-get="' + i + '">下载 EPUB</button>' : ''}</div>`).join('')
    $$('[data-get]').forEach(el => el.onclick = async () => {
      const blob = await fetchOpdsEntry(data.entries[+el.dataset.get])
      if (!blob) return
      const parsed = await parseEpub(blob)
      const book = { id: 'b-' + Date.now(), title: parsed.title, author: parsed.author || '',
        cover: parsed.cover || null, format: 'epub', chapters: parsed.chapters,
        chapterIndex: 0, progress: 0, addedAt: Date.now() }
      await db.putBook(book); alert('已加入书架'); refreshShelf()
    })
    opdsNext = data.next
    $('#opds-next').hidden = !opdsNext
  } catch (err) { $('#opds-title').textContent = '加载失败：' + err.message }
}
$('#opds-load').onclick = () => {
  const url = $('#opds-url').value.trim()
  if (url) loadOpds(url)
}
$('#opds-next').onclick = () => opdsNext && loadOpds(opdsNext)

/* ---------- Data management ---------- */
$('#export-data').onclick = async () => {
  let data
  try { data = await db.exportBackup() }
  catch { alert('导出失败，请重试'); return }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = 'pocket-reader-backup.json'; a.click()
  URL.revokeObjectURL(a.href)
}
$('#import-data').onclick = () => $('#import-data-file').click()
$('#import-data-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return
  try {
    const data = validateBackup(JSON.parse(await file.text()))
    const { skipped, keptStyle, activeStyle } = await db.mergeBackup(data)
    if (activeStyle) showStyle(activeStyle)
    const note = keptStyle ? '，已保留本机阅读偏好' : activeStyle ? '，已恢复阅读偏好' : ''
    alert('导入完成，跳过 ' + skipped + ' 条书籍、书签或书源冲突记录' + note)
    refreshShelf()
    refreshSources()
  } catch (err) {
    const reason = err instanceof SyntaxError ? 'JSON 文件损坏' : err.message
    alert('导入失败，本机数据未更改：' + reason)
  } finally {
    e.target.value = ''
  }
})
$('#clear-data').onclick = async () => {
  if (!confirm('确定清空全部数据？此操作不可撤销。')) return
  const req = indexedDB.deleteDatabase('pocket-reader')
  req.onsuccess = () => location.reload()
}

function escapeHtml(s = '') {
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]))
}

/* ---------- Init ---------- */
$('#source-help').textContent = `书源规则字段（均为顶层）：
{
  "id": "唯一标识",
  "name": "显示名称",
  "searchUrl": "搜索地址模板，必须含 {key}",
  "searchList": "搜索结果列表项的 CSS 选择器",
  "searchTitle": "标题选择器",
  "searchLink": "链接选择器，如 a:attr(href)",
  "searchCover": "封面选择器（可选）",
  "catalogList": "目录章节列表项选择器",
  "catalogLink": "章节链接选择器，如 :attr(href)",
  "catalogTitle": "章节标题选择器（可选）",
  "chapterContent": "正文 CSS 选择器",
  "chapterTitle": "章节标题选择器（可选）"
}
选择器语法：
  css            -> 取第一个匹配元素的文本
  css:attr(name) -> 取属性（href/src 等 URL 自动补全）
  css|regex:xxx  -> 正则后处理（有捕获组取第一个）
规则完全由用户自行填写；本应用不内置、不索引、不推荐任何来源。`

await loadStyle()
await refreshShelf()
await refreshSources()

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {})
}
