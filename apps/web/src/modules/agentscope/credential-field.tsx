import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { listCredentials, type GatewayAuthorization } from './api/credentials'

export function CredentialField({
  workspaceId,
  queryPrefix,
  value,
  onChange,
}: {
  workspaceId: string
  queryPrefix: readonly unknown[]
  value: GatewayAuthorization
  onChange: (value: GatewayAuthorization) => void
}) {
  const credentials = useQuery({
    queryKey: [...queryPrefix, 'credentials', workspaceId],
    queryFn: ({ signal }) => listCredentials(workspaceId, signal),
    retry: false,
  })
  return (
    <div className='grid gap-2 text-sm'>
      <label className='grid gap-2'>
        模型凭据
        <select
          className='h-9 min-w-0 rounded-md border bg-background px-3'
          value={'credential_id' in value ? value.credential_id : ''}
          onChange={(event) =>
            onChange(
              event.target.value
                ? { credential_id: event.target.value }
                : { gateway_key: '' }
            )
          }
        >
          <option value=''>使用临时网关密钥</option>
          {credentials.data?.map((item) => (
            <option value={item.id} key={item.id}>
              {item.title}
            </option>
          ))}
        </select>
      </label>
      {'gateway_key' in value && (
        <label className='grid gap-2'>
          网关密钥
          <Input
            type='password'
            autoComplete='off'
            maxLength={512}
            value={value.gateway_key}
            onChange={(event) => onChange({ gateway_key: event.target.value })}
            placeholder='当前租户的模型网关密钥'
          />
        </label>
      )}
      <Button
        asChild
        variant='link'
        size='sm'
        className='justify-self-start px-0'
      >
        <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
          管理模型凭据
        </Link>
      </Button>
    </div>
  )
}
