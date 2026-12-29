import { describe, expect, it } from 'vitest'
import { computeAdaptiveRoomPollingInterval } from './api'

describe('computeAdaptiveRoomPollingInterval', () => {
  it('returns default 20000ms for active room statuses', () => {
    expect(computeAdaptiveRoomPollingInterval('WAITING')).toBe(20000)
    expect(computeAdaptiveRoomPollingInterval('RUNNING')).toBe(20000)
    expect(computeAdaptiveRoomPollingInterval('in_progress')).toBe(20000)
  })

  it('returns custom intervalMs (5000ms) for active room statuses', () => {
    expect(computeAdaptiveRoomPollingInterval('WAITING', 5000)).toBe(5000)
    expect(computeAdaptiveRoomPollingInterval('RUNNING', 5000)).toBe(5000)
    expect(computeAdaptiveRoomPollingInterval('in_progress', 5000)).toBe(5000)
  })

  it('returns false for ended, cancelled, or unknown room statuses even with custom intervalMs', () => {
    expect(computeAdaptiveRoomPollingInterval('ENDED', 5000)).toBe(false)
    expect(computeAdaptiveRoomPollingInterval('CANCELLED', 5000)).toBe(false)
    expect(computeAdaptiveRoomPollingInterval('finished', 5000)).toBe(false)
    expect(computeAdaptiveRoomPollingInterval(null, 5000)).toBe(false)
    expect(computeAdaptiveRoomPollingInterval(undefined, 5000)).toBe(false)
  })
})
