/**
 * question.ts - Kiểu dữ liệu Ngân hàng câu hỏi, Học kỳ, Môn học đồng bộ với Server DTOs.
 */

export type DifficultyLevel = 'EASY' | 'MEDIUM' | 'HARD' | 'easy' | 'medium' | 'hard'
export type QuestionType =
  | 'SINGLE_CHOICE'
  | 'MULTIPLE_CHOICE'
  | 'TRUE_FALSE'
  | 'SINGLE'
  | 'MULTI'
  | 'FILL'
export type QuestionStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED'

export interface QuestionOptionResponse {
  id: number
  content: string
  position: number
  isCorrect?: boolean | null
}

export interface QuestionResponse {
  id: number
  bankId?: number | null
  topic: string
  difficulty: DifficultyLevel
  questionType: QuestionType
  content: string
  status: QuestionStatus
  options: QuestionOptionResponse[]
  createdAt?: string
}

export interface CreateQuestionOptionRequest {
  content: string
  position: number
  isCorrect: boolean
}

export interface CreateQuestionRequest {
  id?: number
  bankId?: number | null
  topic: string
  difficulty: DifficultyLevel
  questionType: QuestionType
  content: string
  options: CreateQuestionOptionRequest[]
}

export interface SemesterDto {
  id: number
  code: string
  label: string
  isCurrent: boolean
}

export interface SubjectDto {
  id: number
  code: string
  name: string
  semesterId: number
  department: string
}

export interface AcademicCatalogResponse {
  semesters: SemesterDto[]
  subjects: SubjectDto[]
}

export interface QuestionBankDto {
  id: number
  name: string
  subjectId: number
  subjectCode: string
  subjectName: string
  description: string
  tags: string[]
  updatedAt: string
  questionCount: number
  questions?: QuestionResponse[]
}

export interface CreateBankRequest {
  name: string
  subjectId: number
  description?: string
  tags?: string[] | string
}

export interface UpdateBankRequest {
  id: number
  name?: string
  subjectName?: string
  description?: string
  tags?: string[] | string
}

export interface ImportQuestionsResponse {
  importedCount: number
  skippedCount: number
}
