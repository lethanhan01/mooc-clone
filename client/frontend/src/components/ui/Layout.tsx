import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'

const DIR = { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' }
const ALIGN = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch', baseline: 'items-baseline' }
const JUSTIFY = { start: 'justify-start', center: 'justify-center', end: 'justify-end', between: 'justify-between', around: 'justify-around', evenly: 'justify-evenly' }
const WRAP = { nowrap: 'flex-nowrap', wrap: 'flex-wrap', 'wrap-reverse': 'flex-wrap-reverse' }
const GAP: Record<number, string> = { 0: 'gap-0', 1: 'gap-1', 2: 'gap-2', 3: 'gap-3', 4: 'gap-4', 5: 'gap-5', 6: 'gap-6', 8: 'gap-8' }
const COLS: Record<number, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5', 6: 'grid-cols-6' }
const SM_COLS: Record<number, string> = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4' }
const MD_COLS: Record<number, string> = { 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4' }
const LG_COLS: Record<number, string> = { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4' }

export interface BoxProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside' | 'main' | 'header' | 'footer' | 'nav'
}
export const Box = forwardRef<HTMLElement, BoxProps>(
  ({ as = 'div', className, children, ...props }, ref) => createElement(as, { ref, className: cn(className), ...props }, children)
)
Box.displayName = 'Box'

export interface FlexProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'header' | 'footer' | 'nav' | 'ul' | 'main'
  direction?: keyof typeof DIR
  align?: keyof typeof ALIGN
  justify?: keyof typeof JUSTIFY
  wrap?: keyof typeof WRAP
  gap?: keyof typeof GAP
}
export const Flex = forwardRef<HTMLElement, FlexProps>(
  ({ as = 'div', direction = 'row', align, justify, wrap, gap, className, children, ...props }, ref) =>
    createElement(as, {
      ref,
      className: cn('flex', DIR[direction], align && ALIGN[align], justify && JUSTIFY[justify], wrap && WRAP[wrap], gap !== undefined && GAP[gap], className),
      ...props,
    }, children)
)
Flex.displayName = 'Flex'

export const HStack = forwardRef<HTMLElement, Omit<FlexProps, 'direction'>>((props, ref) => <Flex ref={ref} direction="row" {...props} />)
HStack.displayName = 'HStack'
export const VStack = forwardRef<HTMLElement, Omit<FlexProps, 'direction'>>((props, ref) => <Flex ref={ref} direction="column" {...props} />)
VStack.displayName = 'VStack'

export interface GridProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'ul'
  cols?: number; smCols?: number; mdCols?: number; lgCols?: number; gap?: number
}
export const Grid = forwardRef<HTMLElement, GridProps>(
  ({ as = 'div', cols = 1, smCols, mdCols, lgCols, gap = 4, className, children, ...props }, ref) =>
    createElement(as, {
      ref,
      className: cn('grid', COLS[cols], smCols && SM_COLS[smCols], mdCols && MD_COLS[mdCols], lgCols && LG_COLS[lgCols], GAP[gap], className),
      ...props,
    }, children)
)
Grid.displayName = 'Grid'
