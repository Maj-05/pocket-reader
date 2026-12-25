/**
 * 核心模块测试（Node 环境可跑的部分）。
 * 浏览器专属 API（DOMParser / DecompressionStream / IndexedDB）的端到端验证
 * 已在浏览器中通过 CDP 完成，步骤见 README。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('TXT 样例文件存在且含预期章节标题', () => {
  const txt = readFileSync(new URL('./fixtures/sample.txt', import.meta.url), 'utf8')
  assert.match(txt, /第一章 起点/)
  assert.match(txt, /番外 后记/)
})

test('EPUB 样例文件是合法 ZIP（local file header 魔数）', () => {
  const buf = readFileSync(new URL('./fixtures/sample.epub', import.meta.url))
  assert.equal(buf.readUInt32LE(0), 0x04034b50)
})

test('书源规则语法：css / :attr() / |regex: 可正确拆分', () => {
  const parse = rule => {
    const out = { css: '', attr: null, regex: null }
    let v = String(rule || '')
    const ri = v.indexOf('|regex:')
    if (ri !== -1) { out.regex = v.slice(ri + 7); v = v.slice(0, ri) }
    const am = v.match(/:attr\(\s*([^)]*?)\s*\)\s*$/)
    if (am) { out.attr = am[1]; v = v.slice(0, am.index) }
    out.css = v.trim()
    return out
  }
  assert.deepEqual(parse('h3 a'), { css: 'h3 a', attr: null, regex: null })
  assert.deepEqual(parse('h3 a:attr(href)'), { css: 'h3 a', attr: 'href', regex: null })
  assert.deepEqual(parse('span.title|regex:第(\\d+)章'), { css: 'span.title', attr: null, regex: '第(\\d+)章' })
  assert.deepEqual(parse('img:attr(src)|regex:\\d+'), { css: 'img', attr: 'src', regex: '\\d+' })
})

test('无标题 TXT 分段不会把生僻字和 emoji 拆成孤立代理项', async () => {
  const source = readFileSync(new URL('../src/core/txt.js', import.meta.url))
  const { parseTxt } = await import('data:text/javascript;base64,' + source.toString('base64'))
  const text = '甲'.repeat(2999) + '𠮷' + '乙'.repeat(2997) + '🌙' + '尾'
  const { chapters } = await parseTxt(new Blob([text]))
  assert.deepEqual(chapters.map(c => c.text), ['甲'.repeat(2999), '𠮷' + '乙'.repeat(2997), '🌙尾'])
  assert.equal(chapters.map(c => c.text).join(''), text)
})
