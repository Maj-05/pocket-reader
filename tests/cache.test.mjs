import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

test('activation deletes only obsolete Pocket Reader caches', async () => {
  const deleted = []
  let activate
  const self = { clients: { claim() {} }, addEventListener(type, fn) { if (type === 'activate') activate = fn } }
  const caches = { keys: async () => ['another-app', 'pocket-reader-v0', 'pocket-reader-v1', 'pocket-reader-v2', 'pocket-reader-v3', 'pocket-reader-v4'], delete: async key => deleted.push(key) }
  vm.runInNewContext(await readFile(new URL('../sw.js', import.meta.url), 'utf8'), { self, caches })
  let done
  activate({ waitUntil(promise) { done = promise } })
  await done
  assert.deepEqual(deleted, ['pocket-reader-v0', 'pocket-reader-v1', 'pocket-reader-v2', 'pocket-reader-v3'])
})
