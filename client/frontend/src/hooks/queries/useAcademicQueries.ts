import { useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { academicService } from '@/services/academic.service'
import type { CreateBankRequest, CreateQuestionRequest, UpdateBankRequest } from '@/types'
import { useInvalidatingMutation } from './queryHelpers'

export function useAcademicCatalogQuery() {
  return useQuery({
    queryKey: queryKeys.academic.catalog(),
    queryFn: () => academicService.getCatalog(),
  })
}

export function useBanksListQuery(subjectId?: number) {
  return useQuery({
    queryKey: queryKeys.banks.list(subjectId ? { subjectId } : undefined),
    queryFn: () => academicService.getBanks(subjectId),
  })
}

export function useBankDetailQuery(bankId: number | string) {
  const numId = Number(bankId)
  return useQuery({
    queryKey: queryKeys.banks.detail(String(bankId)),
    queryFn: () => academicService.getBankDetail(bankId),
    enabled: Boolean(bankId) && Number.isFinite(numId) && numId > 0,
  })
}

export function useCreateBankMutation() {
  return useInvalidatingMutation((payload: CreateBankRequest) => academicService.createBank(payload), [queryKeys.banks.all])
}

export function useUpdateBankMutation() {
  return useInvalidatingMutation(
    (payload: UpdateBankRequest) => academicService.updateBank(payload),
    [queryKeys.banks.all, queryKeys.academic.all]
  )
}

export function useCloneBankMutation() {
  return useInvalidatingMutation((id: number) => academicService.cloneBank(id), [queryKeys.banks.all])
}

export function useDeleteBankMutation() {
  return useInvalidatingMutation((id: number) => academicService.deleteBank(id), [queryKeys.banks.all, queryKeys.questions.all])
}

export function useUpdateSubjectMutation() {
  return useInvalidatingMutation(
    ({ subjectId, name }: { subjectId: number; name: string }) => academicService.updateSubject(subjectId, name),
    [queryKeys.academic.all, queryKeys.banks.all]
  )
}

export function useImportBankQuestionsMutation() {
  return useInvalidatingMutation(
    ({ bankId, questions }: { bankId: number; questions: CreateQuestionRequest[] }) =>
      academicService.importQuestionsToBank(bankId, questions),
    [queryKeys.banks.all, queryKeys.questions.all]
  )
}
