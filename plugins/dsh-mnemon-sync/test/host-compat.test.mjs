/**
 * Host-compatibility regressions for the two contracts a newer Host changed.
 *
 * 1. The HTTP guard. A current Host authenticates every named route before the
 *    handler (`auth` defaults to `required`) and passes the admitted Peer in.
 *    Hand-admitting the same request again is not just redundant: on 0.3
 *    `connection.admit()` reads `connection.authentication`, and Cordis refuses
 *    a nested service the calling fiber never injected. The throw escaped the
 *    handler and the Host answered an empty-bodied 400 (`读取失败: HTTP 400`),
 *    so the guard must (a) stand down when the Host already admitted the
 *    request and (b) fail closed instead of throwing.
 * 2. The client dependency. Only `dsh.client.external` takes part in the
 *    module-graph sort; `dsh.client.inject` is matched verbatim against bare
 *    row ids. Declaring `dsh-mnemon/client` under `inject` therefore never
 *    ordered that module before this entry, and the runtime `require` missed
 *    the module table ("this page's plugin did not finish syncing").
 *
 * The fakes below are the shapes the two Host generations actually expose, so
 * this runs without a Host installed.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { admissionStatus } from '../index.js'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
const request = {
  headers: { cookie: 'dsh=browser-session' },
  method: 'GET',
  url: '/api/mnemon-sync/status',
  socket: { destroyed: false },
}

/** A connection that explodes on any read — the 0.3 `admit()` landmine. */
function throwingConnection() {
  return {
    admit() {
      throw new Error('cannot get property "connection.authentication" without inject')
    },
  }
}

test('an admitted Peer from the Host is the whole answer', () => {
  // The route was authenticated before the handler; nothing may be re-checked,
  // and the connection service must not even be read.
  const connection = new Proxy({}, {
    get() {
      throw new Error('the guard must not touch connection when the Host admitted the request')
    },
  })
  assert.equal(admissionStatus({ id: 'peer-1' }, connection, request), undefined)
})

test('a guard that throws rejects instead of escaping as a 400', () => {
  assert.equal(admissionStatus(undefined, throwingConnection(), request), 401)
})

test('a 0.2-era Host is asked through requestRejection()', () => {
  assert.equal(admissionStatus(undefined, { requestRejection: () => undefined }, request), undefined)
  assert.equal(admissionStatus(undefined, { requestRejection: () => 403 }, request), 403)
})

test('requestRejection() is preferred over the admit() primitive it wraps', () => {
  const calls = []
  const connection = {
    requestRejection: () => {
      calls.push('requestRejection')
      return undefined
    },
    admit: () => {
      calls.push('admit')
      return { rejection: 401 }
    },
  }
  assert.equal(admissionStatus(undefined, connection, request), undefined)
  assert.deepEqual(calls, ['requestRejection'])
})

test('admit() is used when a Host exposes only the primitive', () => {
  const seen = []
  const connection = {
    admit: (received) => {
      seen.push(received)
      return { rejection: 401 }
    },
  }
  assert.equal(admissionStatus(undefined, connection, request), 401)
  assert.deepEqual(seen, [request], 'admit() receives the request facts')
  assert.equal(admissionStatus(undefined, { admit: () => ({ peer: { id: 'p' } }) }, request), undefined)
  assert.equal(admissionStatus(undefined, { admit: () => ({ rejection: 503 }) }, request), 503)
})

test('a missing connection service rejects instead of opening the route', () => {
  assert.equal(admissionStatus(undefined, undefined, request), 401)
  assert.equal(admissionStatus(undefined, null, request), 401)
  assert.equal(admissionStatus(undefined, {}, request), 401)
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
