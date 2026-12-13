/**
 * Host-compatibility regressions for the two contracts a newer Host changed.
 *
 * 1. The HTTP guard. 0.3 exposes `admit()` and removed `requestRejection` /
 *    `authorizeIndex`. A guard that only knew the removed names answered every
 *    request with an empty-bodied 401, which the page renders as
 *    `读取失败: HTTP 401` — the whole sync tab was unreachable.
 * 2. The client dependency. Only `dsh.client.external` takes part in the
 *    module-graph sort; `dsh.client.inject` is matched verbatim against bare
 *    row ids. Declaring `dsh-mnemon/client` under `inject` therefore never
 *    ordered that module before this entry, and the runtime `require` missed
 *    the module table ("this page's plugin did not finish syncing").
 *
 * The fake connections below are the shapes the two Host generations actually
 * expose, so this runs without a Host installed.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { connectionRejection } from '../index.js'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
const request = {
  headers: { cookie: 'dsh=browser-session' },
  method: 'GET',
  url: '/api/mnemon-sync/status',
  socket: { destroyed: false },
}

test('a Host exposing only admit() is asked, and its rejection is used', () => {
  const seen = []
  const connection = {
    admit: (received) => {
      seen.push(received)
      return { rejection: 401 }
    },
  }
  assert.equal(connectionRejection(connection, request), 401)
  assert.deepEqual(seen, [request], 'admit() receives the request facts, not a bare req')
  assert.equal(connectionRejection({ admit: () => ({ rejection: 403 }) }, request), 403)
  assert.equal(connectionRejection({ admit: () => ({ rejection: 503 }) }, request), 503)
})

test('an admitted request passes through', () => {
  assert.equal(connectionRejection({ admit: () => ({ peer: { id: 'peer-1' } }) }, request), undefined)
})

test('admit() wins over the requestRejection() wrapper it replaced', () => {
  const calls = []
  const connection = {
    admit: () => {
      calls.push('admit')
      return { rejection: 401 }
    },
    requestRejection: () => {
      calls.push('requestRejection')
      return undefined
    },
  }
  assert.equal(connectionRejection(connection, request), 401)
  assert.deepEqual(calls, ['admit'])
})

test('a 0.2-era Host exposing only requestRejection() still works', () => {
  assert.equal(connectionRejection({ requestRejection: () => undefined }, request), undefined)
  assert.equal(connectionRejection({ requestRejection: () => 403 }, request), 403)
})

test('a missing connection service rejects instead of opening the route', () => {
  assert.equal(connectionRejection(undefined, request), 401)
  assert.equal(connectionRejection(null, request), 401)
  assert.equal(connectionRejection({}, request), 401)
})

test('the dsh-mnemon client dependency is declared where the graph sorts it', () => {
  // `external` is the runtime-import slot: it orders the named package's row
  // before this one and aliases `<pkg>/client` to the bare package. `inject`
  // only forces arrival by exact row id, so a `/client` specifier there is
  // inert.
  assert.deepEqual(manifest.dsh.client.external, ['dsh-mnemon/client'])
  assert.deepEqual(manifest.dsh.client.inject, ['@deepseek-ai/dsh-client-locale'])
})

test('a lost module race degrades instead of failing the whole entry', () => {
  const source = readFileSync(join(packageRoot, 'client.js'), 'utf8')
  assert.match(source, /try \{\s*loaded = require\('dsh-mnemon\/client'\)/)
  assert.match(source, /require\.async\('dsh-mnemon\/client'\)/)
})
