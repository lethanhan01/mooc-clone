/**
 * @file DifficultyMixControl.tsx
 * @description Bộ điều khiển tối giản để thiết lập tỷ lệ % cơ cấu độ khó đề thi (Dễ / Trung bình / Khó):
 * vòng tròn SVG mini (72px) + thanh cơ cấu 3 đoạn kéo 2 mốc + 3 ô nhập % tự cân bằng tổng 100%
 * kèm đối chiếu tồn kho mềm theo ngân hàng câu hỏi.
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Input } from '@/components/ui/Input'
import { cn } from '@/utils/cn'
import {
  percentFromSplitHandles,
  rebalanceDifficultyPercent,
  type DifficultyCounts,
  type DifficultyKey,
  type DifficultyPercent,
} from './difficulty-mix.utils'

export interface DifficultyStock {
  easyCount?: number
  mediumCount?: number
  hardCount?: number
}

export interface DifficultyMixControlProps {
  value: DifficultyPercent
  counts: DifficultyCounts
  totalQuestions: number
  stock?: DifficultyStock
  onChange: (next: DifficultyPercent) => void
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
    ariaLabel: 'Tỷ lệ câu Dễ',
    countKey: 'easyCount',
    dotClass: 'bg-status-success-solid',
  },
  {
    key: 'medium',
    label: 'Trung bình',
    ariaLabel: 'Tỷ lệ câu Trung bình',
    countKey: 'mediumCount',
    dotClass: 'bg-status-warning-solid',
  },
  {
    key: 'hard',
    label: 'Khó',
    ariaLabel: 'Tỷ lệ câu Khó',
    countKey: 'hardCount',
    dotClass: 'bg-status-danger-solid',
  },
]

export function DifficultyMixControl({
  value,
  counts,
  totalQuestions,
  stock,
  onChange,
}: Readonly<DifficultyMixControlProps>) {
  const trackRef = useRef<HTMLDivElement>(null)
  const draggingHandleRef = useRef<1 | 2 | null>(null)
  // Chỉ giữ chuỗi rỗng tạm cho ô đang focus khi người dùng xóa hết chữ số để gõ lại
  const [emptyDraftField, setEmptyDraftField] = useState<DifficultyKey | null>(null)

  const h1 = value.easy
  const h2 = value.easy + value.medium
  // Khi cả 2 mốc chồng tại 100% (100/0/0), nâng mốc 1 lên trên để vẫn kéo ngược sang trái được
  const overlapAtMax = h1 === 100 && h2 === 100

  function updateHandleByClientX(handle: 1 | 2, clientX: number) {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const pct = Math.round(((clientX - rect.left) / rect.width) * 100)
    if (handle === 1) {
      onChange(percentFromSplitHandles(Math.min(pct, h2), h2))
    } else {
      onChange(percentFromSplitHandles(h1, Math.max(pct, h1)))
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
      nextPos = handle === 1 ? h2 : 100
    }
    if (nextPos === null) return

    e.preventDefault()
    setEmptyDraftField(null)
    if (handle === 1) {
      onChange(percentFromSplitHandles(Math.min(Math.max(0, nextPos), h2), h2))
    } else {
      onChange(percentFromSplitHandles(h1, Math.max(h1, Math.min(100, nextPos))))
    }
  }

  const easyDash = ((value.easy / 100) * DONUT_CIRCUMFERENCE).toFixed(2)
  const medDash = ((value.medium / 100) * DONUT_CIRCUMFERENCE).toFixed(2)
  const hardDash = ((value.hard / 100) * DONUT_CIRCUMFERENCE).toFixed(2)
  const medOffset = (-((value.easy / 100) * DONUT_CIRCUMFERENCE)).toFixed(2)
  const hardOffset = (-(((value.easy + value.medium) / 100) * DONUT_CIRCUMFERENCE)).toFixed(2)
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
          {value.easy > 0 ? (
            <circle
              cx="36" cy="36" r={DONUT_RADIUS} fill="none" stroke="currentColor" strokeWidth="8"
              strokeDasharray={`${easyDash} ${circStr}`} strokeDashoffset="0"
              className="text-status-success-solid"
            />
          ) : null}
          {value.medium > 0 ? (
            <circle
              cx="36" cy="36" r={DONUT_RADIUS} fill="none" stroke="currentColor" strokeWidth="8"
              strokeDasharray={`${medDash} ${circStr}`} strokeDashoffset={medOffset}
              className="text-status-warning-solid"
            />
          ) : null}
          {value.hard > 0 ? (
            <circle
              cx="36" cy="36" r={DONUT_RADIUS} fill="none" stroke="currentColor" strokeWidth="8"
              strokeDasharray={`${hardDash} ${circStr}`} strokeDashoffset={hardOffset}
              className="text-status-danger-solid"
            />
          ) : null}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none">
          <span className="text-sm font-bold tabular-nums text-fg-primary">{totalQuestions}</span>
          <span className="mt-0.5 text-[10px] text-fg-muted">câu</span>
        </div>
      </div>

      {/* Thanh kéo 3 đoạn 2 mốc + 3 ô nhập % */}
      <div className="min-w-0 flex-1 space-y-3.5">
        <div ref={trackRef} className="relative isolate flex h-5 w-full items-center select-none touch-none">
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-sunken">
            <div className="h-full bg-status-success-solid" style={{ width: `${value.easy}%` }} />
            <div className="h-full bg-status-warning-solid" style={{ width: `${value.medium}%` }} />
            <div className="h-full bg-status-danger-solid" style={{ width: `${value.hard}%` }} />
          </div>

          <div
            role="slider"
            tabIndex={0}
            aria-label="Mốc chia Dễ và Trung bình"
            aria-valuemin={0}
            aria-valuemax={h2}
            aria-valuenow={h1}
            style={{ left: `${h1}%` }}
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
            aria-valuemax={100}
            aria-valuenow={h2}
            style={{ left: `${h2}%` }}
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
            const inputValue = emptyDraftField === tier.key ? '' : String(value[tier.key])

            const inputId = `difficulty-pct-${tier.key}`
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
                  max={100}
                  step={1}
                  rightIcon="%"
                  aria-label={tier.ariaLabel}
                  aria-describedby={undefined}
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
                    onChange(rebalanceDifficultyPercent(value, tier.key, parsed))
                  }}
                  onBlur={() => {
                    if (emptyDraftField === tier.key) {
                      setEmptyDraftField(null)
                      onChange(rebalanceDifficultyPercent(value, tier.key, 0))
                    }
                  }}
                />
                <p
                  className={cn('text-xs tabular-nums', isShort ? 'font-medium text-status-warning-fg' : 'text-fg-dim')}
                  title={
                    isShort
                      ? `Ngân hàng hiện có ${avail} câu mức ${tier.label}; khi phát đề server sẽ tự bốc bù ngẫu nhiên từ mức khác.`
                      : undefined
                  }
                >
                  {typeof avail === 'number' ? `${reqCount} / ${avail} câu` : `${reqCount} câu`}
                </p>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
