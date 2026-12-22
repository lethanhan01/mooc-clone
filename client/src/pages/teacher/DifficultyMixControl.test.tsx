// @vitest-environment jsdom
/**
 * @file DifficultyMixControl.test.tsx
 * @description Kiểm thử giao diện tối giản & tương tác (nhập tay tạm rỗng + onBlur, 2 slider bàn phím, chồng mốc biên, cảnh báo tồn kho) cho DifficultyMixControl.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DifficultyMixControl } from './DifficultyMixControl'
import { DEFAULT_DIFFICULTY_PCT } from './difficulty-mix.utils'

describe('DifficultyMixControl', () => {
  afterEach(cleanup)

  it('renders default 50/30/20 mix with mini donut, two sliders, three inputs, and no extra clutter buttons', () => {
    render(
      <DifficultyMixControl
        value={DEFAULT_DIFFICULTY_PCT}
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        stock={{ easyCount: 12, mediumCount: 10, hardCount: 5 }}
        onChange={vi.fn()}
      />
    )

    expect(screen.getByText('10')).toBeTruthy()
    expect(screen.getByText('5 / 12 câu')).toBeTruthy()
    expect(screen.getByText('3 / 10 câu')).toBeTruthy()
    expect(screen.getByText('2 / 5 câu')).toBeTruthy()

    const sliders = screen.getAllByRole('slider')
    expect(sliders).toHaveLength(2)
    expect(sliders[0].getAttribute('aria-valuenow')).toBe('50')
    expect(sliders[1].getAttribute('aria-valuenow')).toBe('80')

    expect((screen.getByLabelText('Tỷ lệ câu Dễ') as HTMLInputElement).value).toBe('50')
    expect((screen.getByLabelText('Tỷ lệ câu Trung bình') as HTMLInputElement).value).toBe('30')
    expect((screen.getByLabelText('Tỷ lệ câu Khó') as HTMLInputElement).value).toBe('20')

    // Đảm bảo đã lược bỏ nút đặt lại không cần thiết
    expect(screen.queryByRole('button', { name: /đặt lại/i })).toBeNull()
  })

  it('allows clearing an input temporarily without jumping other fields and commits 0 on blur', () => {
    const onChange = vi.fn()
    render(
      <DifficultyMixControl
        value={DEFAULT_DIFFICULTY_PCT}
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        onChange={onChange}
      />
    )

    const easyInput = screen.getByLabelText('Tỷ lệ câu Dễ') as HTMLInputElement
    fireEvent.change(easyInput, { target: { value: '' } })
    expect(easyInput.value).toBe('')
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.change(easyInput, { target: { value: '40' } })
    expect(onChange).toHaveBeenCalledWith({ easy: 40, medium: 40, hard: 20 })

    onChange.mockClear()
    fireEvent.change(easyInput, { target: { value: '' } })
    fireEvent.blur(easyInput)
    expect(onChange).toHaveBeenCalledWith({ easy: 0, medium: 80, hard: 20 })
  })

  it('supports keyboard adjustment on both split handles (1% and Shift 5%)', () => {
    const onChange = vi.fn()
    render(
      <DifficultyMixControl
        value={DEFAULT_DIFFICULTY_PCT}
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        onChange={onChange}
      />
    )

    const [h1, h2] = screen.getAllByRole('slider')
    fireEvent.keyDown(h1, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith({ easy: 51, medium: 29, hard: 20 })

    fireEvent.keyDown(h2, { key: 'ArrowLeft', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith({ easy: 50, medium: 25, hard: 25 })
  })

  it('elevates handle 1 above handle 2 when both overlap at 100/0/0 so user can drag left', () => {
    render(
      <DifficultyMixControl
        value={{ easy: 100, medium: 0, hard: 0 }}
        counts={{ easyCount: 10, mediumCount: 0, hardCount: 0 }}
        totalQuestions={10}
        onChange={vi.fn()}
      />
    )

    const [h1, h2] = screen.getAllByRole('slider')
    expect(h1.className).toContain('z-20')
    expect(h2.className).toContain('z-10')
  })

  it('highlights only tiers exceeding bank stock with warning tone and fallback tooltip', () => {
    render(
      <DifficultyMixControl
        value={DEFAULT_DIFFICULTY_PCT}
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        stock={{ easyCount: 10, mediumCount: 10, hardCount: 1 }}
        onChange={vi.fn()}
      />
    )

    const easyStock = screen.getByText('5 / 10 câu')
    const medStock = screen.getByText('3 / 10 câu')
    const hardStock = screen.getByText('2 / 1 câu')

    expect(easyStock.className).not.toContain('text-status-warning-fg')
    expect(medStock.className).not.toContain('text-status-warning-fg')
    expect(hardStock.className).toContain('text-status-warning-fg')
    expect(hardStock.getAttribute('title')).toContain('bốc bù')
  })

  it('exposes group semantics without dangling aria-describedby on its inputs', () => {
    render(
      <DifficultyMixControl
        value={DEFAULT_DIFFICULTY_PCT}
        counts={{ easyCount: 5, mediumCount: 3, hardCount: 2 }}
        totalQuestions={10}
        onChange={vi.fn()}
      />
    )

    expect(screen.getByRole('group', { name: 'Cơ cấu độ khó đề thi' })).toBeTruthy()
    for (const label of ['Tỷ lệ câu Dễ', 'Tỷ lệ câu Trung bình', 'Tỷ lệ câu Khó']) {
      expect(screen.getByLabelText(label).getAttribute('aria-describedby')).toBeNull()
    }
  })
})
