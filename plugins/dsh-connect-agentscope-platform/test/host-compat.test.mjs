/**
 * Host-compatibility regression for the HTTP guard.
 *
 * 0.3 exposes `admit()` and removed `requestRejection` / `authorizeIndex`; a
 * guard that only knew the removed names answered every request on this
 * plugin's prefix with an empty-bodied 401. The fakes below are the shapes the
 * two Host generations actually expose, so this runs without a Host installed.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { connectionRejection } from '../index.js'

const request = {
  headers: { cookie: 'dsh=browser-session' },
  method: 'GET',
  url: '/api/agentscope/status',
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
  assert.deepEqual(seen, [request])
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
