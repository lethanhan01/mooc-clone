// @vitest-environment jsdom
/**
 * @file room-logs.utils.test.ts
 * @description Kiểm thử thuần cho quy đổi múi giờ UTC+7, ghép batch log mới lên đầu, lọc theo nhóm [ACTION]
 * (bao gồm nhóm Quản trị phòng thi của Teacher) và tách lọc theo đúng biên token `roomId=<id>`.
 */
import { describe, expect, it } from 'vitest'
import {
  extractRoomLogChunk,
  filterLogLines,
  formatLogLineToVnTime,
  matchLogLineGroup,
  matchLogLineRoom,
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

  it('returns already-VN lines and invalid lines safely without double shifting', () => {
    expect(
      formatLogLineToVnTime('[2026-12-22 15:15:30] [TAB_SWITCH] Nguyen Van A | 127.0.0.1 | roomId=42')
    ).toBe('[2026-12-22 15:15:30] [TAB_SWITCH] Nguyen Van A | 127.0.0.1 | roomId=42')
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

  it('combines group filter and case-insensitive text query and matches teacher room actions', () => {
    expect(filterLogLines(sampleLines, 'presence', 'tran')).toEqual([sampleLines[1], sampleLines[2]])
    expect(filterLogLines(sampleLines, 'all', '10.0.0.3')).toEqual([sampleLines[3]])
    expect(filterLogLines(sampleLines, 'all', '')).toBe(sampleLines)

    const teacherLines = [
      '[2026-12-22 14:55:00] [ROOM_CREATE] Quản trị hệ thống | 127.0.0.1 | roomId=42 name=Thi GK',
      '[2026-12-22 14:56:00] [ROOM_UPDATE] Quản trị hệ thống | 127.0.0.1 | roomId=42 duration=1800s',
      '[2026-12-22 14:57:00] [ROOM_ASSIGN] Quản trị hệ thống | 127.0.0.1 | roomId=42 assigned=10',
      '[2026-12-22 15:00:00] [ROOM_START] Hệ thống | 127.0.0.1 | roomId=42 by=SCHEDULE',
      '[2026-12-22 15:30:00] [ROOM_END] Quản trị hệ thống | 127.0.0.1 | roomId=42 reason=MANUAL',
    ]
    for (const line of teacherLines) {
      expect(matchLogLineGroup(line, 'teacher')).toBe(true)
    }
    expect(matchLogLineGroup(sampleLines[0], 'teacher')).toBe(false)
  })
})

describe('matchLogLineRoom & extractRoomLogChunk', () => {
  const mixedChunk = [
    '[2026-12-27T16:23:19.123+07:00] [INFO] [server] [SERVER_BOOT] userId=0 | 127.0.0.1 | port=8080',
    '[2026-12-27T16:23:20.001+07:00] [INFO] [ROOM_CREATE] userId=1 | 127.0.0.1:55776 | roomId=1 name="thi aws"',
    '[2026-12-27T16:23:25.002+07:00] [INFO] [ROOM_CREATE] userId=1 | 127.0.0.1:55776 | roomId=10 name="thi mang"',
    '[2026-12-27T16:24:00.050+07:00] [WARN] [TAB_SWITCH] userId=2 | 10.0.0.2:4001 | roomId=1 attemptId=5',
    '[2026-12-27T16:24:10.090+07:00] [WARN] [router] [REQ_FAIL] userId=2 seq=9 | 10.0.0.2:4001 | op=0x05 err="Denied"',
  ].join('\n')

  it('matches exact roomId token boundaries so roomId=1 does not match roomId=10', () => {
    expect(matchLogLineRoom(mixedChunk.split('\n')[0], 1)).toBe(false)
    expect(matchLogLineRoom(mixedChunk.split('\n')[1], 1)).toBe(true)
    expect(matchLogLineRoom(mixedChunk.split('\n')[2], 1)).toBe(false)
    expect(matchLogLineRoom(mixedChunk.split('\n')[2], 10)).toBe(true)
    expect(matchLogLineRoom(mixedChunk.split('\n')[3], 1)).toBe(true)
    expect(matchLogLineRoom(mixedChunk.split('\n')[4], 1)).toBe(false)
  })

  it('extracts only lines belonging to target roomId from mixed server.log chunk', () => {
    expect(extractRoomLogChunk(mixedChunk, 1)).toBe(
      [
        '[2026-12-27T16:23:20.001+07:00] [INFO] [ROOM_CREATE] userId=1 | 127.0.0.1:55776 | roomId=1 name="thi aws"',
        '[2026-12-27T16:24:00.050+07:00] [WARN] [TAB_SWITCH] userId=2 | 10.0.0.2:4001 | roomId=1 attemptId=5',
      ].join('\n')
    )
    expect(extractRoomLogChunk(mixedChunk, 999)).toBe('')
  })
})
