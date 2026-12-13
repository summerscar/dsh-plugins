/**
 * Dev self-check — the tabs-view strip (`.df-tabs`) keeps its compact height.
 * A regression back to the old 44px strip makes the sticky tab bar eat too much
 * vertical space on the board page, so pin the actual CSS declaration.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { clientSource } from './dev-v4-support.mjs'

const source = clientSource()

test('Dev-UI: df-tabs strip uses a 30px minimum height', () => {
  const rule = source.split('\n').find((line) => /\[data-dsh-factory-p4\]\[data-view="tabs"\] \.df-tabs\{/.test(line))
  assert.ok(rule, 'the tabs-view df-tabs rule exists')
  assert.match(rule, /min-height:30px/, 'df-tabs min-height is 30px')
  assert.doesNotMatch(rule, /min-height:44px/, 'the old 44px strip height is gone')
})
