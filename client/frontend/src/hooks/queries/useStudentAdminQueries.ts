import { useQuery } from '@tanstack/react-query'
import { queryKeys } from '@/lib/query-keys'
import { studentAdminService, type StudentCsvRow } from '@/services/studentAdmin.service'
import { useInvalidatingMutation } from './queryHelpers'

export function useStudentsListQuery() {
  return useQuery({
    queryKey: queryKeys.students.list(),
    queryFn: () => studentAdminService.listStudents(),
  })
}

export function useImportStudentsMutation() {
  return useInvalidatingMutation(
    (students: StudentCsvRow[]) => studentAdminService.importStudents(students),
    [queryKeys.students.all]
  )
}

export function useDeleteStudentMutation() {
  return useInvalidatingMutation(
    (studentId: number) => studentAdminService.deleteStudent(studentId),
    [queryKeys.students.all, queryKeys.rooms.all]
  )
}
