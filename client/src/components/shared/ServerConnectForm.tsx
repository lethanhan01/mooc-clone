import { useEffect, useState, type SyntheticEvent } from 'react'
import { Server } from 'lucide-react'
import { Button, SubmitButton } from '@/components/ui/Button'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Text } from '@/components/ui/Typography'
import { GATEWAY_OPCODES, gatewayClient, type ServerConfig } from '@/api'

const SERVER_HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/

export interface ServerConnectFormProps {
  initialHost: string
  initialPort: number
  onConnected: (cfg: ServerConfig) => void
  onCancel?: () => void
  submitLabel?: string
}

export function ServerConnectForm({
  initialHost,
  initialPort,
  onConnected,
  onCancel,
  submitLabel = 'Kết nối lại',
}: ServerConnectFormProps) {
  const [host, setHost] = useState(initialHost)
  const [portText, setPortText] = useState(String(initialPort))
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<{ host?: string; port?: string; submit?: string }>({})

  useEffect(() => {
    setHost(initialHost)
    setPortText(String(initialPort))
  }, [initialHost, initialPort])

  async function handleSubmit(e?: SyntheticEvent<HTMLFormElement>) {
    e?.preventDefault()
    const cleanHost = host.trim()
    const portNum = Number.parseInt(portText.trim(), 10)

    const next: { host?: string; port?: string } = {}
    if (!SERVER_HOST_RE.test(cleanHost)) {
      next.host = 'Địa chỉ máy chủ chỉ gồm chữ, số, dấu chấm hoặc gạch nối'
    }
    if (!/^\d+$/.test(portText.trim()) || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      next.port = 'Cổng kết nối phải là số nguyên từ 1 đến 65535'
    }
    if (Object.keys(next).length > 0) {
      setErrors(next)
      return
    }

    setErrors({})
    setLoading(true)
    try {
      const cfg = await gatewayClient.connectServer({ host: cleanHost, port: portNum })
      await gatewayClient.request(GATEWAY_OPCODES.PING, {})
      onConnected(cfg)
    } catch (err: unknown) {
      const msg = err instanceof Error && err.message ? err.message : `Không thể kết nối đến server ${cleanHost}:${portNum}`
      setErrors({ submit: msg })
    } finally {
      setLoading(false)
    }
  }

  return (
    <Form onSubmit={handleSubmit} noValidate className="space-y-3 text-left">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <FormField id="server-host-input" label="Địa chỉ máy chủ (IP / Hostname)" error={errors.host} required>
            <Input
              id="server-host-input"
              name="serverHost"
              type="text"
              placeholder="192.168.1.10"
              value={host}
              onChange={(e) => {
                setHost(e.target.value)
                if (errors.host || errors.submit) setErrors((p) => ({ ...p, host: undefined, submit: undefined }))
              }}
              leftIcon={<Server size={16} />}
            />
          </FormField>
        </div>

        <FormField id="server-port-input" label="Cổng" error={errors.port} required>
          <Input
            id="server-port-input"
            name="serverPort"
            type="text"
            inputMode="numeric"
            placeholder="8080"
            value={portText}
            onChange={(e) => {
              setPortText(e.target.value)
              if (errors.port || errors.submit) setErrors((p) => ({ ...p, port: undefined, submit: undefined }))
            }}
          />
        </FormField>
      </div>

      {errors.submit && (
        <Text size="xs" className="text-status-danger-fg" role="alert">
          {errors.submit}
        </Text>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={loading}>
            Hủy
          </Button>
        )}
        <SubmitButton loading={loading} variant="primary" size="sm">
          {submitLabel}
        </SubmitButton>
      </div>
    </Form>
  )
}
