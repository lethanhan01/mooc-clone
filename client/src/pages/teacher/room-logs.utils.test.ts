// @vitest-environment jsdom
/**
 * @file room-logs.utils.test.ts
 * @description Kiểm thử thuần cho quy đổi múi giờ UTC+7, ghép batch log mới lên đầu, lọc theo nhóm [ACTION]
 * (bao gồm nhóm Quản trị phòng thi của Teacher) và lưu đồng bộ tệp log Teacher không trùng dòng.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  beginTeacherRoomSnapshot,
  buildTeacherRoomLogKey,
  commitTeacherRoomSnapshot,
  filterLogLines,
  formatLogLineToVnTime,
  matchLogLineGroup,
  persistTeacherRoomLogChunk,
  prependNewLogChunk,
  resetTeacherRoomLogSyncState,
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

describe('persistTeacherRoomLogChunk', () => {
  afterEach(() => {
    localStorage.clear()
    resetTeacherRoomLogSyncState()
    delete window.gatewayApi
    vi.restoreAllMocks()
  })

  it('builds valid teacher room log keys and rejects invalid roomIds', () => {
    expect(buildTeacherRoomLogKey(42)).toBe('room-42')
    expect(buildTeacherRoomLogKey(0)).toBeNull()
    expect(buildTeacherRoomLogKey(-1)).toBeNull()
    expect(buildTeacherRoomLogKey(undefined)).toBeNull()
  })

  it('writes cleanly on initial sync (replaceFile=true) and appends incremental chunks via role-log IPC', () => {
    const writeRoleLog = vi.fn(() => true)
    const appendRoleLog = vi.fn(() => true)
    window.gatewayApi = {
      isDesktop: true,
      request: vi.fn(),
      onPush: vi.fn(() => () => {}),
      readSessionFile: vi.fn(() => null),
      writeSessionFile: vi.fn(() => true),
      deleteSessionFile: vi.fn(() => true),
      writeRoleLog,
      appendRoleLog,
      readRoleLog: vi.fn(() => null),
    }

    const chunk1 = '[2026-12-22T08:00:00Z] [ROOM_CREATE] Admin | 127.0.0.1 | roomId=42'
    const chunk2 = '[2026-12-22T08:01:00Z] [START_EXAM] SV1 | 10.0.0.1 | roomId=42'
    expect(persistTeacherRoomLogChunk(42, chunk1, true, 65)).toBe(true)
    expect(persistTeacherRoomLogChunk(42, chunk2, false, 128)).toBe(true)
    // Bỏ qua append lặp có offset <= lastWrittenOffset (chống race giữa snapshot nền và panel)
    expect(persistTeacherRoomLogChunk(42, chunk2, false, 128)).toBe(false)

    expect(writeRoleLog).toHaveBeenCalledWith('teacher', 'room-42', chunk1)
    expect(appendRoleLog).toHaveBeenCalledTimes(1)
    expect(appendRoleLog).toHaveBeenCalledWith('teacher', 'room-42', chunk2)
  })

  it('drops stale concurrent snapshots and prevents panel append from duplicating committed snapshot lines', () => {
    const writeRoleLog = vi.fn(() => true)
    const appendRoleLog = vi.fn(() => true)
    window.gatewayApi = {
      isDesktop: true,
      request: vi.fn(),
      onPush: vi.fn(() => () => {}),
      readSessionFile: vi.fn(() => null),
      writeSessionFile: vi.fn(() => true),
      deleteSessionFile: vi.fn(() => true),
      writeRoleLog,
      appendRoleLog,
      readRoleLog: vi.fn(() => null),
    }

    const genOld = beginTeacherRoomSnapshot(55)
    const genNew = beginTeacherRoomSnapshot(55)
    // Snapshot cũ hoàn tất muộn bị loại bỏ, không ghi đè dữ liệu mới
    expect(commitTeacherRoomSnapshot(55, genOld, '[2026-12-22T08:00:00Z] [ROOM_UPDATE] A | 127.0.0.1 | old', 60)).toBe(false)
    expect(
      commitTeacherRoomSnapshot(
        55,
        genNew,
        '[2026-12-22T08:00:00Z] [ROOM_UPDATE] A | 127.0.0.1 | old\n[2026-12-22T08:01:00Z] [ROOM_END] A | 127.0.0.1 | manual',
        130
      )
    ).toBe(true)
    expect(writeRoleLog).toHaveBeenCalledTimes(1)
    // Panel kéo trùng delta tới offset 130 bị bỏ qua, không nhân đôi dòng [ROOM_END]
    expect(persistTeacherRoomLogChunk(55, '[2026-12-22T08:01:00Z] [ROOM_END] A | 127.0.0.1 | manual', false, 130)).toBe(false)
    expect(appendRoleLog).not.toHaveBeenCalled()
  })
})
