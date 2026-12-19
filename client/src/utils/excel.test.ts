import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assertExcelFile,
  buildExcelBuffer,
  buildQuestionExportTable,
  parseQuestionExcelFile,
  parseQuestionExcelMatrix,
  parseQuestionExcelMatrixDetailed,
  parseStudentExcelFile,
  parseStudentExcelMatrix,
  readExcelMatrix,
} from './excel'
import type { QuestionResponse } from '@/types'

describe('excel utilities (.xlsx only, CSV forbidden)', () => {
  it('rejects CSV and non-xlsx files', async () => {
    const csvFile = new File(['username,fullName,email\n20236001,Le Van C,c@hust.edu.vn'], 'students.csv', {
      type: 'text/csv',
    })
    expect(() => assertExcelFile(csvFile)).toThrow(/Không chấp nhận file CSV/)
    await expect(parseStudentExcelFile(csvFile)).rejects.toThrow(/Không chấp nhận file CSV/)

    const txtFile = new File(['abc'], 'questions.txt', { type: 'text/plain' })
    await expect(parseQuestionExcelFile(txtFile, 1)).rejects.toThrow(/Excel \(\.xlsx\)/)

    const fakeXlsx = new File(['username,fullName,email\n2023,A,a@b.c'], 'disguised.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    await expect(parseStudentExcelFile(fakeXlsx)).rejects.toThrow(/không phải định dạng Excel \(\.xlsx\)/)
  })

  it('round-trips valid .xlsx student workbook via buildExcelBuffer + readExcelMatrix', async () => {
    const buf = await buildExcelBuffer(
      ['MSSV / Tên đăng nhập', 'Họ và tên', 'Email'],
      [
        ['20236001', 'Lê Văn C', 'c.lv236001@sis.hust.edu.vn'],
        ['20236002', 'Phạm Thị D', 'd.pt236002@sis.hust.edu.vn'],
      ]
    )
    const matrix = await readExcelMatrix(new Uint8Array(buf))
    const parsed = parseStudentExcelMatrix(matrix)
    expect(parsed).toEqual([
      { username: '20236001', fullName: 'Lê Văn C', email: 'c.lv236001@sis.hust.edu.vn' },
      { username: '20236002', fullName: 'Phạm Thị D', email: 'd.pt236002@sis.hust.edu.vn' },
    ])
  })

  it('round-trips valid .xlsx question workbook (SINGLE_CHOICE, MULTIPLE_CHOICE & Vietnamese difficulty)', async () => {
    const buf = await buildExcelBuffer(
      ['Nội dung câu hỏi', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D', 'Đáp án đúng', 'Độ khó', 'Chủ đề'],
      [
        ['HTTP dùng cổng nào?', '80', '21', '22', '53', 'A', 'EASY', 'Mạng máy tính'],
        ['Chọn hàm đồng bộ', 'pthread_create', 'pthread_mutex_lock', 'printf', 'strlen', 'A,B', 'Khó', 'C11'],
      ]
    )
    const matrix = await readExcelMatrix(buf)
    const parsed = parseQuestionExcelMatrix(matrix, 7)
    expect(parsed).toHaveLength(2)
    expect(parsed[0].questionType).toBe('SINGLE_CHOICE')
    expect(parsed[0].difficulty).toBe('EASY')
    expect(parsed[1].questionType).toBe('MULTIPLE_CHOICE')
    expect(parsed[1].difficulty).toBe('HARD')
    expect(parsed[1].options.filter((o) => o.isCorrect).map((o) => o.position)).toEqual([1, 2])
  })

  it('throws clear errors instead of auto-filling invalid student or question rows', () => {
    expect(() =>
      parseStudentExcelMatrix([
        ['MSSV', 'Họ và tên', 'Email'],
        ['SV001', 'Nguyễn Văn A', ''],
      ])
    ).toThrow(/Dòng 2/)

    expect(() =>
      parseStudentExcelMatrix([
        ['MSSV', 'Họ và tên', 'Email'],
        ['', 'Nguyễn Văn A', 'a@b.c'],
      ])
    ).toThrow(/Dòng 2/)

    expect(() =>
      parseQuestionExcelMatrix(
        [
          ['Nội dung', 'A', 'B', 'C', 'D', 'Đáp án', 'Độ khó', 'Chủ đề'],
          ['Câu thiếu phương án', 'Chỉ 1 đáp án', '', '', '', 'A', 'EASY', 'Toán'],
        ],
        1
      )
    ).toThrow(/ít nhất 2 phương án/)

    expect(() =>
      parseQuestionExcelMatrix(
        [
          ['Nội dung', 'A', 'B', 'C', 'D', 'Đáp án', 'Độ khó', 'Chủ đề'],
          ['Câu 1', '1', '2', '', '', '', 'EASY', 'Toán'],
        ],
        1
      )
    ).toThrow(/thiếu cột Đáp án đúng/)

    expect(() =>
      parseQuestionExcelMatrix(
        [
          ['Nội dung', 'A', 'B', 'C', 'D', 'Đáp án', 'Độ khó', 'Chủ đề'],
          ['Câu 1', '1', '2', '', '', 'A', 'SIEU_KHO', 'Toán'],
        ],
        1
      )
    ).toThrow(/độ khó không hợp lệ/)

    expect(() =>
      parseQuestionExcelMatrix(
        [
          ['Nội dung', 'A', 'B', 'C', 'D', 'Đáp án', 'Độ khó', 'Chủ đề'],
          ['Câu 1', '1', '2', '', '', 'A', 'EASY', ''],
        ],
        1
      )
    ).toThrow(/trống cột Chủ đề/)
  })

  it('collects all row errors across the entire file and detects answers pointing to empty cells', () => {
    const res = parseQuestionExcelMatrixDetailed(
      [
        ['Nội dung câu hỏi', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D', 'Đáp án đúng', 'Độ khó', 'Chủ đề'],
        ['Câu hợp lệ', 'A1', 'B1', '', '', 'A', 'EASY', 'Chủ đề 1'],
        ['Câu sai đáp án trống', 'A1', 'B1', '', '', 'C', 'EASY', 'Chủ đề 1'],
        ['Câu sai độ khó', 'A1', 'B1', 'C1', '', 'A', 'INVALID', ''],
      ],
      3
    )
    expect(res.questions).toHaveLength(1)
    expect(res.errors).toHaveLength(2)
    expect(res.errors[0].rowNumber).toBe(3)
    expect(res.errors[0].message).toMatch(/trỏ vào ô trống/)
    expect(res.errors[1].rowNumber).toBe(4)
    expect(res.errors[1].message).toMatch(/độ khó không hợp lệ/)
    expect(res.errors[1].message).toMatch(/trống cột Chủ đề/)
  })

  it('round-trips Export -> Import including 2-option, 4-option and 6-option (E, F) questions', async () => {
    const sampleQuestions: QuestionResponse[] = [
      {
        id: 1,
        bankId: 9,
        topic: 'TCP',
        difficulty: 'EASY',
        questionType: 'SINGLE_CHOICE',
        content: 'UDP có bắt tay 3 bước không?',
        status: 'ACTIVE',
        options: [
          { id: 11, content: 'Đúng', position: 1, isCorrect: false },
          { id: 12, content: 'Sai', position: 2, isCorrect: true },
        ],
      },
      {
        id: 2,
        bankId: 9,
        topic: 'HTTP',
        difficulty: 'HARD',
        questionType: 'MULTIPLE_CHOICE',
        content: 'Chọn các phương thức HTTP hợp lệ (6 phương án)',
        status: 'ACTIVE',
        options: [
          { id: 21, content: 'GET', position: 1, isCorrect: true },
          { id: 22, content: 'POST', position: 2, isCorrect: true },
          { id: 23, content: 'PING', position: 3, isCorrect: false },
          { id: 24, content: 'PUT', position: 4, isCorrect: false },
          { id: 25, content: 'DELETE', position: 5, isCorrect: true },
          { id: 26, content: 'FETCH', position: 6, isCorrect: false },
        ],
      },
    ]

    const { headers, rows } = buildQuestionExportTable(sampleQuestions)
    expect(headers).toEqual([
      'Nội dung câu hỏi',
      'Đáp án A',
      'Đáp án B',
      'Đáp án C',
      'Đáp án D',
      'Đáp án E',
      'Đáp án F',
      'Đáp án đúng',
      'Độ khó',
      'Chủ đề',
    ])

    const buf = await buildExcelBuffer(headers, rows)
    const matrix = await readExcelMatrix(new Uint8Array(buf))
    const parsed = parseQuestionExcelMatrixDetailed(matrix, 9)
    expect(parsed.errors).toEqual([])
    expect(parsed.questions).toHaveLength(2)
    expect(parsed.questions[0].options).toHaveLength(2)
    expect(parsed.questions[0].options[1].isCorrect).toBe(true)
    expect(parsed.questions[1].questionType).toBe('MULTIPLE_CHOICE')
    expect(parsed.questions[1].options).toHaveLength(6)
    expect(parsed.questions[1].options.filter((o) => o.isCorrect).map((o) => o.position)).toEqual([1, 2, 5])
  })

  it('validates the generated templates/mau-nhap-cau-hoi.xlsx file with 0 errors', async () => {
    const templatePath = path.resolve(__dirname, '..', '..', '..', 'templates', 'mau-nhap-cau-hoi.xlsx')
    const bytes = new Uint8Array(fs.readFileSync(templatePath))
    const matrix = await readExcelMatrix(bytes)
    const parsed = parseQuestionExcelMatrixDetailed(matrix, 1)
    expect(parsed.errors).toEqual([])
    expect(parsed.questions).toHaveLength(5)
  })
})
