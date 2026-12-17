import { createElement, forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/utils'

export type BoxTag = 'div' | 'section' | 'article' | 'aside' | 'main' | 'header' | 'footer' | 'nav'

export interface BoxProps extends HTMLAttributes<HTMLElement> {
  as?: BoxTag
}

export const Box = forwardRef<HTMLElement, BoxProps>(
  ({ as = 'div', className, children, ...props }, ref) =>
    createElement(as, { ref, className: cn(className), ...props }, children)
)
Box.displayName = 'Box'
