/**
 * @file utils/excel.test.ts
 * @description Bộ kiểm thử đơn vị (Vitest) xác minh toàn bộ tiện ích xử lý Excel trong `utils/excel.ts`.
 *
 * Các kịch bản được bảo vệ bởi test suite:
 * 1. Chặn tuyệt đối file `.csv`, file `.txt`, và file văn bản giả mạo đuôi `.xlsx`.
 * 2. Round-trip ghi -> đọc (`buildExcelBuffer` -> `readExcelMatrix`) đối với danh sách sinh viên.
 * 3. Round-trip câu hỏi gồm cả `SINGLE_CHOICE`, `MULTIPLE_CHOICE` và nhãn độ khó tiếng Việt (`Khó`).
 * 4. Báo lỗi rõ ràng thay vì tự điền dữ liệu rác khi thiếu MSSV/email, ít hơn 2 phương án, thiếu đáp án, sai độ khó hoặc trống chủ đề.
 * 5. Thu thập ĐẦY ĐỦ tất cả lỗi trên nhiều dòng và phát hiện đáp án đúng trỏ vào ô trống.
 * 6. Round-trip Export -> Import gồm cả câu hỏi 2 phương án và 6 phương án (`A..F`).
 * 7. Kiểm tra đồng bộ Single Source of Truth `EXCEL_TEMPLATES` với cả 3 file mẫu thật trong `templates/`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EXCEL_TEMPLATES,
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
  // Kiểm thử lớp phòng thủ đầu vào: chặn CSV, TXT và file đổi đuôi giả mạo `.xlsx`
  it('rejects CSV and non-xlsx files', async () => {
    const csvFile = new File(['username,fullName,email\n20236001,Le Van C,c@hust.edu.vn'], 'students.csv', {
      type: 'text/csv',
    })
    expect(() => assertExcelFile(csvFile)).toThrow(/Không chấp nhận file CSV/)
    await expect(parseStudentExcelFile(csvFile)).rejects.toThrow(/Không chấp nhận file CSV/)

    const txtFile = new File(['abc'], 'questions.txt', { type: 'text/plain' })
    await expect(parseQuestionExcelFile(txtFile, 1)).rejects.toThrow(/Excel \(\.xlsx\)/)

    // File chứa text thuần CSV nhưng cố tình đặt tên `.xlsx` và MIME type của Excel thật
    const fakeXlsx = new File(['username,fullName,email\n2023,A,a@b.c'], 'disguised.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    await expect(parseStudentExcelFile(fakeXlsx)).rejects.toThrow(/không phải định dạng Excel \(\.xlsx\)/)
  })

  // Kiểm thử chu trình ghi buffer rồi đọc ngược lại đối với bảng sinh viên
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

  // Kiểm thử phân loại tự động SINGLE_CHOICE / MULTIPLE_CHOICE và chuẩn hóa độ khó tiếng Việt ("Khó" -> "HARD")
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

  // Kiểm thử các ràng buộc validate nghiêm ngặt: thiếu email, thiếu MSSV, <2 phương án, thiếu đáp án, độ khó lạ, trống chủ đề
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

  // Kiểm thử chế độ parse chi tiết: không dừng ở lỗi đầu tiên mà gom tất cả dòng lỗi kèm kiểm tra ô đáp án rỗng
  it('collects all row errors across the entire file and detects answers pointing to empty cells', () => {
    const res = parseQuestionExcelMatrixDetailed(
      [
        ['Nội dung câu hỏi', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D', 'Đáp án đúng', 'Độ khó', 'Chủ đề'],
        ['Câu hợp lệ', 'A1', 'B1', '', '', 'A', 'EASY', 'Chủ đề 1'],
        // Dòng 3: chỉ có A và B, nhưng đáp án đúng ghi 'C' (ô C trống)
        ['Câu sai đáp án trống', 'A1', 'B1', '', '', 'C', 'EASY', 'Chủ đề 1'],
        // Dòng 4: vi phạm đồng thời 2 lỗi (độ khó sai + trống chủ đề)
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

  // Kiểm thử tương thích ngược Export -> Import với số lượng phương án mở rộng (câu 2 phương án và câu 6 phương án A..F)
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

    // Header phải tự động mở rộng đến 'Đáp án F' do câu hỏi số 2 có 6 phương án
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

  // Kiểm thử Single Source of Truth `EXCEL_TEMPLATES` trong mã nguồn
  it('defines valid, non-colliding EXCEL_TEMPLATES presets for students, roomAssign and questions', () => {
    const seededUsernames = new Set([
      'admin',
      'teacher_le',
      'teacher',
      'student_alice',
      'student_bob',
      '20235760',
      '20235761',
    ])

    const studentsParsed = parseStudentExcelMatrix([
      EXCEL_TEMPLATES.students.headers,
      ...EXCEL_TEMPLATES.students.rows,
    ])
    expect(studentsParsed).toHaveLength(5)
    const studentUsernames = new Set(studentsParsed.map((s) => s.username ?? ''))
    expect(studentUsernames.size).toBe(5)
    for (const u of studentUsernames) {
      expect(u).not.toBe('')
      expect(seededUsernames.has(u)).toBe(false)
    }

    const assignParsed = parseStudentExcelMatrix([
      EXCEL_TEMPLATES.roomAssign.headers,
      ...EXCEL_TEMPLATES.roomAssign.rows,
    ])
    expect(assignParsed).toHaveLength(5)
    const assignUsernames = new Set(assignParsed.map((s) => s.username ?? ''))
    expect(assignUsernames.size).toBe(5)
    expect(assignUsernames.has('20235760')).toBe(true)
    expect(assignUsernames.has('20235761')).toBe(true)
    for (const u of assignUsernames) {
      expect(u).not.toBe('')
      if (!seededUsernames.has(u)) {
        expect(studentUsernames.has(u)).toBe(false)
      }
    }

    const questionsParsed = parseQuestionExcelMatrixDetailed(
      [EXCEL_TEMPLATES.questions.headers, ...EXCEL_TEMPLATES.questions.rows],
      1
    )
    expect(questionsParsed.errors).toEqual([])
    expect(questionsParsed.questions).toHaveLength(5)
  })

  // Kiểm thử tích hợp trực tiếp với cả 3 tệp Excel mẫu trong thư mục gốc `templates/`
  it('validates all generated templates/*.xlsx files against EXCEL_TEMPLATES with 0 errors', async () => {
    const templatesDir = path.resolve(__dirname, '..', '..', '..', 'templates')

    const readTemplateMatrix = async (filename: string) => {
      const bytes = new Uint8Array(fs.readFileSync(path.join(templatesDir, filename)))
      return readExcelMatrix(bytes)
    }

    const qMatrix = await readTemplateMatrix(EXCEL_TEMPLATES.questions.filename)
    expect(qMatrix).toEqual([EXCEL_TEMPLATES.questions.headers, ...EXCEL_TEMPLATES.questions.rows])
    const qParsed = parseQuestionExcelMatrixDetailed(qMatrix, 1)
    expect(qParsed.errors).toEqual([])
    expect(qParsed.questions).toHaveLength(5)

    const sMatrix = await readTemplateMatrix(EXCEL_TEMPLATES.students.filename)
    expect(sMatrix).toEqual([EXCEL_TEMPLATES.students.headers, ...EXCEL_TEMPLATES.students.rows])
    const sParsed = parseStudentExcelMatrix(sMatrix)
    expect(sParsed).toHaveLength(5)

    const aMatrix = await readTemplateMatrix(EXCEL_TEMPLATES.roomAssign.filename)
    expect(aMatrix).toEqual([EXCEL_TEMPLATES.roomAssign.headers, ...EXCEL_TEMPLATES.roomAssign.rows])
    const aParsed = parseStudentExcelMatrix(aMatrix)
    expect(aParsed).toHaveLength(5)
    expect(aParsed.map((s) => s.username)).toEqual(['20235760', '20235761', '20236006', '20236007', '20236008'])
  })
})
