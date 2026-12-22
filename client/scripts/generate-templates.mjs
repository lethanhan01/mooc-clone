/**
 * @file scripts/generate-templates.mjs
 * @description Sinh toàn bộ tệp Excel mẫu (`.xlsx`) trong `templates/` từ Single Source of Truth `EXCEL_TEMPLATES`.
 *
 * Chạy từ thư mục gốc repo: `npm --prefix client run generate:templates`
 */
// shortcut: yêu cầu Node >= 22.18 (native TS type-stripping); tách dữ liệu sang .json nếu cần chạy trên Node 20.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXCEL_TEMPLATES, buildExcelBuffer } from '../src/utils/excel.ts'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const templatesDir = path.resolve(scriptDir, '..', '..', 'templates')

fs.mkdirSync(templatesDir, { recursive: true })

for (const spec of Object.values(EXCEL_TEMPLATES)) {
  const buf = await buildExcelBuffer(spec.headers, spec.rows, {
    sheetName: spec.sheetName,
    colWidths: spec.colWidths,
  })
  const outPath = path.join(templatesDir, spec.filename)
  fs.writeFileSync(outPath, Buffer.from(buf))
  process.stdout.write(`Generated ${path.relative(path.resolve(templatesDir, '..'), outPath)} (${buf.byteLength} bytes)\n`)
}
