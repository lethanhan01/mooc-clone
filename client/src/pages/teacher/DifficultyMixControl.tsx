/**
 * @file DifficultyMixControl.tsx
 * @description Bộ điều khiển cơ cấu độ khó đề thi theo **số câu trực tiếp** (`0..totalQuestions`):
 * vòng tròn SVG mini (72px) + thanh cơ cấu 3 đoạn kéo 2 mốc (bước 1 câu) + 3 ô nhập số câu tự cân bằng
 * tổng đúng bằng `totalQuestions`, kèm báo lỗi đỏ ngay khi vượt tồn kho của ngân hàng câu hỏi.
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Input } from '@/components/ui/Input'
import { cn } from '@/utils/cn'
import {
  countsFromSplitHandles,
  rebalanceDifficultyCounts,
  type DifficultyCounts,
  type DifficultyKey,
} from './difficulty-mix.utils'

export interface DifficultyStock {
  easyCount?: number
  mediumCount?: number
  hardCount?: number
}

export interface DifficultyMixControlProps {
  counts: DifficultyCounts
  totalQuestions: number
  stock?: DifficultyStock
  onChange: (next: DifficultyCounts) => void
}

const DONUT_RADIUS = 28
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS

const TIERS: ReadonlyArray<{
  key: DifficultyKey
  label: string
  ariaLabel: string
  countKey: keyof DifficultyCounts
  dotClass: string
}> = [
  {
    key: 'easy',
    label: 'Dễ',
    ariaLabel: 'Số câu Dễ',
    countKey: 'easyCount',
    dotClass: 'bg-status-success-solid',
  },
  {
    key: 'medium',
    label: 'Trung bình',
    ariaLabel: 'Số câu Trung bình',
    countKey: 'mediumCount',
    dotClass: 'bg-status-warning-solid',
  },
  {
    key: 'hard',
    label: 'Khó',
    ariaLabel: 'Số câu Khó',
    countKey: 'hardCount',
    dotClass: 'bg-status-danger-solid',
  },
]

export function DifficultyMixControl({
  counts,
  totalQuestions,
  stock,
  onChange,
}: Readonly<DifficultyMixControlProps>) {
  const trackRef = useRef<HTMLDivElement>(null)
  const draggingHandleRef = useRef<1 | 2 | null>(null)
  // Chỉ giữ chuỗi rỗng tạm cho ô đang focus khi người dùng xóa hết chữ số để gõ lại
  const [emptyDraftField, setEmptyDraftField] = useState<DifficultyKey | null>(null)

  const safeTotal = Math.max(1, Math.min(64, Math.floor(Number.isFinite(totalQuestions) ? totalQuestions : 1) || 1))
  const h1 = counts.easyCount
  const h2 = counts.easyCount + counts.mediumCount
  // Khi cả 2 mốc chồng tại max (total/0/0), nâng mốc 1 lên trên để vẫn kéo ngược sang trái được
  const overlapAtMax = h1 === safeTotal && h2 === safeTotal

  const pctOf = (n: number) => (n / safeTotal) * 100
  const easyPct = pctOf(counts.easyCount)
  const medPct = pctOf(counts.mediumCount)
  const hardPct = pctOf(counts.hardCount)

  function updateHandleByClientX(handle: 1 | 2, clientX: number) {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const pos = Math.round(((clientX - rect.left) / rect.width) * safeTotal)
    if (handle === 1) {
      onChange(countsFromSplitHandles(Math.min(pos, h2), h2, safeTotal))
    } else {
      onChange(countsFromSplitHandles(h1, Math.max(pos, h1), safeTotal))
    }
  }

  function handlePointerDown(handle: 1 | 2, e: PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    draggingHandleRef.current = handle
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    setEmptyDraftField(null)
    updateHandleByClientX(handle, e.clientX)
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (draggingHandleRef.current === null) return
    updateHandleByClientX(draggingHandleRef.current, e.clientX)
  }

  function handlePointerUp() {
    draggingHandleRef.current = null
  }

  function handleSliderKeyDown(handle: 1 | 2, e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 5 : 1
    let nextPos: number | null = null
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      nextPos = (handle === 1 ? h1 : h2) - step
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      nextPos = (handle === 1 ? h1 : h2) + step
    } else if (e.key === 'Home') {
      nextPos = handle === 1 ? 0 : h1
    } else if (e.key === 'End') {
      nextPos = handle === 1 ? h2 : safeTotal
    }
    if (nextPos === null) return

    e.preventDefault()
    setEmptyDraftField(null)
    if (handle === 1) {
      onChange(countsFromSplitHandles(Math.min(Math.max(0, nextPos), h2), h2, safeTotal))
    } else {
      onChange(countsFromSplitHandles(h1, Math.max(h1, Math.min(safeTotal, nextPos)), safeTotal))
    }
  }

  const easyDash = ((counts.easyCount / safeTotal) * DONUT_CIRCUMFERENCE).toFixed(2)
  const medDash = ((counts.mediumCount / safeTotal) * DONUT_CIRCUMFERENCE).toFixed(2)
  const hardDash = ((counts.hardCount / safeTotal) * DONUT_CIRCUMFERENCE).toFixed(2)
  const medOffset = (-((counts.easyCount / safeTotal) * DONUT_CIRCUMFERENCE)).toFixed(2)
  const hardOffset = (-(((counts.easyCount + counts.mediumCount) / safeTotal) * DONUT_CIRCUMFERENCE)).toFixed(2)
  const circStr = DONUT_CIRCUMFERENCE.toFixed(2)

  return (
    <div
      role="group"
      aria-label="Cơ cấu độ khó đề thi"
      className="flex flex-col gap-4 rounded-xl border border-line-subtle bg-surface-card-inset p-4 sm:flex-row sm:items-center"
    >
      {/* Vòng tròn cơ cấu mini 72px */}
      <div className="relative mx-auto flex h-[72px] w-[72px] shrink-0 items-center justify-center sm:mx-0">
        <svg width="72" height="72" viewBox="0 0 72 72" className="-rotate-90" aria-hidden="true">
          <circle cx="36" cy="36" r={DONUT_RADIUS} fill="none" stroke="currentColor" strokeWidth="8" className="text-surface-sunken" />
          {counts.easyCount > 0 ? (
            <circle
              cx="36" cy="36" r={DONUT_RADIUS} fill="none" stroke="currentColor" strokeWidth="8"
              strokeDasharray={`${easyDash} ${circStr}`} strokeDashoffset="0"
              className="text-status-success-solid"
            />
          ) : null}
          {counts.mediumCount > 0 ? (
            <circle
              cx="36" cy="36" r={DONUT_RADIUS} fill="none" stroke="currentColor" strokeWidth="8"
              strokeDasharray={`${medDash} ${circStr}`} strokeDashoffset={medOffset}
              className="text-status-warning-solid"
            />
          ) : null}
          {counts.hardCount > 0 ? (
            <circle
              cx="36" cy="36" r={DONUT_RADIUS} fill="none" stroke="currentColor" strokeWidth="8"
              strokeDasharray={`${hardDash} ${circStr}`} strokeDashoffset={hardOffset}
              className="text-status-danger-solid"
            />
          ) : null}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none">
          <span className="text-sm font-bold tabular-nums text-fg-primary">{safeTotal}</span>
          <span className="mt-0.5 text-[10px] text-fg-muted">câu</span>
        </div>
      </div>

      {/* Thanh kéo 3 đoạn 2 mốc theo đúng tổng số câu [0..totalQuestions] + 3 ô nhập số câu */}
      <div className="min-w-0 flex-1 space-y-3.5">
        <div ref={trackRef} className="relative isolate flex h-5 w-full items-center select-none touch-none">
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-sunken">
            <div className="h-full bg-status-success-solid" style={{ width: `${easyPct}%` }} />
            <div className="h-full bg-status-warning-solid" style={{ width: `${medPct}%` }} />
            <div className="h-full bg-status-danger-solid" style={{ width: `${hardPct}%` }} />
          </div>

          <div
            role="slider"
            tabIndex={0}
            aria-label="Mốc chia Dễ và Trung bình"
            aria-valuemin={0}
            aria-valuemax={h2}
            aria-valuenow={h1}
            style={{ left: `${pctOf(h1)}%` }}
            onPointerDown={(e) => handlePointerDown(1, e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={(e) => handleSliderKeyDown(1, e)}
            className={cn(
              'absolute top-1/2 h-4.5 w-4.5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full border-2 border-fg-primary bg-surface-card shadow-xs outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring',
              overlapAtMax ? 'z-20' : 'z-10'
            )}
          />

          <div
            role="slider"
            tabIndex={0}
            aria-label="Mốc chia Trung bình và Khó"
            aria-valuemin={h1}
            aria-valuemax={safeTotal}
            aria-valuenow={h2}
            style={{ left: `${pctOf(h2)}%` }}
            onPointerDown={(e) => handlePointerDown(2, e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={(e) => handleSliderKeyDown(2, e)}
            className={cn(
              'absolute top-1/2 h-4.5 w-4.5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-full border-2 border-fg-primary bg-surface-card shadow-xs outline-hidden focus-visible:ring-2 focus-visible:ring-focus-ring',
              overlapAtMax ? 'z-10' : 'z-20'
            )}
          />
        </div>

        <div className="grid grid-cols-3 gap-3">
          {TIERS.map((tier) => {
            const reqCount = counts[tier.countKey]
            const avail = stock?.[tier.countKey]
            const isShort = typeof avail === 'number' && reqCount > avail
            const inputValue = emptyDraftField === tier.key ? '' : String(reqCount)

            const inputId = `difficulty-count-${tier.key}`
            return (
              <div key={tier.key} className="space-y-1">
                <label htmlFor={inputId} className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', tier.dotClass)} aria-hidden="true" />
                  <span className="truncate">{tier.label}</span>
                </label>
                <Input
                  id={inputId}
                  size="sm"
                  type="number"
                  min={0}
                  max={safeTotal}
                  step={1}
                  rightIcon="câu"
                  aria-label={tier.ariaLabel}
                  aria-describedby={undefined}
                  aria-invalid={isShort || undefined}
                  className={cn(isShort && 'border-status-danger-fg focus-visible:ring-status-danger-fg')}
                  value={inputValue}
                  onChange={(e) => {
                    const raw = e.target.value
                    if (raw === '') {
                      setEmptyDraftField(tier.key)
                      return
                    }
                    const parsed = Number(raw)
                    if (!Number.isFinite(parsed)) return
                    setEmptyDraftField(null)
                    onChange(rebalanceDifficultyCounts(counts, tier.key, parsed, safeTotal))
                  }}
                  onBlur={() => {
                    if (emptyDraftField === tier.key) {
                      setEmptyDraftField(null)
                      onChange(rebalanceDifficultyCounts(counts, tier.key, 0, safeTotal))
                    }
                  }}
                />
                <p
                  className={cn('text-xs tabular-nums', isShort ? 'font-semibold text-status-danger-fg' : 'text-fg-dim')}
                >
                  {typeof avail === 'number' ? `${reqCount} / ${avail} câu` : `${reqCount} / ${safeTotal} câu`}
                </p>
                {isShort ? (
                  <p role="alert" className="text-[11px] font-medium text-status-danger-fg">
                    Vượt quá {avail} câu có sẵn
                  </p>
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
