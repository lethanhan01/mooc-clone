import { describe, expect, it } from 'vitest'
import {
  assertExcelFile,
  buildExcelBuffer,
  parseQuestionExcelFile,
  parseQuestionExcelMatrix,
  parseStudentExcelFile,
  parseStudentExcelMatrix,
  readExcelMatrix,
} from './excel'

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
})
