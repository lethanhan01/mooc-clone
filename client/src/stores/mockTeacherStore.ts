import { create } from 'zustand'
import {
  MOCK_BANKS,
  MOCK_QUESTIONS,
  MOCK_ROOMS,
  MOCK_ROOM_LOGS,
  MOCK_SEMESTERS,
  MOCK_STUDENTS,
  MOCK_SUBJECTS,
  type Difficulty,
  type MockQuestion,
  type MockQuestionBank,
  type MockRoom,
  type MockStudentAccount,
  type QuestionType,
  type RoomMode,
} from '@/mocks/teacher-workflow.fixtures'

interface CreateBankInput {
  name: string
  subjectId: string
  description: string
  tags: string[]
}

interface CreateQuestionInput {
  bankId: string
  type: QuestionType
  content: string
  difficulty: Difficulty
  topic: string
  options: { content: string; isCorrect: boolean }[]
}

interface MockTeacherState {
  semesters: typeof MOCK_SEMESTERS
  selectedSemesterId: string
  subjects: typeof MOCK_SUBJECTS
  banks: MockQuestionBank[]
  questions: MockQuestion[]
  rooms: MockRoom[]
  students: MockStudentAccount[]
  roomLogs: typeof MOCK_ROOM_LOGS
  setSemester: (id: string) => void
  createBank: (input: CreateBankInput) => MockQuestionBank
  updateBank: (bankId: string, patch: { name?: string; subjectName?: string }) => void
  updateSubject: (subjectId: string, patch: { name: string }) => void
  cloneBank: (bankId: string) => MockQuestionBank | null
  addQuestion: (input: CreateQuestionInput) => MockQuestion
  updateQuestion: (questionId: string, input: Omit<CreateQuestionInput, 'bankId'>) => void
  deleteQuestion: (questionId: string) => void
  deleteBank: (bankId: string) => void
  importQuestionsCsv: (bankId: string, rows: { content: string; difficulty: Difficulty; topic: string; answer: string; options: string[] }[]) => number
  updateRoom: (roomId: string, patch: Partial<Omit<MockRoom, 'id' | 'assigneeIds'>>) => void
  deleteRoom: (roomId: string) => void
  assignQuestionBank: (roomId: string, bankId: string) => void
  removeStudent: (studentId: string) => void
  setRoomAssignees: (roomId: string, studentIds: string[]) => void
  importRoomAssignees: (
    roomId: string,
    rows: { username: string; fullName: string; email: string }[]
  ) => { assigned: number; created: number }
  assignStudentsToRoom: (roomId: string, studentIds: string[]) => void
  importStudents: (rows: Omit<MockStudentAccount, 'id' | 'mustChangePassword' | 'tempPassword'>[]) => MockStudentAccount[]
  createRoom: (input: Omit<MockRoom, 'id' | 'assigneeIds' | 'status'> & { status?: MockRoom['status'] }) => MockRoom
}

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`
}

export const useMockTeacherStore = create<MockTeacherState>((set, get) => ({
  semesters: MOCK_SEMESTERS,
  selectedSemesterId: MOCK_SEMESTERS.find((s) => s.current)?.id ?? MOCK_SEMESTERS[0].id,
  subjects: MOCK_SUBJECTS,
  banks: [...MOCK_BANKS],
  questions: [...MOCK_QUESTIONS],
  rooms: [...MOCK_ROOMS],
  students: [...MOCK_STUDENTS],
  roomLogs: [...MOCK_ROOM_LOGS],

  setSemester: (id) => set({ selectedSemesterId: id }),

  createBank: (input) => {
    const bank: MockQuestionBank = {
      id: uid('bank'),
      name: input.name,
      subjectId: input.subjectId,
      description: input.description,
      tags: input.tags,
      questionCount: 0,
      updatedAt: new Date().toISOString(),
    }
    set((s) => ({ banks: [bank, ...s.banks] }))
    return bank
  },

  updateBank: (bankId, patch) => {
    const nextName = patch.name?.trim()
    const nextSubjectName = patch.subjectName?.trim()
    if (!nextName && !nextSubjectName) return
    set((s) => ({
      banks: s.banks.map((bank) =>
        bank.id === bankId
          ? {
              ...bank,
              ...(nextName ? { name: nextName } : {}),
              ...(nextSubjectName ? { subjectName: nextSubjectName } : {}),
              updatedAt: new Date().toISOString(),
            }
          : bank
      ),
    }))
  },

  updateSubject: (subjectId, patch) => {
    const name = patch.name.trim()
    if (!name) return
    set((s) => ({
      subjects: s.subjects.map((subject) =>
        subject.id === subjectId ? { ...subject, name } : subject
      ),
    }))
  },

  cloneBank: (bankId) => {
    const source = get().banks.find((b) => b.id === bankId)
    if (!source) return null
    const newBankId = uid('bank')
    const clonedQuestions = get()
      .questions.filter((q) => q.bankId === bankId)
      .map((q) => ({
        ...q,
        id: uid('q'),
        bankId: newBankId,
        options: q.options.map((o) => ({ ...o, id: uid('opt') })),
      }))
    const bank: MockQuestionBank = {
      ...source,
      id: newBankId,
      name: `${source.name} (bản sao)`,
      questionCount: clonedQuestions.length,
      updatedAt: new Date().toISOString(),
    }
    set((s) => ({
      banks: [bank, ...s.banks],
      questions: [...clonedQuestions, ...s.questions],
    }))
    return bank
  },

  addQuestion: (input) => {
    const question: MockQuestion = {
      id: uid('q'),
      bankId: input.bankId,
      type: input.type,
      content: input.content,
      difficulty: input.difficulty,
      topic: input.topic,
      options: input.options.map((o, i) => ({
        id: uid('opt'),
        label: String.fromCodePoint(65 + i),
        content: o.content,
        isCorrect: o.isCorrect,
      })),
    }
    set((s) => ({
      questions: [question, ...s.questions],
      banks: s.banks.map((b) =>
        b.id === input.bankId
          ? { ...b, questionCount: b.questionCount + 1, updatedAt: new Date().toISOString() }
          : b
      ),
    }))
    return question
  },

  deleteQuestion: (questionId) => {
    const question = get().questions.find((item) => item.id === questionId)
    if (!question) return
    set((s) => ({
      questions: s.questions.filter((item) => item.id !== questionId),
      banks: s.banks.map((bank) =>
        bank.id === question.bankId
          ? { ...bank, questionCount: Math.max(0, bank.questionCount - 1), updatedAt: new Date().toISOString() }
          : bank
      ),
    }))
  },

  deleteBank: (bankId) => {
    set((s) => ({
      banks: s.banks.filter((bank) => bank.id !== bankId),
      questions: s.questions.filter((question) => question.bankId !== bankId),
      rooms: s.rooms.map((room) => (room.questionBankId === bankId ? { ...room, questionBankId: null } : room)),
    }))
  },

  updateQuestion: (questionId, input) => {
    set((s) => ({
      questions: s.questions.map((question) => {
        if (question.id !== questionId) return question
        return {
          ...question,
          type: input.type,
          content: input.content,
          difficulty: input.difficulty,
          topic: input.topic,
          options: input.options.map((option, index) => ({
            id: question.options[index]?.id ?? uid('opt'),
            label: input.type === 'FILL' ? 'Đáp án' : String.fromCodePoint(65 + index),
            content: option.content,
            isCorrect: option.isCorrect,
          })),
        }
      }),
    }))
  },

  importQuestionsCsv: (bankId, rows) => {
    const created = rows.map((row) => {
      const options = row.options.map((content, i) => ({
        id: uid('opt'),
        label: String.fromCodePoint(65 + i),
        content,
        isCorrect: content.trim() === row.answer.trim() || String.fromCodePoint(65 + i) === row.answer.trim().toUpperCase(),
      }))
      const question: MockQuestion = {
        id: uid('q'),
        bankId,
        type: 'SINGLE',
        content: row.content,
        difficulty: row.difficulty,
        topic: row.topic,
        options,
      }
      return question
    })
    set((s) => ({
      questions: [...created, ...s.questions],
      banks: s.banks.map((b) =>
        b.id === bankId
          ? { ...b, questionCount: b.questionCount + created.length, updatedAt: new Date().toISOString() }
          : b
      ),
    }))
    return created.length
  },

  deleteRoom: (roomId) => {
    set((s) => ({
      rooms: s.rooms.filter((room) => room.id !== roomId),
      roomLogs: s.roomLogs.filter((log) => log.roomId !== roomId),
    }))
  },

  updateRoom: (roomId, patch) => {
    set((s) => ({
      rooms: s.rooms.map((r) => (r.id === roomId ? { ...r, ...patch, id: r.id, assigneeIds: r.assigneeIds } : r)),
    }))
  },

  assignQuestionBank: (roomId, bankId) => {
    set((s) => ({
      rooms: s.rooms.map((r) => (r.id === roomId ? { ...r, questionBankId: bankId } : r)),
    }))
  },

  removeStudent: (studentId) => {
    set((s) => ({
      students: s.students.filter((stu) => stu.id !== studentId),
      rooms: s.rooms.map((r) => ({
        ...r,
        assigneeIds: r.assigneeIds.filter((id) => id !== studentId),
      })),
    }))
  },

  setRoomAssignees: (roomId, studentIds) => {
    set((s) => ({
      rooms: s.rooms.map((r) => (r.id === roomId ? { ...r, assigneeIds: [...new Set(studentIds)] } : r)),
    }))
  },

  importRoomAssignees: (roomId, rows) => {
    const state = get()
    const createdAccounts: MockStudentAccount[] = []
    const ids: string[] = []
    for (const row of rows) {
      const username = row.username.trim()
      const email = row.email.trim()
      if (!username && !email) continue
      const existing = state.students.find(
        (stu) =>
          (username && stu.username.toLowerCase() === username.toLowerCase()) ||
          (email && stu.email.toLowerCase() === email.toLowerCase())
      )
      if (existing) {
        ids.push(existing.id)
        continue
      }
      const account: MockStudentAccount = {
        id: uid('stu'),
        username: username || email.split('@')[0] || uid('sv'),
        fullName: row.fullName.trim() || username || email,
        email: email || `${username}@sis.hust.edu.vn`,
        tempPassword: `Temp@${Math.random().toString(36).slice(2, 8)}`,
        mustChangePassword: true,
      }
      createdAccounts.push(account)
      ids.push(account.id)
    }
    set((s) => ({
      students: [...createdAccounts, ...s.students],
      rooms: s.rooms.map((r) =>
        r.id === roomId ? { ...r, assigneeIds: [...new Set([...r.assigneeIds, ...ids])] } : r
      ),
    }))
    return { assigned: ids.length, created: createdAccounts.length }
  },

  assignStudentsToRoom: (roomId, studentIds) => {
    set((s) => ({
      rooms: s.rooms.map((r) =>
        r.id === roomId ? { ...r, assigneeIds: [...new Set([...r.assigneeIds, ...studentIds])] } : r
      ),
    }))
  },

  importStudents: (rows) => {
    const created = rows.map((row) => ({
      ...row,
      id: uid('stu'),
      tempPassword: `Temp@${Math.random().toString(36).slice(2, 8)}`,
      mustChangePassword: true,
    }))
    set((s) => ({ students: [...created, ...s.students] }))
    return created
  },

  createRoom: (input) => {
    const room: MockRoom = {
      ...input,
      id: uid('room'),
      status: input.status ?? 'DRAFT',
      assigneeIds: [],
    }
    set((s) => ({ rooms: [room, ...s.rooms] }))
    return room
  },
}))

export function selectSubjectsForSemester(semesterId: string) {
  return useMockTeacherStore.getState().subjects.filter((s) => s.semesterId === semesterId)
}

export type { RoomMode }
