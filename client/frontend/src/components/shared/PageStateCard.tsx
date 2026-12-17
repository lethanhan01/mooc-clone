import { ButtonLink } from '@/components/ui/actions'
import { Card } from '@/components/ui/data-display'
import { Text } from '@/components/ui/typography'

export interface PageStateCardProps {
  message: string
  backTo?: string
  backLabel?: string
}

/** Thẻ trạng thái loading/empty dùng chung cho các trang cần tải dữ liệu từ máy chủ. */
export function PageStateCard({ message, backTo, backLabel = 'Quay lại' }: Readonly<PageStateCardProps>) {
  return (
    <Card as="section" className="space-y-3 rounded-xl border border-line-subtle bg-surface-card p-6 text-center shadow-none">
      <Text tone="muted">{message}</Text>
      {backTo ? (
        <ButtonLink to={backTo} variant="outline" size="sm" className="mt-2">
          {backLabel}
        </ButtonLink>
      ) : null}
    </Card>
  )
}
