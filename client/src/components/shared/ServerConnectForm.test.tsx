// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ServerConnectForm } from './ServerConnectForm'

describe('ServerConnectForm', () => {
  afterEach(() => {
    cleanup()
    delete window.gatewayApi
    vi.restoreAllMocks()
  })

  it('rejects invalid host or port without calling connectServer', async () => {
    const connectServer = vi.fn()
    const request = vi.fn()
    window.gatewayApi = {
      isDesktop: true,
      request,
      onPush: () => () => {},
      readSessionFile: () => null,
      writeSessionFile: () => true,
      deleteSessionFile: () => true,
      connectServer,
    }

    const user = userEvent.setup()
    const onConnected = vi.fn()
    render(<ServerConnectForm initialHost="127.0.0.1" initialPort={8080} onConnected={onConnected} />)

    const hostInput = screen.getByLabelText(/địa chỉ máy chủ/i)
    const portInput = screen.getByLabelText(/cổng/i)

    await user.clear(hostInput)
    await user.type(hostInput, '192.168.1.1;ls')
    await user.clear(portInput)
    await user.type(portInput, '70000')
    await user.click(screen.getByRole('button', { name: /kết nối/i }))

    expect(screen.getByText(/địa chỉ máy chủ chỉ gồm/i)).toBeTruthy()
    expect(screen.getByText(/từ 1 đến 65535/i)).toBeTruthy()
    expect(connectServer).not.toHaveBeenCalled()
    expect(onConnected).not.toHaveBeenCalled()
  })

  it('connects, verifies PING, and invokes onConnected on success', async () => {
    const connectServer = vi.fn().mockResolvedValue({ host: '192.168.1.20', port: 8080, connected: true })
    const request = vi.fn().mockResolvedValue({ pong: true })
    window.gatewayApi = {
      isDesktop: true,
      request,
      onPush: () => () => {},
      readSessionFile: () => null,
      writeSessionFile: () => true,
      deleteSessionFile: () => true,
      connectServer,
    }

    const user = userEvent.setup()
    const onConnected = vi.fn()
    render(<ServerConnectForm initialHost="127.0.0.1" initialPort={8080} onConnected={onConnected} />)

    const hostInput = screen.getByLabelText(/địa chỉ máy chủ/i)
    await user.clear(hostInput)
    await user.type(hostInput, '192.168.1.20')
    await user.click(screen.getByRole('button', { name: /kết nối/i }))

    await waitFor(() => {
      expect(connectServer).toHaveBeenCalledWith({ host: '192.168.1.20', port: 8080 })
      expect(request).toHaveBeenCalledWith(0xfe, {})
      expect(onConnected).toHaveBeenCalledWith({ host: '192.168.1.20', port: 8080, connected: true })
    })
  })

  it('shows server error message when connectServer rejects', async () => {
    const connectServer = vi.fn().mockRejectedValue(new Error('Không thể kết nối đến server 192.168.1.99:8080'))
    window.gatewayApi = {
      isDesktop: true,
      request: vi.fn(),
      onPush: () => () => {},
      readSessionFile: () => null,
      writeSessionFile: () => true,
      deleteSessionFile: () => true,
      connectServer,
    }

    const user = userEvent.setup()
    const onConnected = vi.fn()
    render(<ServerConnectForm initialHost="192.168.1.99" initialPort={8080} onConnected={onConnected} />)

    await user.click(screen.getByRole('button', { name: /kết nối/i }))

    expect(await screen.findByText(/Không thể kết nối đến server 192\.168\.1\.99:8080/)).toBeTruthy()
    expect(onConnected).not.toHaveBeenCalled()
  })
})
