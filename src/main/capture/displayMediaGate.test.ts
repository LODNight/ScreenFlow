import { describe, expect, it } from 'vitest'
import { DisplayMediaGate } from './displayMediaGate'

const sources = [{ id: 'screen:0:0' }, { id: 'window:1234:0' }]
const makeGate = (list = sources) => new DisplayMediaGate(async (id: string) => list.find((s) => s.id === id))

describe('DisplayMediaGate', () => {
  it('returns exactly the prepared source, once', async () => {
    const gate = makeGate()
    expect(await gate.prepare('window:1234:0')).toEqual({ ok: true })
    expect(await gate.consume()).toEqual({ id: 'window:1234:0' })
    expect(await gate.consume()).toBeNull()
  })

  it('rejects malformed ids', async () => {
    const gate = makeGate()
    for (const bad of [42, '', 'window:', 'file:///etc', 'screen:0:0; rm', null]) {
      expect(await gate.prepare(bad)).toEqual({ ok: false, code: 'INVALID_SOURCE_ID' })
    }
    expect(await gate.consume()).toBeNull()
  })

  it('rejects ids that are not currently available', async () => {
    const gate = makeGate()
    expect(await gate.prepare('window:9999:0')).toEqual({ ok: false, code: 'SOURCE_NOT_FOUND' })
    expect(await gate.consume()).toBeNull()
  })

  it('does not fall back when the prepared source disappears before capture', async () => {
    const list = [...sources]
    const gate = makeGate(list)
    await gate.prepare('window:1234:0')
    list.splice(1, 1)
    expect(await gate.consume()).toBeNull()
  })

  it('a failed prepare clears an earlier pending selection', async () => {
    const gate = makeGate()
    await gate.prepare('screen:0:0')
    await gate.prepare('window:9999:0')
    expect(await gate.consume()).toBeNull()
  })

  it('clear() drops the pending selection', async () => {
    const gate = makeGate()
    await gate.prepare('screen:0:0')
    gate.clear()
    expect(await gate.consume()).toBeNull()
  })
})
