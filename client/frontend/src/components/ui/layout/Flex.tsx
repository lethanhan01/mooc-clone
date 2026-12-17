import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils'

const DIR = { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' }
const ALIGN = { start: 'items-start', center: 'items-center', end: 'items-end', stretch: 'items-stretch', baseline: 'items-baseline' }
const JUSTIFY = { start: 'justify-start', center: 'justify-center', end: 'justify-end', between: 'justify-between', around: 'justify-around', evenly: 'justify-evenly' }
const WRAP = { nowrap: 'flex-nowrap', wrap: 'flex-wrap', 'wrap-reverse': 'flex-wrap-reverse' }
const GAP: Record<number, string> = { 0: 'gap-0', 1: 'gap-1', 2: 'gap-2', 3: 'gap-3', 4: 'gap-4', 5: 'gap-5', 6: 'gap-6', 8: 'gap-8' }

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
    createElement(
      as,
      { ref, className: cn('flex', DIR[direction], align && ALIGN[align], justify && JUSTIFY[justify], wrap && WRAP[wrap], gap !== undefined && GAP[gap], className), ...props },
      children
    )
)
Flex.displayName = 'Flex'

export const HStack = forwardRef<HTMLElement, Omit<FlexProps, 'direction'>>((props, ref) => <Flex ref={ref} direction="row" {...props} />)
HStack.displayName = 'HStack'

export const VStack = forwardRef<HTMLElement, Omit<FlexProps, 'direction'>>((props, ref) => <Flex ref={ref} direction="column" {...props} />)
VStack.displayName = 'VStack'
