import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { studentAdminService, type StudentCsvRow } from '@/services/studentAdmin.service'

export function useStudentsListQuery() {
  return useQuery({
    queryKey: queryKeys.students.list(),
    queryFn: () => studentAdminService.listStudents(),
  })
}

export function useImportStudentsMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (students: StudentCsvRow[]) => studentAdminService.importStudents(students),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.students.all })
    },
  })
}

export function useDeleteStudentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (studentId: number) => studentAdminService.deleteStudent(studentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.students.all })
      void queryClient.invalidateQueries({ queryKey: queryKeys.rooms.all })
    },
  })
}
