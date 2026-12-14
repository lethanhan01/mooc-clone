import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { academicService } from '@/services/academic.service'
import type { CreateBankRequest, CreateQuestionRequest, UpdateBankRequest } from '@/types'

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
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateBankRequest) => academicService.createBank(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
    },
  })
}

export function useUpdateBankMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: UpdateBankRequest) => academicService.updateBank(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.academic.all })
    },
  })
}

export function useCloneBankMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => academicService.cloneBank(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
    },
  })
}

export function useDeleteBankMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => academicService.deleteBank(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.questions.all })
    },
  })
}

export function useUpdateSubjectMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ subjectId, name }: { subjectId: number; name: string }) =>
      academicService.updateSubject(subjectId, name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.academic.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
    },
  })
}

export function useImportBankQuestionsMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ bankId, questions }: { bankId: number; questions: CreateQuestionRequest[] }) =>
      academicService.importQuestionsToBank(bankId, questions),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.banks.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.questions.all })
    },
  })
}
