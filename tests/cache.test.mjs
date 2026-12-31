import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

test('activation deletes only obsolete shell caches for this registration', async () => {
  const scope = 'https://example.invalid/a/'
  const prefix = 'pocket-reader:' + encodeURIComponent(scope) + ':v'
  const deleted = []
  let activate
  const self = {
    registration: { scope },
    clients: { claim() {} },
    addEventListener(type, fn) { if (type === 'activate') activate = fn }
  }
  const caches = {
    keys: async () => [
      'another-app', 'pocket-reader-v4', prefix + '9', prefix + '10',
      prefix + 'other', 'pocket-reader:' + encodeURIComponent(scope + 'nested/') + ':v4'
    ],
    delete: async key => deleted.push(key)
  }
  vm.runInNewContext(await readFile(new URL('../sw.js', import.meta.url), 'utf8'), { self, caches, URL, encodeURIComponent })
  let done
  activate({ waitUntil(promise) { done = promise } })
  await done
  assert.deepEqual(deleted, [prefix + '9'])
})
