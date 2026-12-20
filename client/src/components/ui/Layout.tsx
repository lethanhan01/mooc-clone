/**
 * @file Layout.tsx
 * @description Bộ primitive bố cục dùng chung: `Box`, `Flex`, `HStack`, `VStack` và `Grid`.
 *
 * Thư viện nền:
 * - React (`createElement`, `forwardRef`) + Tailwind CSS thuần (không dùng Radix UI hay CVA).
 * - Ghép class qua `cn()` (`@/utils/cn`).
 *
 * Lưu ý quan trọng cho Tailwind CSS v4 (rất hay được hỏi khi bảo vệ đồ án):
 * - Trình biên dịch Tailwind quét mã nguồn tĩnh để sinh CSS, do đó KHÔNG nhận diện được chuỗi class nối động kiểu `` `grid-cols-${cols}` ``.
 * - Mọi class bố cục (`DIR`, `ALIGN`, `JUSTIFY`, `WRAP`, `GAP`, `COLS`, `SM_COLS`, `MD_COLS`, `LG_COLS`) phải khai báo tường minh dạng chuỗi tĩnh.
 *
 * Design tokens: không dùng token màu cố định (chỉ điều khiển bố cục, căn lề, khoảng cách và lưới responsive).
 */

import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'

/** Ánh xạ hướng trục chính (`flex-direction`) sang class Tailwind tĩnh. */
const DIR = { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' }
/** Ánh xạ căn chỉnh theo trục phụ (`align-items`) sang class Tailwind tĩnh. */
const ALIGN = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch', baseline: 'items-baseline' }
/** Ánh xạ phân bố phần tử theo trục chính (`justify-content`) sang class Tailwind tĩnh. */
const JUSTIFY = { start: 'justify-start', center: 'justify-center', end: 'justify-end', between: 'justify-between', around: 'justify-around', evenly: 'justify-evenly' }
/** Ánh xạ chế độ xuống dòng (`flex-wrap`) sang class Tailwind tĩnh. */
const WRAP = { nowrap: 'flex-nowrap', wrap: 'flex-wrap', 'wrap-reverse': 'flex-wrap-reverse' }
/** Ánh xạ thang khoảng cách `gap` được hỗ trợ (`0, 1, 2, 3, 4, 5, 6, 8`; lưu ý không có khóa `7`). */
const GAP: Record<number, string> = { 0: 'gap-0', 1: 'gap-1', 2: 'gap-2', 3: 'gap-3', 4: 'gap-4', 5: 'gap-5', 6: 'gap-6', 8: 'gap-8' }
/** Ánh xạ số cột CSS Grid cơ bản (1 đến 6 cột). */
const COLS: Record<number, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5', 6: 'grid-cols-6' }
/** Ánh xạ số cột Grid ở breakpoint `sm` (1 đến 4 cột). */
const SM_COLS: Record<number, string> = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4' }
/** Ánh xạ số cột Grid ở breakpoint `md` (1 đến 4 cột). */
const MD_COLS: Record<number, string> = { 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4' }
/** Ánh xạ số cột Grid ở breakpoint `lg` (1 đến 4 cột). */
const LG_COLS: Record<number, string> = { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4' }

/**
 * Props đầu vào cho `Box`: khung đa hình đơn giản nhất để thay thế `<div>` khi muốn chọn đúng thẻ HTML5 ngữ nghĩa.
 * @property as - Thẻ HTML xuất ra (`'div' | 'section' | 'article' | 'aside' | 'main' | 'header' | 'footer' | 'nav'`). Mặc định `'div'`.
 */
export interface BoxProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside' | 'main' | 'header' | 'footer' | 'nav'
}
/**
 * Khung chứa đa hình cơ bản dùng `createElement(as, ...)` + `forwardRef` (không bọc DOM thừa).
 */
export const Box = forwardRef<HTMLElement, BoxProps>(
  ({ as = 'div', className, children, ...props }, ref) => createElement(as, { ref, className: cn(className), ...props }, children)
)
Box.displayName = 'Box'

/**
 * Props đầu vào cho component `Flex`.
 *
 * @property as - Thẻ HTML ngữ nghĩa xuất ra (thêm `'ul'` so với `Box` để làm danh sách flex). Mặc định `'div'`.
 * @property direction - Hướng xếp (`'row' | 'column' | 'row-reverse' | 'column-reverse'`). Mặc định `'row'`.
 * @property align - Giá trị `align-items` (`start` | `center` | `end` | `stretch` | `baseline`).
 * @property justify - Giá trị `justify-content` (`start` | `center` | `end` | `between` | `around` | `evenly`).
 * @property wrap - Chế độ xuống dòng (`nowrap` | `wrap` | `wrap-reverse`).
 * @property gap - Khoảng cách theo khóa của `GAP` (`0, 1, 2, 3, 4, 5, 6, 8`).
 */
export interface FlexProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'header' | 'footer' | 'nav' | 'ul' | 'main'
  direction?: keyof typeof DIR
  align?: keyof typeof ALIGN
  justify?: keyof typeof JUSTIFY
  wrap?: keyof typeof WRAP
  gap?: keyof typeof GAP
}
/**
 * Component bố cục Flexbox hỗ trợ `forwardRef` và chọn thẻ HTML qua `as`.
 * Lưu ý: kiểm tra `gap !== undefined` (thay vì `gap && ...`) để `gap={0}` vẫn sinh class `'gap-0'` chính xác!
 */
export const Flex = forwardRef<HTMLElement, FlexProps>(
  ({ as = 'div', direction = 'row', align, justify, wrap, gap, className, children, ...props }, ref) =>
    createElement(as, {
      ref,
      // Kiểm tra tường minh `gap !== undefined` để không bỏ qua trường hợp falsy `0`.
      className: cn('flex', DIR[direction], align && ALIGN[align], justify && JUSTIFY[justify], wrap && WRAP[wrap], gap !== undefined && GAP[gap], className),
      ...props,
    }, children)
)
Flex.displayName = 'Flex'

/** Component viết tắt của `<Flex direction="row" />` để xếp các phần tử nằm ngang. */
export const HStack = forwardRef<HTMLElement, Omit<FlexProps, 'direction'>>((props, ref) => <Flex ref={ref} direction="row" {...props} />)
HStack.displayName = 'HStack'
/** Component viết tắt của `<Flex direction="column" />` để xếp các phần tử thẳng đứng. */
export const VStack = forwardRef<HTMLElement, Omit<FlexProps, 'direction'>>((props, ref) => <Flex ref={ref} direction="column" {...props} />)
VStack.displayName = 'VStack'

/**
 * Props đầu vào cho component `Grid`.
 *
 * @property as - Thẻ HTML xuất ra (`'div' | 'section' | 'ul'`). Mặc định `'div'`.
 * @property cols - Số cột mặc định (khóa hợp lệ `1..6`). Mặc định `1`.
 * @property smCols - Số cột từ breakpoint `sm` (`1..4`).
 * @property mdCols - Số cột từ breakpoint `md` (`1..4`).
 * @property lgCols - Số cột từ breakpoint `lg` (`1..4`).
 * @property gap - Khoảng cách giữa các ô theo khóa `GAP` (`0, 1, 2, 3, 4, 5, 6, 8`). Mặc định `4`.
 */
export interface GridProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'ul'
  cols?: number; smCols?: number; mdCols?: number; lgCols?: number; gap?: number
}
/**
 * Component bố cục CSS Grid responsive hỗ trợ `forwardRef` và chọn thẻ HTML qua `as`.
 * Tra cứu class tĩnh qua `COLS`, `SM_COLS`, `MD_COLS`, `LG_COLS` và `GAP`.
 */
export const Grid = forwardRef<HTMLElement, GridProps>(
  ({ as = 'div', cols = 1, smCols, mdCols, lgCols, gap = 4, className, children, ...props }, ref) =>
    createElement(as, {
      ref,
      // `smCols`/`mdCols`/`lgCols` chỉ nhận giá trị >= 1 nên kiểm tra truthy là an toàn; tra `GAP[gap]` với mặc định `4`.
      className: cn('grid', COLS[cols], smCols && SM_COLS[smCols], mdCols && MD_COLS[mdCols], lgCols && LG_COLS[lgCols], GAP[gap], className),
      ...props,
    }, children)
)
Grid.displayName = 'Grid'
