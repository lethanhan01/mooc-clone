// @vitest-environment jsdom
/**
 * @file DifficultyMixControl.test.tsx
 * @description Kiểm thử giao diện & tương tác theo số câu trực tiếp (0..totalQuestions) cho DifficultyMixControl.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DifficultyMixControl } from './DifficultyMixControl'

describe('DifficultyMixControl', () => {
  afterEach(cleanup)

  it('renders counts directly with slider bounds matching totalQuestions', () => {
    render(
      <DifficultyMixControl
        counts={{ easyCount: 4, mediumCount: 2, hardCount: 1 }}
        totalQuestions={7}
        stock={{ easyCount: 12, mediumCount: 10, hardCount: 5 }}
        onChange={vi.fn()}
      />
    )

    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByText('4 / 12 câu')).toBeTruthy()
    expect(screen.getByText('2 / 10 câu')).toBeTruthy()
    expect(screen.getByText('1 / 5 câu')).toBeTruthy()

    const [h1, h2] = screen.getAllByRole('slider')
    expect(h1.getAttribute('aria-valuemin')).toBe('0')
    expect(h1.getAttribute('aria-valuemax')).toBe('6')
    expect(h1.getAttribute('aria-valuenow')).toBe('4')
    expect(h2.getAttribute('aria-valuemin')).toBe('4')
    expect(h2.getAttribute('aria-valuemax')).toBe('7')
    expect(h2.getAttribute('aria-valuenow')).toBe('6')

    expect((screen.getByLabelText('Số câu Dễ') as HTMLInputElement).value).toBe('4')
    expect((screen.getByLabelText('Số câu Trung bình') as HTMLInputElement).value).toBe('2')
    expect((screen.getByLabelText('Số câu Khó') as HTMLInputElement).value).toBe('1')
    expect(screen.queryByRole('button', { name: /đặt lại/i })).toBeNull()
  })

  it('allows clearing an input temporarily without jumping other fields and commits 0 on blur', () => {
    const onChange = vi.fn()
    render(
      <DifficultyMixControl
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        onChange={onChange}
      />
    )

    const easyInput = screen.getByLabelText('Số câu Dễ') as HTMLInputElement
    fireEvent.change(easyInput, { target: { value: '' } })
    expect(easyInput.value).toBe('')
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.change(easyInput, { target: { value: '4' } })
    expect(onChange).toHaveBeenCalledWith({ easyCount: 4, mediumCount: 4, hardCount: 2 })

    onChange.mockClear()
    fireEvent.change(easyInput, { target: { value: '' } })
    fireEvent.blur(easyInput)
    expect(onChange).toHaveBeenCalledWith({ easyCount: 0, mediumCount: 8, hardCount: 2 })
  })

  it('supports keyboard adjustment on both split handles within [0..totalQuestions]', () => {
    const onChange = vi.fn()
    render(
      <DifficultyMixControl
        counts={{ easyCount: 4, mediumCount: 2, hardCount: 1 }}
        totalQuestions={7}
        onChange={onChange}
      />
    )

    const [h1, h2] = screen.getAllByRole('slider')
    fireEvent.keyDown(h1, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith({ easyCount: 5, mediumCount: 1, hardCount: 1 })

    fireEvent.keyDown(h2, { key: 'ArrowLeft', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith({ easyCount: 4, mediumCount: 0, hardCount: 3 })
  })

  it('elevates handle 1 above handle 2 when both overlap at totalQuestions so user can drag left', () => {
    render(
      <DifficultyMixControl
        counts={{ easyCount: 7, mediumCount: 0, hardCount: 0 }}
        totalQuestions={7}
        onChange={vi.fn()}
      />
    )

    const [h1, h2] = screen.getAllByRole('slider')
    expect(h1.className).toContain('z-20')
    expect(h2.className).toContain('z-10')
  })

  it('highlights tiers exceeding bank stock with danger tone and immediate error alert', () => {
    render(
      <DifficultyMixControl
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        stock={{ easyCount: 10, mediumCount: 10, hardCount: 1 }}
        onChange={vi.fn()}
      />
    )

    const easyStock = screen.getByText('5 / 10 câu')
    const medStock = screen.getByText('3 / 10 câu')
    const hardStock = screen.getByText('2 / 1 câu')

    expect(easyStock.className).not.toContain('text-status-danger-fg')
    expect(medStock.className).not.toContain('text-status-danger-fg')
    expect(hardStock.className).toContain('text-status-danger-fg')
    expect(screen.getByLabelText('Số câu Khó').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('alert').textContent).toContain('Vượt quá 1 câu có sẵn')
    expect(hardStock.getAttribute('title')).toBeNull()
  })

  it('exposes group semantics without dangling aria-describedby on its inputs', () => {
    render(
      <DifficultyMixControl
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        onChange={vi.fn()}
      />
    )

    expect(screen.getByRole('group', { name: 'Cơ cấu độ khó đề thi' })).toBeTruthy()
    for (const label of ['Số câu Dễ', 'Số câu Trung bình', 'Số câu Khó']) {
      expect(screen.getByLabelText(label).getAttribute('aria-describedby')).toBeNull()
    }
  })
})
