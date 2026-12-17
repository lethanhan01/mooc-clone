import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Play, Plus, Trash2 } from 'lucide-react'
import { Card } from '@/components/ui/data-display'
import { Form, FormField, Input, Select, Textarea } from '@/components/ui/forms'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/actions'
import { Heading, Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { QuestionOptionsFieldset } from './question-banks/QuestionOptionsFieldset'
import {
  DIFFICULTY_OPTIONS,
  createOptionDrafts,
  toEditorDifficulty,
  toEditorQuestionType,
  toggleOptionCorrectState,
  type EditorDifficulty,
  type EditorQuestionType,
  type QuestionOptionDraft,
} from './question-banks/question-editor.utils'
import {
  useCreateQuestionMutation,
  useDeleteQuestionMutation,
  useQuestionsListQuery,
  useRoomDetailQuery,
  useStartRoomMutation,
} from '@/hooks/queries'
import type { QuestionResponse } from '@/types'
import { toast } from '@/lib/toast'

interface RoomQuestionDraft {
  id?: number
  content: string
  topic: string
  difficulty: EditorDifficulty
  type: EditorQuestionType
  autoPromotedMulti: boolean
  options: QuestionOptionDraft[]
}

function emptyDraft(topic = 'Mạng máy tính'): RoomQuestionDraft {
  return {
    content: '',
    topic,
    difficulty: 'EASY',
    type: 'SINGLE',
    autoPromotedMulti: false,
    options: createOptionDrafts(undefined, 'SINGLE'),
  }
}

function toDraft(q: QuestionResponse): RoomQuestionDraft {
  const type = toEditorQuestionType(q.questionType)
  return {
    id: q.id,
    content: q.content,
    topic: q.topic,
    difficulty: toEditorDifficulty(q.difficulty),
    type,
    autoPromotedMulti: false,
    options: createOptionDrafts(q.options, type),
  }
}

export default function TeacherRoomQuestionsPage() {
  const { roomId = '' } = useParams()
  const navigate = useNavigate()

  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId)
  const { data: allQuestions = [], isLoading: isQuestionsLoading } = useQuestionsListQuery()
  const createQuestionMutation = useCreateQuestionMutation()
  const deleteQuestionMutation = useDeleteQuestionMutation()
  const startRoomMutation = useStartRoomMutation()

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [draft, setDraft] = useState<RoomQuestionDraft | null>(null)
  const [deleteId, setDeleteId] = useState<number | null>(null)

  const roomTopic = room?.topic
  const questions = useMemo(() => {
    if (!roomTopic) return allQuestions
    const matching = allQuestions.filter((q) => q.topic.toLowerCase().includes(roomTopic.toLowerCase()))
    return matching.length > 0 ? matching : allQuestions
  }, [allQuestions, roomTopic])

  const selected = useMemo(() => {
    if (draft) return draft
    const found = selectedId ? questions.find((q) => q.id === selectedId) : questions[0]
    return found ? toDraft(found) : null
  }, [draft, questions, selectedId])

  if (isRoomLoading || isQuestionsLoading) {
    return <PageStateCard message="Đang tải dữ liệu phòng thi từ máy chủ..." />
  }

  if (!room) {
    return (
      <PageStateCard
        message={`Không tìm thấy phòng thi với mã ${roomId}`}
        backTo="/teacher/rooms"
        backLabel="Quay lại danh sách"
      />
    )
  }

  function patchDraft(patch: Partial<RoomQuestionDraft>) {
    setDraft((prev) => ({ ...(prev ?? selected ?? emptyDraft(room?.topic)), ...patch }))
  }

  async function handleSave() {
    if (!selected) return
    if (!selected.content.trim()) {
      toast.error('Vui lòng nhập nội dung câu hỏi')
      return
    }
    if (!selected.options.some((o) => o.content.trim() !== '')) {
      toast.error('Vui lòng nhập nội dung cho ít nhất một đáp án')
      return
    }
    if (!selected.options.some((o) => o.isCorrect)) {
      toast.error('Vui lòng chọn ít nhất một đáp án đúng')
      return
    }

    try {
      await createQuestionMutation.mutateAsync({
        bankId: room?.bankId ?? undefined,
        topic: selected.topic || room?.topic || 'Tổng hợp',
        difficulty: selected.difficulty,
        questionType: selected.type,
        content: selected.content.trim(),
        options: selected.options.map((o, i) => ({
          content: o.content.trim() || `Phương án ${i + 1}`,
          position: i + 1,
          isCorrect: o.isCorrect,
        })),
      })
      toast.success('Đã lưu câu hỏi mới vào ngân hàng câu hỏi')
      setDraft(null)
    } catch {
      toast.error('Không thể lưu câu hỏi vào cơ sở dữ liệu')
    }
  }

  async function handleStartRoom() {
    if (!room) return
    try {
      await startRoomMutation.mutateAsync(room.roomCode)
      toast.success('Đã mở phòng thi thành công')
      navigate(`/teacher/rooms/${room.roomCode}/monitor`)
    } catch {
      toast.error('Không thể mở phòng thi. Vui lòng kiểm tra quyền hạn.')
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Heading level={1} className="text-xl font-extrabold">
            Soạn đề & Quản lý câu hỏi · {room.roomCode}
          </Heading>
          <Text size="sm" tone="muted">
            {room.name} · Ngân hàng hiện có {questions.length} câu phù hợp
          </Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/teacher/rooms" variant="outline" size="sm" leftIcon={<ArrowLeft size={14} />}>
            Quay lại
          </ButtonLink>
          <Button
            type="button"
            size="sm"
            variant="primary"
            leftIcon={<Plus size={14} />}
            onClick={() => {
              setDraft(emptyDraft(room.topic))
              setSelectedId(null)
            }}
          >
            Thêm câu mới
          </Button>
          <Button type="button" size="sm" variant="secondary" leftIcon={<Play size={14} />} onClick={handleStartRoom}>
            Mở phòng thi
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
        <aside className="max-h-[70vh] space-y-2 overflow-y-auto" aria-label="Danh sách câu hỏi">
          {questions.map((q, i) => (
            <Button
              key={q.id}
              type="button"
              variant={selected?.id === q.id ? 'primary' : 'outline'}
              className="h-auto w-full justify-start whitespace-normal py-3 text-left"
              onClick={() => {
                setSelectedId(q.id)
                setDraft(null)
              }}
            >
              {i + 1}. {q.content.slice(0, 56)}
              {q.content.length > 56 ? '…' : ''}
            </Button>
          ))}
          {questions.length === 0 ? (
            <Text size="sm" tone="muted">
              Chưa có câu hỏi trong CSDL — hãy bấm Thêm câu mới.
            </Text>
          ) : null}
        </aside>

        <Card as="section" className="rounded-2xl border-line-subtle bg-surface p-5 shadow-card sm:p-6">
          {!selected ? (
            <Text tone="muted">Chọn hoặc thêm câu hỏi để cấu hình</Text>
          ) : (
            <Form onSubmit={handleSave} noValidate className="space-y-4">
              <FormField id="q-content" label="Nội dung câu hỏi trắc nghiệm" required>
                <Textarea id="q-content" rows={3} value={selected.content} onChange={(e) => patchDraft({ content: e.target.value })} />
              </FormField>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField id="q-topic" label="Chủ đề kiến thức">
                  <Input id="q-topic" value={selected.topic} onChange={(e) => patchDraft({ topic: e.target.value })} />
                </FormField>
                <FormField id="q-diff" label="Độ khó (EASY / MEDIUM / HARD)">
                  <Select
                    id="q-diff"
                    value={selected.difficulty}
                    options={DIFFICULTY_OPTIONS}
                    onValueChange={(value) => patchDraft({ difficulty: value as EditorDifficulty })}
                  />
                </FormField>
              </div>

              <QuestionOptionsFieldset
                idPrefix="room-q"
                type={selected.type}
                options={selected.options}
                onContentChange={(index, value) =>
                  patchDraft({ options: selected.options.map((o, i) => (i === index ? { ...o, content: value } : o)) })
                }
                onToggleCorrect={(index, checked) => {
                  const toggled = toggleOptionCorrectState({
                    options: selected.options,
                    index,
                    checked,
                    currentType: selected.type,
                    autoPromotedMulti: selected.autoPromotedMulti,
                  })
                  patchDraft({
                    options: toggled.options,
                    type: toggled.nextType,
                    autoPromotedMulti: toggled.nextAutoPromotedMulti,
                  })
                }}
              />

              <footer className="flex flex-wrap gap-2 pt-2">
                <SubmitButton loading={createQuestionMutation.isPending}>Lưu câu hỏi vào CSDL</SubmitButton>
                {selected.id ? (
                  <Button type="button" variant="danger" size="md" leftIcon={<Trash2 size={14} />} onClick={() => setDeleteId(selected.id!)}>
                    Xóa câu hỏi
                  </Button>
                ) : null}
              </footer>
            </Form>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={Boolean(deleteId)}
        onClose={() => setDeleteId(null)}
        title="Xóa câu hỏi khỏi cơ sở dữ liệu?"
        description="Thao tác này sẽ xóa vĩnh viễn câu hỏi khỏi ngân hàng đề thi."
        variant="danger"
        onConfirm={async () => {
          if (!deleteId) return
          try {
            await deleteQuestionMutation.mutateAsync(deleteId)
            toast.success('Đã xóa câu hỏi khỏi cơ sở dữ liệu')
            setDeleteId(null)
            setDraft(null)
            setSelectedId(null)
          } catch {
            toast.error('Không thể xóa câu hỏi')
          }
        }}
      />
    </div>
  )
}
