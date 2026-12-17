import { gatewayClient, GATEWAY_OPCODES } from './gatewayClient'
import type {
  AcademicCatalogResponse,
  CreateBankRequest,
  CreateQuestionRequest,
  ImportQuestionsResponse,
  QuestionBankDto,
  UpdateBankRequest,
} from '@/types'

export const academicService = {
  async getCatalog(): Promise<AcademicCatalogResponse> {
    return gatewayClient.request<AcademicCatalogResponse>(GATEWAY_OPCODES.BANK_LIST_REQ, {
      type: 'semesters-subjects',
    })
  },

  async getBanks(subjectId?: number): Promise<QuestionBankDto[]> {
    return gatewayClient.request<QuestionBankDto[]>(GATEWAY_OPCODES.BANK_LIST_REQ, {
      ...(subjectId ? { subjectId } : {}),
    })
  },

  async getBankDetail(bankId: number | string): Promise<QuestionBankDto> {
    return gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_LIST_REQ, {
      bankId: Number(bankId),
    })
  },

  async createBank(payload: CreateBankRequest): Promise<QuestionBankDto> {
    return gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, {
      action: 'create-bank',
      ...payload,
    })
  },

  async updateBank(payload: UpdateBankRequest): Promise<QuestionBankDto> {
    return gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, {
      action: 'update-bank',
      ...payload,
    })
  },

  async cloneBank(id: number): Promise<QuestionBankDto> {
    return gatewayClient.request<QuestionBankDto>(GATEWAY_OPCODES.BANK_MUTATE_REQ, {
      action: 'clone-bank',
      id,
    })
  },

  async deleteBank(id: number): Promise<void> {
    await gatewayClient.request(GATEWAY_OPCODES.BANK_MUTATE_REQ, {
      action: 'delete-bank',
      id,
    })
  },

  async updateSubject(subjectId: number, name: string): Promise<void> {
    await gatewayClient.request(GATEWAY_OPCODES.BANK_MUTATE_REQ, {
      action: 'update-subject',
      subjectId,
      name,
    })
  },

  async importQuestionsToBank(
    bankId: number,
    questions: CreateQuestionRequest[]
  ): Promise<ImportQuestionsResponse> {
    return gatewayClient.request<ImportQuestionsResponse>(GATEWAY_OPCODES.BANK_MUTATE_REQ, {
      action: 'import-questions',
      bankId,
      questions,
    })
  },
}
