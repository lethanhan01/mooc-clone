/**
 * @file room-monitor.utils.test.ts
 * @description Unit test Vitest cho các hàm thuần hợp nhất dữ liệu giám sát & kết quả phòng thi.
 */
import { describe, expect, it } from 'vitest'
import {
  buildCorrectCountBuckets,
  buildRoomResultsExcelRows,
  filterRoomMonitorRows,
  getRoomMonitorAction,
  mergeRoomMonitorRows,
  ROOM_RESULTS_EXCEL_HEADERS,
} from './room-monitor.utils'
import type { RoomMonitorRow, RoomResultRow } from '@/types'

describe('room-monitor.utils', () => {
  it('getRoomMonitorAction maps RUNNING/ENDED (including legacy) and hides WAITING/CANCELLED', () => {
    expect(getRoomMonitorAction('RUNNING')).toEqual({ label: 'Giám sát', variant: 'primary' })
    expect(getRoomMonitorAction('in_progress')).toEqual({ label: 'Giám sát', variant: 'primary' })
    expect(getRoomMonitorAction('ENDED')).toEqual({ label: 'Xem kết quả', variant: 'outline' })
    expect(getRoomMonitorAction('finished')).toEqual({ label: 'Xem kết quả', variant: 'outline' })
    expect(getRoomMonitorAction('WAITING')).toBeNull()
    expect(getRoomMonitorAction('waiting')).toBeNull()
    expect(getRoomMonitorAction('CANCELLED')).toBeNull()
    expect(getRoomMonitorAction('cancelled')).toBeNull()
    expect(getRoomMonitorAction(undefined)).toBeNull()
  })

  it('mergeRoomMonitorRows combines monitor and result fields by userId and falls back cleanly', () => {
    const monitorRows: RoomMonitorRow[] = [
      {
        userId: 10,
        username: 'sv01',
        displayName: 'Nguyen Van A',
        attemptStatus: 'SUBMITTED',
        answeredCount: 10,
        totalQuestions: 10,
        score10: 8.5,
        connectionStatus: 'ONLINE',
        lastSeenAt: '2026-12-22T07:00:00Z',
      },
      {
        userId: 11,
        username: 'sv02',
        displayName: 'Tran Thi B',
        attemptStatus: 'NOT_STARTED',
        answeredCount: 0,
        totalQuestions: 0,
        score10: 0,
        connectionStatus: '',
        lastSeenAt: null,
      },
    ]
    const resultRows: RoomResultRow[] = [
      {
        userId: 10,
        username: 'sv01',
        displayName: 'Nguyen Van A',
        email: 'a@hust.edu.vn',
        attemptId: 99,
        status: 'SUBMITTED',
        totalQuestions: 10,
        answeredCount: 10,
        correctCount: 8,
        wrongCount: 2,
        score10: 8.5,
        correctPercent: 80,
        submittedAt: '2026-12-22T07:05:00Z',
      },
      {
        userId: 12,
        username: 'sv03',
        displayName: 'Le Van C',
        email: 'c@hust.edu.vn',
        attemptId: 100,
        status: 'ABANDONED',
        totalQuestions: 10,
        answeredCount: 0,
        correctCount: 0,
        wrongCount: 0,
        score10: 0,
        correctPercent: 0,
        submittedAt: null,
      },
    ]

    const merged = mergeRoomMonitorRows(monitorRows, resultRows, undefined, 10)
    expect(merged).toHaveLength(3)
    expect(merged[0]).toMatchObject({
      userId: 10,
      attemptId: 99,
      email: 'a@hust.edu.vn',
      status: 'SUBMITTED',
      correctCount: 8,
      wrongCount: 2,
      connectionStatus: 'ONLINE',
      hasResultDetail: true,
    })
    expect(merged[1]).toMatchObject({
      userId: 11,
      attemptId: null,
      status: 'NOT_STARTED',
      totalQuestions: 10,
      hasResultDetail: false,
    })
    expect(merged[2]).toMatchObject({
      userId: 12,
      attemptId: 100,
      status: 'ABANDONED',
      hasResultDetail: true,
    })

    const waitingFallback = mergeRoomMonitorRows([], [], ['sv04'], 15)
    expect(waitingFallback).toHaveLength(1)
    expect(waitingFallback[0]).toMatchObject({
      username: 'sv04',
      status: 'WAITING',
      totalQuestions: 15,
      attemptId: null,
    })
  })

  it('filterRoomMonitorRows filters by status buckets and case-insensitive search', () => {
    const rows = mergeRoomMonitorRows(
      [],
      [
        {
          userId: 1,
          username: 'sv01',
          displayName: 'An Nguyen',
          email: 'an@hust.edu.vn',
          attemptId: 11,
          status: 'SUBMITTED',
          totalQuestions: 10,
          answeredCount: 10,
          correctCount: 9,
          wrongCount: 1,
          score10: 9,
          correctPercent: 90,
          submittedAt: '2026-12-22T07:00:00Z',
        },
        {
          userId: 2,
          username: 'sv02',
          displayName: 'Binh Tran',
          email: 'binh@hust.edu.vn',
          attemptId: 12,
          status: 'AUTO_SUBMITTED',
          totalQuestions: 10,
          answeredCount: 10,
          correctCount: 7,
          wrongCount: 3,
          score10: 7,
          correctPercent: 70,
          submittedAt: '2026-12-22T07:10:00Z',
        },
        {
          userId: 3,
          username: 'sv03',
          displayName: 'Cuong Le',
          email: 'cuong@hust.edu.vn',
          attemptId: null,
          status: 'ABANDONED',
          totalQuestions: 10,
          answeredCount: 0,
          correctCount: 0,
          wrongCount: 0,
          score10: 0,
          correctPercent: 0,
          submittedAt: null,
        },
      ],
      undefined,
      10
    )

    expect(filterRoomMonitorRows(rows, 'submitted', '')).toHaveLength(2)
    expect(filterRoomMonitorRows(rows, 'abandoned', '')).toHaveLength(1)
    expect(filterRoomMonitorRows(rows, 'submitted', '  BINH@HUST ')).toHaveLength(1)
    expect(filterRoomMonitorRows(rows, 'all', 'sv03')[0].username).toBe('sv03')
  })

  it('buildRoomResultsExcelRows preserves 11 columns and numeric score/percent types', () => {
    expect(ROOM_RESULTS_EXCEL_HEADERS).toHaveLength(11)
    const rows = mergeRoomMonitorRows(
      [],
      [
        {
          userId: 1,
          username: 'sv01',
          displayName: 'An',
          email: '',
          attemptId: 5,
          status: 'SUBMITTED',
          totalQuestions: 10,
          answeredCount: 10,
          correctCount: 8,
          wrongCount: 2,
          score10: 8.256,
          correctPercent: 80.04,
          submittedAt: null,
        },
      ],
      undefined,
      10
    )
    const excelRows = buildRoomResultsExcelRows(rows)
    expect(excelRows).toHaveLength(1)
    expect(excelRows[0]).toHaveLength(11)
    expect(excelRows[0][4]).toBe('Đã nộp')
    expect(excelRows[0][8]).toBe(8.26)
    expect(excelRows[0][9]).toBe(80)
    expect(excelRows[0][10]).toBe('')
  })

  it('buildCorrectCountBuckets groups graded attempts from 0 to totalQuestions and skips ungraded rows', () => {
    const rows = mergeRoomMonitorRows(
      [],
      [
        { userId: 1, username: 'sv1', displayName: 'A', email: '', attemptId: 1, status: 'ABANDONED', totalQuestions: 5, answeredCount: 0, correctCount: 0, wrongCount: 0, score10: 0, correctPercent: 0, submittedAt: null },
        { userId: 2, username: 'sv2', displayName: 'B', email: '', attemptId: 2, status: 'SUBMITTED', totalQuestions: 5, answeredCount: 5, correctCount: 2, wrongCount: 3, score10: 4, correctPercent: 40, submittedAt: null },
        { userId: 3, username: 'sv3', displayName: 'C', email: '', attemptId: 3, status: 'AUTO_SUBMITTED', totalQuestions: 5, answeredCount: 5, correctCount: 4, wrongCount: 1, score10: 8, correctPercent: 80, submittedAt: null },
        { userId: 4, username: 'sv4', displayName: 'D', email: '', attemptId: 4, status: 'SUBMITTED', totalQuestions: 5, answeredCount: 5, correctCount: 4, wrongCount: 1, score10: 8, correctPercent: 80, submittedAt: null },
        { userId: 5, username: 'sv5', displayName: 'E', email: '', attemptId: 5, status: 'SUBMITTED', totalQuestions: 5, answeredCount: 5, correctCount: 5, wrongCount: 0, score10: 10, correctPercent: 100, submittedAt: null },
        { userId: 6, username: 'sv6', displayName: 'F', email: '', attemptId: 6, status: 'IN_PROGRESS', totalQuestions: 5, answeredCount: 3, correctCount: 2, wrongCount: 1, score10: 0, correctPercent: 0, submittedAt: null },
        { userId: 7, username: 'sv7', displayName: 'G', email: '', attemptId: null, status: 'NOT_STARTED', totalQuestions: 5, answeredCount: 0, correctCount: 0, wrongCount: 0, score10: 0, correctPercent: 0, submittedAt: null },
      ],
      undefined,
      5
    )

    expect(buildCorrectCountBuckets(rows, 5)).toEqual([
      { label: '0', min: 0, max: 0, count: 1 },
      { label: '1', min: 1, max: 1, count: 0 },
      { label: '2', min: 2, max: 2, count: 1 },
      { label: '3', min: 3, max: 3, count: 0 },
      { label: '4', min: 4, max: 4, count: 2 },
      { label: '5', min: 5, max: 5, count: 1 },
    ])

    // Đề lớn (29 câu -> 30 giá trị 0..29) tự chia đều đúng 15 cột (mỗi cột 2 giá trị).
    const largeRows = mergeRoomMonitorRows(
      [],
      [
        { userId: 1, username: 'sv1', displayName: 'A', email: '', attemptId: 1, status: 'SUBMITTED', totalQuestions: 29, answeredCount: 29, correctCount: 0, wrongCount: 29, score10: 0, correctPercent: 0, submittedAt: null },
        { userId: 2, username: 'sv2', displayName: 'B', email: '', attemptId: 2, status: 'SUBMITTED', totalQuestions: 29, answeredCount: 29, correctCount: 29, wrongCount: 0, score10: 10, correctPercent: 100, submittedAt: null },
      ],
      undefined,
      29
    )
    const largeBuckets = buildCorrectCountBuckets(largeRows, 29)
    expect(largeBuckets).toHaveLength(15)
    expect(largeBuckets[0]).toEqual({ label: '0–1', min: 0, max: 1, count: 1 })
    expect(largeBuckets[14]).toEqual({ label: '28–29', min: 28, max: 29, count: 1 })
  })
})
