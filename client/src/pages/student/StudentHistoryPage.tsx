import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Flex, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import { useMyAttemptsQuery } from '@/api'
import { StudentHistoryTable } from './StudentHistoryTable'

export default function StudentHistoryPage() {
  const { data, isLoading, isError, refetch } = useMyAttemptsQuery()
  const attempts = data?.items ?? []

  return (
    <VStack as="section" gap={6}>
      <VStack as="header" gap={1}>
        <Heading level={1} size="lg">Lịch sử làm bài</Heading>
        <Text tone="muted" size="sm">Danh sách các bài thi và bài luyện tập đã thực hiện</Text>
      </VStack>

      {isError ? (
        <Card as="section" className="border-status-danger-border bg-status-danger-bg">
          <Flex align="center" justify="between" wrap="wrap" gap={3}>
            <Text size="sm" className="font-medium text-status-danger-fg">Không thể tải dữ liệu lịch sử làm bài từ máy chủ.</Text>
            <Button size="sm" variant="outline" onClick={() => void refetch()}>Thử lại</Button>
          </Flex>
        </Card>
      ) : null}

      <StudentHistoryTable rows={attempts} isLoading={isLoading} />
    </VStack>
  )
}
