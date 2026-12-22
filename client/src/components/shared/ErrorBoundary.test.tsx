// @vitest-environment jsdom
/**
 * @file ErrorBoundary.test.tsx
 * @description Kiểm thử ErrorBoundary: reset lỗi khi `resetKeys` thay đổi và điều hướng hash `#/` an toàn trên Electron `file:`.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary, resolveHomeNavigation } from './ErrorBoundary'

function CrashOnce({ shouldCrash }: Readonly<{ shouldCrash: boolean }>) {
  if (shouldCrash) throw new Error('boom')
  return <div>Recovered UI</div>
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('resets error state automatically when resetKeys change', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const { rerender } = render(
      <ErrorBoundary resetKeys={['/teacher/rooms/1']}>
        <CrashOnce shouldCrash={true} />
      </ErrorBoundary>
    )
    expect(screen.getByRole('alert')).toBeTruthy()

    rerender(
      <ErrorBoundary resetKeys={['/teacher/rooms']}>
        <CrashOnce shouldCrash={false} />
      </ErrorBoundary>
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Recovered UI')).toBeTruthy()
  })

  it('uses hash #/ instead of href / when running on Electron file: protocol or HashRouter', () => {
    const fileLoc = { protocol: 'file:', hash: '#/teacher/rooms/42', href: 'file:///app/dist/index.html#/teacher/rooms/42' }
    resolveHomeNavigation(fileLoc, true)
    expect(fileLoc.hash).toBe('#/')
    expect(fileLoc.href).toBe('file:///app/dist/index.html#/teacher/rooms/42')

    const httpLoc = { protocol: 'http:', hash: '', href: 'http://localhost:5173/teacher/rooms/42' }
    resolveHomeNavigation(httpLoc, false)
    expect(httpLoc.href).toBe('/')
  })

  it('calls custom onNavigateHome when Home button is clicked', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const onHome = vi.fn()

    render(
      <ErrorBoundary onNavigateHome={onHome}>
        <CrashOnce shouldCrash={true} />
      </ErrorBoundary>
    )
    fireEvent.click(screen.getByRole('button', { name: /Về trang chủ/i }))
    expect(onHome).toHaveBeenCalledTimes(1)
  })
})
