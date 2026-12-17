import { gatewayClient, GATEWAY_OPCODES } from './gatewayClient'
import type { ImportStudentsResponse, StudentAccountDto } from '@/types'

export interface StudentCsvRow {
  username?: string
  fullName?: string
  displayName?: string
  email?: string
}

export const studentAdminService = {
  async listStudents(): Promise<StudentAccountDto[]> {
    return gatewayClient.request<StudentAccountDto[]>(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, {
      action: 'list',
    })
  },

  async importStudents(students: StudentCsvRow[]): Promise<ImportStudentsResponse> {
    return gatewayClient.request<ImportStudentsResponse>(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, {
      action: 'import',
      students,
    })
  },

  async deleteStudent(studentId: number): Promise<void> {
    await gatewayClient.request(GATEWAY_OPCODES.STUDENT_ADMIN_REQ, {
      action: 'delete',
      studentId,
    })
  },
}
