import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'

/** Wrapper React Query mutation tự động invalidate các query key sau khi thành công. */
export function useInvalidatingMutation<TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  invalidateKeys: QueryKey[],
  onSuccessExtra?: (data: TData, queryClient: ReturnType<typeof useQueryClient>) => void
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      for (const key of invalidateKeys) {
        void queryClient.invalidateQueries({ queryKey: key })
      }
      onSuccessExtra?.(data, queryClient)
    },
  })
}
