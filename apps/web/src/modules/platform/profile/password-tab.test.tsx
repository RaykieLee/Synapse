import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api-client'
import { setLocale } from '@/lib/i18n'
import { updateMyPassword } from '@/modules/platform/api/users'
import { useAuthStore } from '@/stores/auth-store'
import { PasswordTab } from './password-tab'

const mockNavigate = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('@/modules/platform/api/users', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/modules/platform/api/users')>()
  return {
    ...actual,
    updateMyPassword: vi.fn(),
  }
})

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function renderPasswordTabElement() {
  return (
    <QueryClientProvider client={createQueryClient()}>
      <PasswordTab />
    </QueryClientProvider>
  )
}

describe('PasswordTab SSR smoke tests', () => {
  beforeEach(() => {
    setLocale('zh-CN')
  })

  afterEach(() => {
    setLocale('zh-CN')
  })

  it('does not render the session revocation notice inline before submit', () => {
    const html = renderToStaticMarkup(renderPasswordTabElement())

    expect(html).toContain('当前密码')
    expect(html).toContain('更新密码')
    expect(html).not.toContain('安全提示：将撤销全部活跃会话')
    expect(html).not.toContain('修改密码后，您在所有设备上的当前会话都会立即失效')
  })
})

const isBrowser =
  typeof window !== 'undefined' && typeof document !== 'undefined'

describe.runIf(isBrowser)('PasswordTab confirmation dialog browser tests', () => {
  beforeEach(() => {
    setLocale('zh-CN')
    mockNavigate.mockReset().mockResolvedValue(undefined)
    vi.mocked(updateMyPassword).mockReset()
    useAuthStore.setState({
      accessToken: 'mock-token',
      tenantId: 'tenant-1',
      user: {
        id: 'user-1',
        email: 'synapse-admin@example.com',
        full_name: 'Raykie',
        is_active: true,
        is_superuser: false,
      },
    })
  })

  afterEach(async () => {
    setLocale('zh-CN')
    useAuthStore.setState({
      accessToken: null,
      tenantId: null,
      user: null,
    })
    const { cleanup } = await import('vitest-browser-react')
    await cleanup()
  })

  it('shows the security notice only after submit and cancel does not call the API', async () => {
    vi.mocked(updateMyPassword).mockResolvedValue({ message: 'ok' })
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')
    const screen = await render(renderPasswordTabElement())

    await screen
      .getByLabelText('当前密码', { exact: true })
      .fill('old-password-1')
    await screen
      .getByLabelText('新密码', { exact: true })
      .fill('new-password-1')
    await screen
      .getByLabelText('确认新密码', { exact: true })
      .fill('new-password-1')
    await expect
      .element(page.getByRole('alertdialog'))
      .not.toBeInTheDocument()

    await screen.getByRole('button', { name: '更新密码' }).click()

    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog).toBeVisible()
    await expect
      .element(page.getByText('安全提示：将撤销全部活跃会话'))
      .toBeVisible()
    await expect
      .element(
        page.getByText(
          '修改密码后，您在所有设备上的当前会话都会立即失效，并跳转回登录页重新认证。',
        ),
      )
      .toBeVisible()
    expect(updateMyPassword).not.toHaveBeenCalled()

    await page.getByRole('button', { name: '取消' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(updateMyPassword).not.toHaveBeenCalled()
  })

  it('validates the form before opening the confirmation dialog', async () => {
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')
    const screen = await render(renderPasswordTabElement())

    await screen
      .getByLabelText('当前密码', { exact: true })
      .fill('old-password-1')
    await screen
      .getByLabelText('新密码', { exact: true })
      .fill('new-password-1')
    await screen
      .getByLabelText('确认新密码', { exact: true })
      .fill('different-password')
    await screen.getByRole('button', { name: '更新密码' }).click()

    await expect.element(screen.getByText('Passwords do not match')).toBeVisible()
    await expect
      .element(page.getByRole('alertdialog'))
      .not.toBeInTheDocument()
    expect(updateMyPassword).not.toHaveBeenCalled()
  })

  it('calls the API only after confirmation and surfaces current password errors', async () => {
    vi.mocked(updateMyPassword).mockRejectedValue(
      new ApiError({
        status: 400,
        code: 'AUTH_CURRENT_PASSWORD_INVALID',
        message: 'Incorrect password',
      }),
    )
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')
    const screen = await render(renderPasswordTabElement())

    await screen
      .getByLabelText('当前密码', { exact: true })
      .fill('old-password-1')
    await screen
      .getByLabelText('新密码', { exact: true })
      .fill('new-password-1')
    await screen
      .getByLabelText('确认新密码', { exact: true })
      .fill('new-password-1')
    await screen.getByRole('button', { name: '更新密码' }).click()

    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog).toBeVisible()
    await page.getByRole('button', { name: '确认修改密码' }).click()

    await expect
      .poll(() => vi.mocked(updateMyPassword).mock.calls.length)
      .toBe(1)
    expect(vi.mocked(updateMyPassword).mock.calls[0]?.[0]).toEqual({
      current_password: 'old-password-1',
      new_password: 'new-password-1',
    })
    await expect.element(page.getByText('Incorrect password')).toBeVisible()
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('clears the session and redirects to login after a successful update', async () => {
    vi.mocked(updateMyPassword).mockResolvedValue({ message: 'ok' })
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')
    const screen = await render(renderPasswordTabElement())

    await screen
      .getByLabelText('当前密码', { exact: true })
      .fill('old-password-1')
    await screen
      .getByLabelText('新密码', { exact: true })
      .fill('new-password-1')
    await screen
      .getByLabelText('确认新密码', { exact: true })
      .fill('new-password-1')
    await screen.getByRole('button', { name: '更新密码' }).click()
    await page.getByRole('button', { name: '确认修改密码' }).click()

    await expect.poll(() => mockNavigate.mock.calls.length).toBe(1)
    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/auth/login',
      search: { reason: 'password_changed' },
      replace: true,
    })
    expect(useAuthStore.getState().accessToken).toBeNull()
  })
})
