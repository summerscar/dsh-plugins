/**
 * Host-compatibility regression for the HTTP guard.
 *
 * A current Host authenticates every named route before the handler (`auth`
 * defaults to `required`) and passes the admitted Peer in. Re-admitting the
 * same request by hand is not just redundant: on 0.3 `connection.admit()` reads
 * `connection.authentication`, and Cordis refuses a nested service the calling
 * fiber never injected. That throw escaped the handler and the Host answered an
 * empty-bodied 400. The guard therefore stands down when a Peer is supplied and
 * fails closed instead of throwing.
 *
 * The fakes below are the shapes the two Host generations actually expose, so
 * this runs without a Host installed.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { admissionStatus } from '../index.js'

const request = {
  headers: { cookie: 'dsh=browser-session' },
  method: 'GET',
  url: '/api/dsh-factory/status',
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

test('an admitted Peer from the host is the whole answer', () => {
  const connection = new Proxy({}, {
    get() {
      throw new Error('the guard must not touch connection when the host admitted the request')
    },
  })
  assert.equal(admissionStatus({ id: 'peer-1' }, connection, request), undefined)
})

test('a guard that throws rejects instead of escaping as a 400', () => {
  assert.equal(admissionStatus(undefined, throwingConnection(), request), 401)
})

test('a 0.2-era host is asked through requestRejection()', () => {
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

test('admit() is used when a host exposes only the primitive', () => {
  const seen = []
  const connection = {
    admit: (received) => {
      seen.push(received)
      return { rejection: 401 }
    },
  }
  assert.equal(admissionStatus(undefined, connection, request), 401)
  assert.deepEqual(seen, [request])
  assert.equal(admissionStatus(undefined, { admit: () => ({ peer: { id: 'p' } }) }, request), undefined)
  assert.equal(admissionStatus(undefined, { admit: () => ({ rejection: 503 }) }, request), 503)
})

test('a missing connection service rejects instead of opening the route', () => {
  assert.equal(admissionStatus(undefined, undefined, request), 401)
  assert.equal(admissionStatus(undefined, null, request), 401)
  assert.equal(admissionStatus(undefined, {}, request), 401)
})
