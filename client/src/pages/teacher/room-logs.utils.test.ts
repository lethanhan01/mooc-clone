/**
 * @file room-logs.utils.test.ts
 * @description Kiểm thử thuần cho quy đổi múi giờ UTC+7, ghép batch log mới lên đầu, và lọc theo nhóm [ACTION]/từ khóa.
 */
import { describe, expect, it } from 'vitest'
import {
  filterLogLines,
  formatLogLineToVnTime,
  matchLogLineGroup,
  prependNewLogChunk,
} from './room-logs.utils'

describe('formatLogLineToVnTime', () => {
  it('converts leading UTC ISO timestamp to Vietnam UTC+7 (including date rollover)', () => {
    expect(
      formatLogLineToVnTime('[2026-12-22T08:15:30Z] [TAB_SWITCH] Nguyen Van A | 127.0.0.1 | roomId=42')
    ).toBe('[2026-12-22 15:15:30] [TAB_SWITCH] Nguyen Van A | 127.0.0.1 | roomId=42')

    expect(
      formatLogLineToVnTime('[2026-12-22T20:30:05Z] [SUBMIT_EXAM] Tran B | 10.0.0.2 | ok=1')
    ).toBe('[2026-12-23 03:30:05] [SUBMIT_EXAM] Tran B | 10.0.0.2 | ok=1')
  })

  it('returns the original line safely when timestamp is invalid or missing brackets', () => {
    expect(formatLogLineToVnTime('[not-a-date] [TAB_SWITCH] A | 127.0.0.1 | -')).toBe(
      '[not-a-date] [TAB_SWITCH] A | 127.0.0.1 | -'
    )
    expect(formatLogLineToVnTime('plain line without timestamp')).toBe('plain line without timestamp')
  })
})

describe('prependNewLogChunk', () => {
  it('reverses ascending server batch to newest-first and prepends subsequent batches', () => {
    const batch1 = [
      '[2026-12-22T08:00:01Z] [JOIN_ROOM] SV1 | 10.0.0.1 | -',
      '[2026-12-22T08:00:02Z] [START_EXAM] SV1 | 10.0.0.1 | -',
      '[2026-12-22T08:00:03Z] [ANSWER_CHANGE] SV1 | 10.0.0.1 | q=1',
    ].join('\n')

    const afterFirst = prependNewLogChunk([], batch1)
    expect(afterFirst).toEqual([
      '[2026-12-22 15:00:03] [ANSWER_CHANGE] SV1 | 10.0.0.1 | q=1',
      '[2026-12-22 15:00:02] [START_EXAM] SV1 | 10.0.0.1 | -',
      '[2026-12-22 15:00:01] [JOIN_ROOM] SV1 | 10.0.0.1 | -',
    ])

    const batch2 = [
      '[2026-12-22T08:01:00Z] [TAB_SWITCH] SV1 | 10.0.0.1 | count=1',
      '[2026-12-22T08:02:00Z] [SUBMIT_EXAM] SV1 | 10.0.0.1 | -',
    ].join('\n')

    const afterSecond = prependNewLogChunk(afterFirst, batch2)
    expect(afterSecond).toEqual([
      '[2026-12-22 15:02:00] [SUBMIT_EXAM] SV1 | 10.0.0.1 | -',
      '[2026-12-22 15:01:00] [TAB_SWITCH] SV1 | 10.0.0.1 | count=1',
      ...afterFirst,
    ])
  })

  it('returns the exact same array reference when chunk is empty', () => {
    const existing = ['[2026-12-22 15:00:01] [JOIN_ROOM] SV1 | 10.0.0.1 | -']
    expect(prependNewLogChunk(existing, '')).toBe(existing)
    expect(prependNewLogChunk(existing, '   \n  ')).toBe(existing)
  })
})

describe('matchLogLineGroup & filterLogLines', () => {
  const sampleLines = [
    '[2026-12-22 15:05:00] [AUTO_ZERO] Pham E | 10.0.0.5 | reason=ABSENT_OR_LATE',
    '[2026-12-22 15:04:00] [ONLINE] Tran B | 10.0.0.2 | roomId=42',
    '[2026-12-22 15:03:00] [HEARTBEAT_TIMEOUT] Tran B | 10.0.0.2 | timeoutSec=35',
    '[2026-12-22 15:02:00] [TAB_SWITCH] Le C | 10.0.0.3 | attemptId=9',
    '[2026-12-22 15:01:00] [START_EXAM] Nguyen Online | 10.0.0.1 | roomId=42',
    '[2026-12-22 15:00:30] [ANSWER_CHANGE] Nguyen Online | 10.0.0.1 | q=3',
    '[2026-12-22 15:00:00] [JOIN_ROOM] Nguyen Online | 10.0.0.1 | -',
  ]

  it('matches exact [ACTION] tokens so student names like "Nguyen Online" do not false-match presence', () => {
    expect(matchLogLineGroup(sampleLines[1], 'presence')).toBe(true)
    expect(matchLogLineGroup(sampleLines[2], 'presence')).toBe(true)
    expect(matchLogLineGroup(sampleLines[4], 'presence')).toBe(false)
    expect(matchLogLineGroup(sampleLines[0], 'exam')).toBe(true)
    expect(matchLogLineGroup(sampleLines[4], 'exam')).toBe(true)
    expect(matchLogLineGroup(sampleLines[3], 'tab')).toBe(true)
    expect(matchLogLineGroup(sampleLines[5], 'answer')).toBe(true)
    expect(matchLogLineGroup(sampleLines[6], 'room')).toBe(true)
  })

  it('combines group filter and case-insensitive text query', () => {
    expect(filterLogLines(sampleLines, 'presence', 'tran')).toEqual([sampleLines[1], sampleLines[2]])
    expect(filterLogLines(sampleLines, 'all', '10.0.0.3')).toEqual([sampleLines[3]])
    expect(filterLogLines(sampleLines, 'all', '')).toBe(sampleLines)
  })
})
