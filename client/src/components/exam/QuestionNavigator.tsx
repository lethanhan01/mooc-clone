import { cn } from '@/utils/cn'

export interface QuestionNavigatorItem {
  id: number
  submitted: boolean
  flagged: boolean
}

export interface QuestionNavigatorProps {
  studentLabel?: string
  studentEmail?: string
  items: QuestionNavigatorItem[]
  onSelect: (questionId: number) => void
  className?: string
}

export function QuestionNavigator({
  studentLabel,
  studentEmail,
  items,
  onSelect,
  className,
}: Readonly<QuestionNavigatorProps>) {
  return (
    <aside
      aria-label="Bảng điều hướng câu hỏi"
      className={cn(
        'h-fit rounded-xl border border-line-subtle bg-surface-card p-4 shadow-card lg:sticky lg:top-20',
        className
      )}
    >
      {(studentLabel || studentEmail) ? (
        <div className="mb-4 text-center">
          {studentLabel ? (
            <p className="m-0 truncate text-sm font-semibold text-fg-primary">{studentLabel}</p>
          ) : null}
          {studentEmail ? (
            <p className="m-0 mt-0.5 break-all text-xs text-fg-muted">{studentEmail}</p>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-6 gap-1.5">
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            aria-label={`Câu ${index + 1}`}
            aria-pressed={item.submitted}
            data-flagged={item.flagged ? 'true' : 'false'}
            className={cn(
              'flex h-8 w-full cursor-pointer items-center justify-center rounded-[4px] border text-xs font-semibold transition-colors',
              item.submitted
                ? 'border-action-primary bg-action-primary text-white hover:bg-action-primary-hover'
                : 'border-line-default bg-white text-fg-primary hover:border-action-primary',
              item.flagged && 'border-amber-400 ring-2 ring-amber-400 ring-offset-1'
            )}
          >
            {index + 1}
          </button>
        ))}
      </div>
    </aside>
  )
}
