/**
 * The HTTP guard must follow whatever request-admission contract the Host
 * actually has, because the two live contracts have nothing in common:
 *
 * - 0.2.x: `ctx.connection` exposes `requestRejection(req)` (or, older still,
 *   `authorizeIndex(req, res)`). The Host does *not* authenticate a
 *   `webServer.register` route, so this guard is the only gate and must answer
 *   the rejection itself.
 * - 0.3.0 and later: both of those methods are gone. `webServer.register` now
 *   defaults the route to `auth: 'required'`, the Host resolves that policy
 *   before the handler runs, and the handler receives the admitted Peer. The
 *   guard therefore has nothing left to verify — but it must not turn "no
 *   legacy API to call" into "401", which is exactly what made every request
 *   from the sync tab fail with an empty-bodied 401.
 *
 * These cases drive `apply()` with a fake Context so each contract can be
 * exercised on any Host: no network, no real `~/.mnemon`, no installed dsh.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { apply } = await import(new URL('../index.js', import.meta.url))

const STATUS_PATH = '/api/mnemon-sync/status'

/**
 * The members 0.3.0-rc.1 really has on `ctx.connection` (see
 * `@deepseek-ai/dsh-client-connection`'s `HostConnectionHandle`): `rpc`,
 * `fetch`, `browserPeer`, `allowsRemoteAuthorities`, `createSharedFetchHandler`,
 * `admit`, `createPeer` and `authentication`. `requestRejection` and
 * `authorizeIndex` are absent — that absence is the whole bug.
 */
function modernConnection(peer) {
  return {
    rpc: {},
    fetch: {},
    browserPeer: peer,
    allowsRemoteAuthorities: false,
    createSharedFetchHandler: () => () => undefined,
    admit: () => ({ peer }),
    createPeer: () => ({ peer }),
    authentication: { register: () => () => undefined, authenticate: () => ({ peer }) },
  }
}

/** The 0.2.x contract: the guard asks the Host and answers a rejection itself. */
function legacyConnection(requestRejection) {
  return { requestRejection }
}

/**
 * Mount the Host half against a fake Context and return the route it
 * registered, plus a disposer that stops the scheduler's timer.
 */
function mount(connection) {
  let route
  const disposers = []
  const ctx = {
    get: (name) => (name === 'connection' ? connection : undefined),
    effect: (fn) => {
      const dispose = fn()
      disposers.push(dispose)
      return () => undefined
    },
    webServer: {
      register: (registered) => {
        route = registered
        return () => undefined
      },
    },
  }
  const home = mkdtempSync(join(tmpdir(), 'mnemon-sync-guard-'))
  apply(ctx, { dataRoot: join(home, 'data') })
  assert.ok(route, 'the Host half must register its HTTP route')
  return {
    route,
    dispose: () => {
      for (const dispose of disposers) if (typeof dispose === 'function') dispose()
    },
  }
}

function fakeResponse() {
  return {
    statusCode: 200,
    body: '',
    writeHead(status) {
      this.statusCode = status
    },
    end(body) {
      this.body = body === undefined || body === null ? '' : String(body)
    },
  }
}

/** Call the registered prefix handler the way the Host does for a status read. */
async function getStatus(route, peer) {
  const req = { method: 'GET', url: STATUS_PATH, headers: { host: '127.0.0.1' } }
  const res = fakeResponse()
  await route.handler(req, res, peer)
  return res
}

test('0.3 contract: an admitted request reaches the route instead of a 401', async (t) => {
  // Regression for the empty-bodied 401: on a Host whose connection has only
  // the new members, the guard used to fall through to `401` for every single
  // request, killing the whole sync tab.
  const peer = { principal: { kind: 'owner' }, signal: new AbortController().signal }
  const mounted = mount(modernConnection(peer))
  t.after(mounted.dispose)

  const res = await getStatus(mounted.route, peer)
  assert.equal(res.statusCode, 200, `expected the route to answer, body was ${JSON.stringify(res.body)}`)
  assert.ok(res.body.length > 0, 'a 200 must carry the JSON body the page reads')
  assert.equal(typeof JSON.parse(res.body).build, 'string', 'the status payload must come from this Host half')
})

test('0.3 contract: no admitted Peer still fails closed', async (t) => {
  // Defence in depth: if a Host with the new contract ever ran the handler
  // without admitting a Peer, the route must not become reachable.
  const peer = { principal: { kind: 'owner' }, signal: new AbortController().signal }
  const mounted = mount(modernConnection(peer))
  t.after(mounted.dispose)

  const res = await getStatus(mounted.route, undefined)
  assert.equal(res.statusCode, 401)
  assert.equal(res.body, '')
})

test('0.2.x contract: a request the Host admits is served', async (t) => {
  const mounted = mount(legacyConnection(() => undefined))
  t.after(mounted.dispose)

  const res = await getStatus(mounted.route)
  assert.equal(res.statusCode, 200)
  assert.equal(typeof JSON.parse(res.body).build, 'string')
})

test('0.2.x contract: a request the Host rejects never reaches the route', async (t) => {
  const mounted = mount(legacyConnection(() => 403))
  t.after(mounted.dispose)

  const res = await getStatus(mounted.route)
  assert.equal(res.statusCode, 403)
  assert.equal(res.body, '', 'the guard answers, the business handler must not run')
})

test('no connection service at all fails closed', async (t) => {
  const mounted = mount(undefined)
  t.after(mounted.dispose)

  const res = await getStatus(mounted.route)
  assert.equal(res.statusCode, 401)
  assert.equal(res.body, '')
})

test('the route declares the authentication policy the new contract expects', (t) => {
  // 0.3 resolves `auth` (defaulting to 'required') before the handler runs, so
  // declaring it keeps the plugin's intent explicit rather than borrowed from a
  // default. 0.2.x ignores the field when it stores the route.
  const mounted = mount(modernConnection({ principal: { kind: 'owner' } }))
  t.after(mounted.dispose)

  assert.equal(mounted.route.kind, 'prefix')
  assert.equal(mounted.route.auth, 'required')
})
