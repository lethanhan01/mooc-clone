/**
 * @file difficulty-mix.utils.ts
 * @description Các hàm thuần xử lý tỷ lệ % và số lượng câu hỏi theo 3 mức độ khó (Dễ / Trung bình / Khó)
 * cho Form Tạo & Chỉnh sửa phòng thi.
 */

export type DifficultyKey = 'easy' | 'medium' | 'hard'

export interface DifficultyPercent {
  easy: number
  medium: number
  hard: number
}

export interface DifficultyCounts {
  easyCount: number
  mediumCount: number
  hardCount: number
}

/** Cơ cấu mặc định khi tạo phòng thi mới: 50% Dễ – 30% Trung bình – 20% Khó. */
export const DEFAULT_DIFFICULTY_PCT: DifficultyPercent = { easy: 50, medium: 30, hard: 20 }

function clampInt(value: number, min: number, max: number): number {
  const safe = Number.isFinite(value) ? Math.round(value) : min
  return Math.max(min, Math.min(max, safe))
}

/**
 * Chia tổng số nguyên `total` theo 3 trọng số bằng phương pháp Phần dư lớn nhất (Largest Remainder / Hamilton).
 * Đảm bảo kết quả luôn là 3 số nguyên không âm có tổng bằng đúng `total` (ưu tiên hòa: Dễ -> Trung bình -> Khó).
 */
function distributeByLargestRemainder(
  total: number,
  weights: readonly [number, number, number]
): [number, number, number] {
  const w0 = Math.max(0, Number.isFinite(weights[0]) ? weights[0] : 0)
  const w1 = Math.max(0, Number.isFinite(weights[1]) ? weights[1] : 0)
  const w2 = Math.max(0, Number.isFinite(weights[2]) ? weights[2] : 0)
  const weightSum = w0 + w1 + w2
  const normalized: [number, number, number] =
    weightSum > 0 ? [w0, w1, w2] : [DEFAULT_DIFFICULTY_PCT.easy, DEFAULT_DIFFICULTY_PCT.medium, DEFAULT_DIFFICULTY_PCT.hard]
  const denom = weightSum > 0 ? weightSum : 100

  const exact = normalized.map((w) => (total * w) / denom)
  const floors: [number, number, number] = [Math.floor(exact[0]), Math.floor(exact[1]), Math.floor(exact[2])]
  let remaining = total - (floors[0] + floors[1] + floors[2])

  const order = [0, 1, 2].sort((a, b) => {
    const diff = (exact[b] - floors[b]) - (exact[a] - floors[a])
    return Math.abs(diff) > 1e-12 ? diff : a - b
  })
  for (let i = 0; i < remaining; i++) {
    floors[order[i]] += 1
  }
  return floors
}

/**
 * Quy đổi tổng số câu mỗi đề (`[1, 64]`) và tỷ lệ `%` sang `{ easyCount, mediumCount, hardCount }`.
 */
export function splitByDifficultyPercent(total: number, pct: DifficultyPercent): DifficultyCounts {
  const safeTotal = Math.max(1, Math.min(64, Math.floor(Number.isFinite(total) ? total : 1) || 1))
  const [easyCount, mediumCount, hardCount] = distributeByLargestRemainder(safeTotal, [
    pct.easy,
    pct.medium,
    pct.hard,
  ])
  return { easyCount, mediumCount, hardCount }
}

/**
 * Suy ngược tỷ lệ `%` nguyên (tổng = 100) từ 3 số câu đã lưu trong SQLite khi mở màn hình Chỉnh sửa phòng.
 */
export function countsToDifficultyPercent(easy: number, medium: number, hard: number): DifficultyPercent {
  const safeE = Math.max(0, Number.isFinite(easy) ? easy : 0)
  const safeM = Math.max(0, Number.isFinite(medium) ? medium : 0)
  const safeH = Math.max(0, Number.isFinite(hard) ? hard : 0)
  if (safeE + safeM + safeH <= 0) return { ...DEFAULT_DIFFICULTY_PCT }
  const [e, m, h] = distributeByLargestRemainder(100, [safeE, safeM, safeH])
  return { easy: e, medium: m, hard: h }
}

/**
 * Cập nhật 1 mức `%` và tự động cân bằng phần chênh sang mức kế cận trước rồi mới tràn sang mức thứ 3
 * để tổng luôn giữ đúng `100` và không mức nào âm.
 */
export function rebalanceDifficultyPercent(
  current: DifficultyPercent,
  field: DifficultyKey,
  nextValue: number
): DifficultyPercent {
  const target = clampInt(nextValue, 0, 100)
  const delta = target - current[field]
  let { easy, medium, hard } = current

  if (field === 'easy') {
    easy = target
    medium -= delta
    if (medium < 0) {
      hard += medium
      medium = 0
    }
  } else if (field === 'medium') {
    medium = target
    hard -= delta
    if (hard < 0) {
      easy += hard
      hard = 0
    }
  } else {
    hard = target
    medium -= delta
    if (medium < 0) {
      easy += medium
      medium = 0
    }
  }

  return { easy: Math.max(0, easy), medium: Math.max(0, medium), hard: Math.max(0, hard) }
}

/**
 * Chuyển vị trí 2 mốc kéo trên thanh cơ cấu `[0..100]` (`handle1 <= handle2`) sang tỷ lệ `%` 3 mức.
 */
export function percentFromSplitHandles(handle1: number, handle2: number): DifficultyPercent {
  const h1 = clampInt(handle1, 0, 100)
  const h2 = Math.max(h1, clampInt(handle2, 0, 100))
  return { easy: h1, medium: h2 - h1, hard: 100 - h2 }
}

/**
 * Quy đổi tỷ lệ/trọng số hiện tại sang số câu nguyên có tổng đúng bằng `total` (`[1, 64]`).
 * Nếu tổng số câu gốc <= 0 thì dùng mặc định 50/30/20.
 */
export function rescaleDifficultyCounts(current: DifficultyCounts, nextTotal: number): DifficultyCounts {
  const safeTotal = Math.max(1, Math.min(64, Math.floor(Number.isFinite(nextTotal) ? nextTotal : 1) || 1))
  const [easyCount, mediumCount, hardCount] = distributeByLargestRemainder(safeTotal, [
    current.easyCount,
    current.mediumCount,
    current.hardCount,
  ])
  return { easyCount, mediumCount, hardCount }
}

/**
 * Cập nhật số câu của 1 mức độ khó trong `[0..total]` và tự cân bằng sang mức kế cận trước
 * rồi mới tràn sang mức thứ 3 để tổng luôn bằng đúng `total`.
 */
export function rebalanceDifficultyCounts(
  current: DifficultyCounts,
  field: DifficultyKey,
  nextValue: number,
  total: number
): DifficultyCounts {
  const safeTotal = Math.max(1, Math.min(64, Math.floor(Number.isFinite(total) ? total : 1) || 1))
  const target = clampInt(nextValue, 0, safeTotal)
  const fieldKey: keyof DifficultyCounts =
    field === 'easy' ? 'easyCount' : field === 'medium' ? 'mediumCount' : 'hardCount'
  const delta = target - current[fieldKey]
  let { easyCount, mediumCount, hardCount } = current

  if (field === 'easy') {
    easyCount = target
    mediumCount -= delta
    if (mediumCount < 0) {
      hardCount += mediumCount
      mediumCount = 0
    }
  } else if (field === 'medium') {
    mediumCount = target
    hardCount -= delta
    if (hardCount < 0) {
      easyCount += hardCount
      hardCount = 0
    }
  } else {
    hardCount = target
    mediumCount -= delta
    if (mediumCount < 0) {
      easyCount += mediumCount
      mediumCount = 0
    }
  }

  return {
    easyCount: Math.max(0, easyCount),
    mediumCount: Math.max(0, mediumCount),
    hardCount: Math.max(0, hardCount),
  }
}

/**
 * Chuyển vị trí 2 mốc kéo trên thanh cơ cấu `[0..total]` (`handle1 <= handle2`) sang số câu nguyên 3 mức.
 */
export function countsFromSplitHandles(handle1: number, handle2: number, total: number): DifficultyCounts {
  const safeTotal = Math.max(1, Math.min(64, Math.floor(Number.isFinite(total) ? total : 1) || 1))
  const h1 = clampInt(handle1, 0, safeTotal)
  const h2 = Math.max(h1, clampInt(handle2, 0, safeTotal))
  return { easyCount: h1, mediumCount: h2 - h1, hardCount: safeTotal - h2 }
}
