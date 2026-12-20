import { describe, expect, it, vi } from 'vitest'
import { DisplayMediaGate } from './displayMediaGate'

const sources = [{ id: 'screen:0:0' }, { id: 'window:1234:0' }]
const makeGate = (list = sources) => {
  const finder = vi.fn(async (id: string) => list.find((s) => s.id === id))
  return { gate: new DisplayMediaGate(finder), finder }
}

describe('DisplayMediaGate', () => {
  it('returns exactly the prepared source once, enumerating only once per operation', async () => {
    const { gate, finder } = makeGate()
    expect(await gate.prepare('window:1234:0')).toEqual({ ok: true })
    expect(await gate.consume()).toEqual({ id: 'window:1234:0' })
    expect(await gate.consume()).toBeNull()
    expect(finder).toHaveBeenCalledTimes(1)
    expect(gate.getLastTimings().consumeGetSourcesMs).toBe(0)
  })

  it('rejects malformed ids', async () => {
    const { gate } = makeGate()
    for (const bad of [42, '', 'window:', 'file:///etc', 'screen:0:0; rm', null]) {
      expect(await gate.prepare(bad)).toEqual({ ok: false, code: 'INVALID_SOURCE_ID' })
    }
    expect(await gate.consume()).toBeNull()
  })

  it('rejects ids that are not currently available and never falls back', async () => {
    const { gate } = makeGate()
    expect(await gate.prepare('window:9999:0')).toEqual({ ok: false, code: 'SOURCE_NOT_FOUND' })
    expect(await gate.consume()).toBeNull()
  })

  it('a failed prepare clears an earlier pending selection', async () => {
    const { gate } = makeGate()
    await gate.prepare('screen:0:0')
    await gate.prepare('window:9999:0')
    expect(await gate.consume()).toBeNull()
  })

  it('clear() drops the pending selection', async () => {
    const { gate } = makeGate()
    await gate.prepare('screen:0:0')
    gate.clear()
    expect(await gate.consume()).toBeNull()
  })
})
