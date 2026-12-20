/**
 * @file utils/cn.ts
 * @description Hàm tiện ích gộp chuỗi class Tailwind CSS có điều kiện và tự động giải quyết xung đột utility class.
 *
 * Vì sao cần kết hợp cả `clsx` và `tailwind-merge`?
 * - `clsx`: Nối class linh hoạt từ chuỗi, mảng hoặc object điều kiện (`{ 'opacity-50': disabled }`), bỏ qua giá trị falsy.
 * - `tailwind-merge`: Loại bỏ class Tailwind trùng nhóm bị ghi đè (ví dụ `cn('px-2', 'px-4')` trả về `'px-4'` thay vì giữ cả hai).
 */
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/**
 * Gộp nhiều đầu vào class CSS thành một chuỗi sạch, không xung đột utility của Tailwind.
 *
 * @param inputs - Danh sách giá trị class hợp lệ của `clsx` (string, number, object điều kiện, mảng, undefined/null/false).
 * @returns Chuỗi `className` cuối cùng sau khi đã hợp nhất và khử xung đột Tailwind.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Re-export kiểu `ClassValue` để các UI component khác không cần import trực tiếp từ `clsx`. */
export type { ClassValue } from 'clsx'
