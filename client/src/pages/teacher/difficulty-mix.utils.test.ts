/**
 * @file difficulty-mix.utils.test.ts
 * @description Kiểm thử toán học phân bổ cơ cấu độ khó đề thi (Largest Remainder, cân bằng tổng 100%, suy ngược % và 2 mốc kéo).
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DIFFICULTY_PCT,
  countsFromSplitHandles,
  countsToDifficultyPercent,
  percentFromSplitHandles,
  rebalanceDifficultyCounts,
  rebalanceDifficultyPercent,
  rescaleDifficultyCounts,
  splitByDifficultyPercent,
} from './difficulty-mix.utils'

describe('difficulty-mix.utils', () => {
  it('uses 50/30/20 as the default difficulty mix', () => {
    expect(DEFAULT_DIFFICULTY_PCT).toEqual({ easy: 50, medium: 30, hard: 20 })
  })

  describe('splitByDifficultyPercent', () => {
    it('splits exact ratios cleanly for 10 and 64 questions', () => {
      expect(splitByDifficultyPercent(10, DEFAULT_DIFFICULTY_PCT)).toEqual({
        easyCount: 5,
        mediumCount: 3,
        hardCount: 2,
      })
      expect(splitByDifficultyPercent(64, DEFAULT_DIFFICULTY_PCT)).toEqual({
        easyCount: 32,
        mediumCount: 19,
        hardCount: 13,
      })
    })

    it('uses largest remainder so counts always sum to total on small counts', () => {
      // 6 * 50/30/20 = 3.0, 1.8, 1.2 -> phần dư lớn nhất (0.8) cộng cho Trung bình -> 3/2/1
      expect(splitByDifficultyPercent(6, DEFAULT_DIFFICULTY_PCT)).toEqual({
        easyCount: 3,
        mediumCount: 2,
        hardCount: 1,
      })
      // 1 * 50/30/20 = 0.5, 0.3, 0.2 -> 1/0/0
      expect(splitByDifficultyPercent(1, DEFAULT_DIFFICULTY_PCT)).toEqual({
        easyCount: 1,
        mediumCount: 0,
        hardCount: 0,
      })
    })

    it('handles single-tier 100% splits and clamps total to [1, 64]', () => {
      expect(splitByDifficultyPercent(10, { easy: 100, medium: 0, hard: 0 })).toEqual({
        easyCount: 10,
        mediumCount: 0,
        hardCount: 0,
      })
      const low = splitByDifficultyPercent(0, DEFAULT_DIFFICULTY_PCT)
      expect(low.easyCount + low.mediumCount + low.hardCount).toBe(1)
      const high = splitByDifficultyPercent(99, DEFAULT_DIFFICULTY_PCT)
      expect(high.easyCount + high.mediumCount + high.hardCount).toBe(64)
    })
  })

  describe('countsToDifficultyPercent', () => {
    it('derives percentages summing to 100 from saved counts', () => {
      expect(countsToDifficultyPercent(5, 3, 2)).toEqual({ easy: 50, medium: 30, hard: 20 })
      expect(countsToDifficultyPercent(3, 2, 1)).toEqual({ easy: 50, medium: 33, hard: 17 })
      expect(countsToDifficultyPercent(2, 2, 2)).toEqual({ easy: 34, medium: 33, hard: 33 })
    })

    it('falls back to 50/30/20 when all counts are zero', () => {
      expect(countsToDifficultyPercent(0, 0, 0)).toEqual(DEFAULT_DIFFICULTY_PCT)
    })
  })

  describe('rebalanceDifficultyPercent', () => {
    it('compensates adjacent tier first and overflows to third tier when needed', () => {
      expect(rebalanceDifficultyPercent(DEFAULT_DIFFICULTY_PCT, 'easy', 60)).toEqual({
        easy: 60,
        medium: 20,
        hard: 20,
      })
      expect(rebalanceDifficultyPercent(DEFAULT_DIFFICULTY_PCT, 'easy', 90)).toEqual({
        easy: 90,
        medium: 0,
        hard: 10,
      })
      expect(rebalanceDifficultyPercent(DEFAULT_DIFFICULTY_PCT, 'medium', 60)).toEqual({
        easy: 40,
        medium: 60,
        hard: 0,
      })
      expect(rebalanceDifficultyPercent(DEFAULT_DIFFICULTY_PCT, 'hard', 60)).toEqual({
        easy: 40,
        medium: 0,
        hard: 60,
      })
    })

    it('clamps out-of-range and NaN inputs while keeping total at 100', () => {
      expect(rebalanceDifficultyPercent(DEFAULT_DIFFICULTY_PCT, 'easy', -10)).toEqual({
        easy: 0,
        medium: 80,
        hard: 20,
      })
      expect(rebalanceDifficultyPercent(DEFAULT_DIFFICULTY_PCT, 'hard', 150)).toEqual({
        easy: 0,
        medium: 0,
        hard: 100,
      })
      expect(rebalanceDifficultyPercent(DEFAULT_DIFFICULTY_PCT, 'medium', Number.NaN)).toEqual({
        easy: 50,
        medium: 0,
        hard: 50,
      })
    })
  })

  describe('percentFromSplitHandles', () => {
    it('converts two split positions into percentages summing to 100', () => {
      expect(percentFromSplitHandles(50, 80)).toEqual({ easy: 50, medium: 30, hard: 20 })
      expect(percentFromSplitHandles(100, 100)).toEqual({ easy: 100, medium: 0, hard: 0 })
      expect(percentFromSplitHandles(0, 0)).toEqual({ easy: 0, medium: 0, hard: 100 })
    })

    it('clamps inverted or out-of-bounds handle positions', () => {
      expect(percentFromSplitHandles(70, 40)).toEqual({ easy: 70, medium: 0, hard: 30 })
      expect(percentFromSplitHandles(-5, 120)).toEqual({ easy: 0, medium: 100, hard: 0 })
    })
  })

  describe('count-based difficulty helpers', () => {
    it('rescales counts proportionally to a new total and falls back to 50/30/20 on zero', () => {
      expect(rescaleDifficultyCounts({ easyCount: 5, mediumCount: 3, hardCount: 2 }, 7)).toEqual({
        easyCount: 4,
        mediumCount: 2,
        hardCount: 1,
      })
      expect(rescaleDifficultyCounts({ easyCount: 0, mediumCount: 0, hardCount: 0 }, 10)).toEqual({
        easyCount: 5,
        mediumCount: 3,
        hardCount: 2,
      })
    })

    it('rebalances counts directly within [0..total]', () => {
      expect(rebalanceDifficultyCounts({ easyCount: 4, mediumCount: 2, hardCount: 1 }, 'easy', 6, 7)).toEqual({
        easyCount: 6,
        mediumCount: 0,
        hardCount: 1,
      })
      expect(rebalanceDifficultyCounts({ easyCount: 4, mediumCount: 2, hardCount: 1 }, 'easy', 10, 7)).toEqual({
        easyCount: 7,
        mediumCount: 0,
        hardCount: 0,
      })
      expect(rebalanceDifficultyCounts({ easyCount: 4, mediumCount: 2, hardCount: 1 }, 'hard', 5, 7)).toEqual({
        easyCount: 2,
        mediumCount: 0,
        hardCount: 5,
      })
    })

    it('maps split handle positions within [0..total] directly to integer question counts', () => {
      expect(countsFromSplitHandles(3, 5, 7)).toEqual({ easyCount: 3, mediumCount: 2, hardCount: 2 })
      expect(countsFromSplitHandles(7, 7, 7)).toEqual({ easyCount: 7, mediumCount: 0, hardCount: 0 })
      expect(countsFromSplitHandles(6, 2, 7)).toEqual({ easyCount: 6, mediumCount: 0, hardCount: 1 })
    })
  })
})
