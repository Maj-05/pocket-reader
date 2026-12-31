import test from 'node:test'
import assert from 'node:assert/strict'
import { findChapters, matchRange, resultLimit } from '../src/core/book-search.js'

const find = (texts, query) => findChapters(texts.map(text => ({ text })), query, new AbortController().signal)

test('literal bilingual search groups hits by chapter and ignores case', async () => {
  const result = await find(['🌱 夜色 A+B [x]', '夜色 aaab', '夜色\na+b [X] twice 夜色 a+b [X]'], ' 夜色 A+B [x] ')
  assert.deepEqual(result.hits.map(h => h.index), [0, 2])
  assert.equal((await find(['words'], '.*')).hits.length, 0)
  assert.equal((await find(['words'], '  ')).hits.length, 0)
})

test('bounded excerpts and an accurate limit', async () => {
  const texts = Array(resultLimit).fill('🌱'.repeat(25) + '字' + 'abc'.repeat(50))
  const { hits, truncated } = await find(texts, '字')
  assert.equal(truncated, false)
  assert.equal(hits.length, resultLimit)
  assert.ok(hits[0].snippet.length < 80 && hits[0].snippet.isWellFormed())
  assert.equal((await find([...texts, '字'], '字')).truncated, true)
})

test('cancelled searches stop before reading the next chapter', async () => {
  const controller = new AbortController()
  controller.abort()
  assert.equal(await findChapters([{ get text() { throw Error() } }], 'x', controller.signal), undefined)
})

test('first literal hit maps through whitespace and supplementary characters', async () => {
  const text = '🌙\n\n   夜色 A+B\t\t[x] <词> 夜色 A+B [x] <词>'
  const [hit] = (await find([text], '夜色 a+b [X] <词>')).hits
  const { start, end } = matchRange(text, hit)
  assert.equal(start, text.indexOf('夜色'))
  assert.equal(text.slice(start, end), '夜色 A+B\t\t[x] <词>')
  assert.equal(matchRange('different prefix ' + text, hit), null)
})
