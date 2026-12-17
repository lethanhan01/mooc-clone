import { useState } from 'react'
import { Award, CheckCircle2, FileCheck2, TrendingUp } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { StatCard } from '@/components/ui/StatCard'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { Box, Flex, Grid, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import { useMyAttemptsQuery } from '@/api'
import { StudentHistoryCharts } from './StudentHistoryCharts'
import { StudentHistoryTable } from './StudentHistoryTable'
import { ALL_SUBJECTS_VALUE, buildChronologicalChartData } from './student-history.utils'

export default function StudentHistoryPage() {
  const [selectedSubject, setSelectedSubject] = useState<string>(ALL_SUBJECTS_VALUE)
  const isFiltered = selectedSubject !== ALL_SUBJECTS_VALUE
  const { data, isLoading, isError, refetch } = useMyAttemptsQuery(isFiltered ? selectedSubject : undefined)

  const attempts = data?.items ?? []
  const availableSubjects = data?.availableSubjects ?? []
  const subjectAverages = data?.subjectAverages ?? []
  const summary = data?.summary ?? { totalCount: 0, examCount: 0, practiceCount: 0, averageScore10: 0, highestScore10: 0, averageAccuracy: 0 }
  const subjectOptions = [{ value: ALL_SUBJECTS_VALUE, label: 'Tất cả các môn' }, ...availableSubjects.map((s) => ({ value: s, label: s }))]
  const chronologicalData = buildChronologicalChartData(attempts)

  return (
    <VStack as="section" gap={6}>
      <Flex as="header" direction="column" gap={4} className="md:flex-row md:items-end md:justify-between">
        <VStack gap={1}>
          <Heading level={1} size="lg">Lịch sử & Biểu đồ kết quả thi</Heading>
          <Text tone="muted" size="sm">Theo dõi điểm số các bài thi, luyện tập và phân tích tiến bộ theo từng môn học</Text>
        </VStack>
        <Box className="w-full md:w-80">
          <FormField id="history-subject-select" label="Chọn môn học">
            <Select id="history-subject-select" ariaLabel="Chọn môn học" value={selectedSubject} onValueChange={setSelectedSubject} clearable={false} options={subjectOptions} placeholder="Chọn môn học" />
          </FormField>
        </Box>
      </Flex>

      {isError ? (
        <Card as="section" className="border-status-danger-border bg-status-danger-bg">
          <Flex align="center" justify="between" wrap="wrap" gap={3}>
            <Text size="sm" className="font-medium text-status-danger-fg">Không thể tải dữ liệu lịch sử làm bài từ máy chủ.</Text>
            <Button size="sm" variant="outline" onClick={() => void refetch()}>Thử lại</Button>
          </Flex>
        </Card>
      ) : null}

      <Grid cols={1} smCols={2} lgCols={4} gap={4}>
        <StatCard icon={<FileCheck2 className="h-5 w-5" />} label="Số bài đã làm" value={summary.totalCount} hint={`${summary.examCount} bài thi · ${summary.practiceCount} luyện tập`} tone="info" />
        <StatCard icon={<TrendingUp className="h-5 w-5" />} label="Điểm trung bình" value={`${summary.averageScore10.toFixed(2)} / 10`} hint={isFiltered ? `Môn ${selectedSubject}` : 'Tính trên tất cả bài đã chấm'} tone="accent" />
        <StatCard icon={<Award className="h-5 w-5" />} label="Điểm cao nhất" value={`${summary.highestScore10.toFixed(2)} / 10`} hint="Thang điểm 10" tone="success" />
        <StatCard icon={<CheckCircle2 className="h-5 w-5" />} label="Tỷ lệ câu đúng" value={`${summary.averageAccuracy.toFixed(1)}%`} hint="Tổng câu đúng trên tổng câu đã làm" tone="warning" />
      </Grid>

      {!isLoading && (chronologicalData.length > 0 || subjectAverages.length > 0) ? (
        <StudentHistoryCharts chronologicalData={chronologicalData} subjectAverages={subjectAverages} selectedSubject={selectedSubject} onSelectSubject={setSelectedSubject} />
      ) : null}

      <StudentHistoryTable rows={attempts} selectedSubject={selectedSubject} isLoading={isLoading} onClearSubject={() => setSelectedSubject(ALL_SUBJECTS_VALUE)} />
    </VStack>
  )
}
