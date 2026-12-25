/**
 * Repeatable frontend verification tests for Model Gateway vendor catalog & dynamic model discovery.
 *
 * NOTE ON SIMULATION SCOPE:
 * - All backend API calls (`gatewayApi.*` / `fetch`) in this test suite are mocked (SIMULATED).
 * - Node unit + SSR tests always run under `pnpm test` (`vitest run`, environment: node).
 * - Full interactive DOM + Radix Dialog + 390px narrow-viewport tests run in real Chromium
 *   when invoked with Vitest browser mode (`@vitest/browser-playwright` + `vitest-browser-react`).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api-client'
import { setLocale } from '@/lib/i18n'
import {
  api,
  gatewayApi,
  type DiscoverModelsResponse,
  type Provider,
  type VendorCatalogItem,
  type VendorCatalogResponse,
} from '@/modules/gateway/api/gateway'
import {
  VENDOR_CATALOG,
  inferVendorId,
  normalizeVendorCatalogItem,
  resolveChibiAvatar,
} from '@/modules/gateway/lib/vendors'
import {
  normalizeProviderRequestHeaders,
} from '@/modules/gateway/lib/request-headers'
import { ProvidersPage } from '@/modules/gateway/pages/ProvidersPage'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'

const SAMPLE_CATALOG_ITEM: VendorCatalogItem = {
  id: 'openai',
  label: 'OpenAI',
  label_zh: 'OpenAI',
  category: 'international',
  icon: '/vendor-icons/openai.svg',
  monochrome: true,
  protocol: 'openai_compatible',
  base_url: 'https://api.openai.com/v1',
  models: ['gpt-6.2-sol', 'gpt-6-luna', 'gpt-4.1', 'o4-mini', 'gpt-4o-mini'],
  model_details: [
    { id: 'gpt-6.2-sol', context_window: 922_000, max_output_tokens: 128_000, recommended: true },
    { id: 'gpt-6-luna', context_window: 922_000, max_output_tokens: 128_000, recommended: true },
  ],
  supports_model_discovery: true,
  requires_api_key_for_discovery: true,
  description: 'GPT-6, GPT-4.1 & o-series reasoning models',
  description_zh: 'GPT-6、GPT-4.1 与 o 系列推理模型',
}

const SAMPLE_CATALOG_RESPONSE: VendorCatalogResponse = {
  version: '2026.12',
  litellm_version: '1.112.2',
  vendors: [
    SAMPLE_CATALOG_ITEM,
    {
      id: 'anthropic',
      label: 'Anthropic',
      label_zh: 'Anthropic (Claude)',
      category: 'international',
      icon: '/vendor-icons/claude-color.svg',
      monochrome: false,
      protocol: 'anthropic',
      base_url: 'https://api.anthropic.com',
      models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5'],
      model_details: [
        { id: 'claude-opus-5-5', context_window: 1_000_000, max_output_tokens: 128_000, recommended: true },
        { id: 'claude-sonnet-5-5', context_window: 1_000_000, max_output_tokens: 128_000, recommended: true },
      ],
      supports_model_discovery: true,
      requires_api_key_for_discovery: true,
      description: 'Claude native Messages API via LiteLLM',
      description_zh: 'Claude 原生 Messages 协议（LiteLLM 适配）',
    },
  ],
}

function makeProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'OpenAI Production',
    slug: 'openai-prod',
    vendor: 'openai',
    protocol: 'openai_compatible',
    base_url: 'https://api.openai.com/v1',
    api_key_masked: 'sk-pr...9999',
    has_api_key: true,
    key_routing: 'order',
    sink_on_429: false,
    keys: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        provider_id: '11111111-1111-4111-8111-111111111111',
        label: 'Primary',
        api_key_masked: 'sk-pr...9999',
        request_headers: [],
        balance_request_headers: [],
        balance_url: '',
        balance_path: '',
        balance_method: 'GET',
        balance_token_masked: '',
        has_balance_token: false,
        low_balance_threshold: null,
        enabled: true,
        position: 0,
        weight: 1,
        request_count: 5,
        last_balance: null,
        last_balance_numeric: null,
        last_balance_detail: null,
        last_balance_error: null,
        last_balance_at: null,
        is_low_balance: false,
        in_cooldown: false,
        created_at: '2026-12-14T00:00:00Z',
      },
    ],
    models: ['gpt-6-luna', 'my-custom-finetune'],
    enabled: true,
    timeout_seconds: 30,
    extra_config: {},
    in_cooldown: false,
    created_at: '2026-12-14T00:00:00Z',
    updated_at: '2026-12-14T00:00:00Z',
    ...overrides,
  }
}

describe('Provider request header helpers', () => {
  it('trims populated request headers and drops blank rows', () => {
    expect(
      normalizeProviderRequestHeaders([
        { name: ' New-Api-User ', value: ' 294 ' },
        { name: '   ', value: 'ignored' },
        { name: 'X-Trace-Id', value: '' },
      ]),
    ).toEqual([
      { name: 'New-Api-User', value: '294' },
      { name: 'X-Trace-Id', value: '' },
    ])
  })
})

function setManagePermissions(canManage: boolean) {
  useAuthStore.setState({
    accessToken: 'test-token',
    tenantId: 'tenant-1',
    user: {
      id: 'user-1',
      email: 'tester@example.com',
      is_active: true,
      is_superuser: false,
      full_name: 'Tester',
    },
  })
  useContextStore.setState({
    permissions: canManage
      ? ['gateway:provider:list', 'gateway:provider:manage']
      : ['gateway:provider:list'],
  })
}

describe('vendors.ts catalog and normalization', () => {
  it('contains all 29 vendors with 2026 models and matching categories', () => {
    expect(VENDOR_CATALOG).toHaveLength(29)
    const byId = new Map(VENDOR_CATALOG.map((v) => [v.id, v]))
    expect(byId.size).toBe(29)

    expect(byId.get('openai')?.models).toContain('gpt-6.2-sol')
    expect(byId.get('openai')?.models).toContain('gpt-6-luna')
    expect(byId.get('anthropic')?.models).toContain('claude-opus-5-5')
    expect(byId.get('gemini')?.models).toContain('gemini-4-neon')
    expect(byId.get('deepseek')?.models).toContain('deepseek-v4-pro')
    expect(byId.get('qwen')?.models).toContain('qwen4-max')
    expect(byId.get('zhipu')?.models).toContain('glm-5.4')
    expect(byId.get('moonshot')?.models).toContain('kimi-k3.1-pro')
    expect(byId.get('minimax')?.models).toContain('MiniMax-M3.1-Flash')
    expect(byId.get('longcat')?.category).toBe('china')
    expect(byId.get('mimo')?.category).toBe('china')
    expect(byId.get('stepfun')?.category).toBe('china')
  })

  it('normalizes backend VendorCatalogItem snake_case fields into VendorPreset', () => {
    const preset = normalizeVendorCatalogItem(SAMPLE_CATALOG_ITEM)
    expect(preset.id).toBe('openai')
    expect(preset.labelZh).toBe('OpenAI')
    expect(preset.descriptionZh).toBe(SAMPLE_CATALOG_ITEM.description_zh)
    expect(preset.supportsModelDiscovery).toBe(true)
    expect(preset.requiresApiKeyForDiscovery).toBe(true)
    expect(preset.modelDetails).toHaveLength(2)
    expect(preset.modelDetails?.[0]?.context_window).toBe(922_000)
  })

  it('infers vendor IDs and chibi avatar keys accurately for 2026 models', () => {
    expect(inferVendorId(undefined, undefined, 'gpt-6-luna')).toBe('openai')
    expect(inferVendorId(undefined, undefined, 'claude-sonnet-5-5')).toBe('anthropic')
    expect(inferVendorId(undefined, undefined, 'gemini-4-neon')).toBe('gemini')
    expect(inferVendorId(undefined, undefined, 'deepseek-v4-pro')).toBe('deepseek')
    expect(inferVendorId(undefined, undefined, 'LongCat-Flash-Chat')).toBe('longcat')
    expect(inferVendorId(undefined, undefined, 'mimo-v2.6-pro')).toBe('mimo')
    expect(inferVendorId(undefined, undefined, 'step-3.7-flash')).toBe('stepfun')
    expect(inferVendorId('openrouter', 'or', 'openai/gpt-6.2-sol')).toBe('openrouter')

    const claudeAvatar = resolveChibiAvatar('anthropic/claude-sonnet-5-5', 'openrouter')
    const openaiAvatar = resolveChibiAvatar('openai/gpt-6.2-sol', 'openrouter')
    expect(claudeAvatar.primarySrc).toBeTruthy()
    expect(openaiAvatar.primarySrc).toBeTruthy()
    expect(claudeAvatar.primarySrc).not.toBe(openaiAvatar.primarySrc)
  })
})

describe('gatewayApi vendor catalog & model discovery endpoints (SIMULATED fetch)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('calls the exact backend endpoints and forwards AbortSignal', async () => {
    const calls: Array<{ url: string; method: string; body?: string; hasSignal: boolean }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method ?? 'GET',
          body: typeof init?.body === 'string' ? init.body : undefined,
          hasSignal: Boolean(init?.signal),
        })
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }),
    )

    const ac = new AbortController()
    await gatewayApi.getVendorCatalog()
    await gatewayApi.discoverModelsDraft(
      {
        protocol: 'openai_compatible',
        vendor: 'openai',
        base_url: 'https://api.openai.com/v1',
        api_key: 'sk-draft',
      },
      ac.signal,
    )
    await gatewayApi.discoverProviderModels('prov-123', ac.signal)

    expect(calls[0]).toMatchObject({ url: '/api/v1/gateway/vendor-catalog', method: 'GET' })
    expect(calls[1]).toMatchObject({
      url: '/api/v1/gateway/providers/discover-models',
      method: 'POST',
      hasSignal: true,
    })
    expect(JSON.parse(calls[1].body ?? '{}')).toEqual({
      protocol: 'openai_compatible',
      vendor: 'openai',
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-draft',
    })
    expect(calls[2]).toMatchObject({
      url: '/api/v1/gateway/providers/prov-123/models/discover',
      method: 'POST',
      hasSignal: true,
    })
  })
})

describe('ProvidersPage SSR smoke render', () => {
  it('renders provider card safely during SSR without throwing', () => {
    const html = renderToStaticMarkup(
      <ProvidersPage
        providers={[makeProvider()]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        onRefresh={async () => {}}
      />,
    )
    expect(html).toContain('OpenAI Production')
    expect(html).toContain('openai-prod')
    expect(html).toContain('gpt-6-luna')
    expect(html).toContain('my-custom-finetune')
    // Without manage permission (initial store state), read-only badge is rendered
    expect(html).toContain('只读权限')
  })
})

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined'

describe.runIf(isBrowser)('ProvidersPage interactive browser verification (SIMULATED API)', () => {
  beforeEach(() => {
    setLocale('en')
    setManagePermissions(true)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    const { cleanup } = await import('vitest-browser-react')
    await cleanup()
  })

  it('hides Add/Edit/Delete/Switch controls and shows Read-only badge without manage permission', async () => {
    const { render } = await import('vitest-browser-react')
    setManagePermissions(false)
    const screen = await render(
      <ProvidersPage
        providers={[makeProvider()]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        onRefresh={async () => {}}
      />,
    )
    await expect.element(screen.getByText('Read-only access')).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Add provider' })).not.toBeInTheDocument()
    await expect
      .element(screen.getByRole('button', { name: 'Edit OpenAI Production' }))
      .not.toBeInTheDocument()
    await expect
      .element(screen.getByRole('button', { name: 'Delete OpenAI Production' }))
      .not.toBeInTheDocument()
    await screen.unmount()
  })

  it('handles preset selection, offline hint, upstream discovery, search filter, merge vs replace, and stale notice', async () => {
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')

    const upstreamRes: DiscoverModelsResponse = {
      source: 'upstream',
      discovery_protocol: 'openai_models',
      endpoint_url: 'https://api.openai.com/v1/models',
      credential_source: 'draft_key',
      credential_masked: '',
      models: [
        {
          id: 'gpt-6.2-sol',
          display_name: null,
          owned_by: 'openai',
          context_window: 922_000,
          max_output_tokens: 128_000,
          source: 'upstream',
          recommended: true,
        },
        {
          id: 'gpt-6-luna',
          display_name: null,
          owned_by: 'openai',
          context_window: 922_000,
          max_output_tokens: 128_000,
          source: 'upstream',
          recommended: true,
        },
        {
          id: 'gpt-4.1-mini',
          display_name: null,
          owned_by: 'openai',
          context_window: 1_047_576,
          max_output_tokens: 32_768,
          source: 'upstream',
          recommended: false,
        },
      ],
      total: 3,
      latency_ms: 42,
      warning: null,
      warning_code: null,
      upstream_error: null,
    }

    const draftSpy = vi
      .spyOn(api, 'discoverModelsDraft')
      .mockResolvedValue(upstreamRes)

    const screen = await render(
      <ProvidersPage
        providers={[makeProvider()]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        catalogFallbackActive={true}
        onRefresh={async () => {}}
      />,
    )

    // Open Add Provider dialog
    await screen.getByRole('button', { name: 'Add provider' }).click()

    // Offline catalog fallback hint is displayed
    await expect
      .element(
        page.getByText('Using built-in vendor catalog (live catalog temporarily unavailable).'),
      )
      .toBeVisible()

    // Switch preset to Anthropic and back to OpenAI
    await page.getByRole('button', { name: /Anthropic/ }).click()
    const baseUrlInput = page.getByPlaceholder('https://api.openai.com/v1')
    await expect.element(baseUrlInput).toHaveValue('https://api.anthropic.com')

    await page.getByRole('button', { name: /OpenAI/ }).click()
    await expect.element(baseUrlInput).toHaveValue('https://api.openai.com/v1')

    // Put a custom model into textarea alongside gpt-6-luna so Merge vs Replace can be tested
    const modelsTextarea = page.getByPlaceholder('gpt-6.2-sol, gpt-6-luna')
    await modelsTextarea.fill('gpt-6-luna, custom-private-model')

    // Click Fetch Models
    await page.getByRole('button', { name: 'Fetch Models' }).click()
    expect(draftSpy).toHaveBeenCalledTimes(1)

    // Upstream success strip & badges visible
    await expect.element(page.getByText('Live from upstream · 3 models · 42ms')).toBeVisible()
    await expect.element(page.getByText('Draft key')).toBeVisible()
    await expect.element(page.getByText('922K').first()).toBeVisible()
    await expect.element(page.getByText('1M')).toBeVisible()

    // Filter with no matches -> Clear filter button restores list
    const searchInput = page.getByPlaceholder('Filter discovered models…')
    await searchInput.fill('no-such-model-xyz')
    await expect.element(page.getByText('No models match "no-such-model-xyz".')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filter' }).click()
    await expect.element(searchInput).toHaveValue('')

    // Filter for gpt-4.1-mini and select visible, then Merge (+1) preserving custom-private-model
    await searchInput.fill('gpt-4.1-mini')
    await page.getByRole('button', { name: 'Select visible' }).click()
    await page.getByRole('button', { name: 'Merge (+1)' }).click()
    await expect
      .element(modelsTextarea)
      .toHaveValue('gpt-6-luna, custom-private-model, gpt-4.1-mini')
    await expect.element(page.getByText('Merged 1 model(s). Total: 3.')).toBeVisible()

    // Replace all button warns about removing custom-private-model (removes 1)
    const replaceBtn = page.getByRole('button', { name: 'Replace all (2, removes 1)' })
    await expect.element(replaceBtn).toBeVisible()
    await replaceBtn.click()
    await expect.element(modelsTextarea).toHaveValue('gpt-6-luna, gpt-4.1-mini')

    // Modify Base URL after fetch -> stale notice appears
    await baseUrlInput.fill('https://relay.example.com/v1')
    await expect
      .element(
        page.getByText(
          'Endpoint, protocol, or vendor changed since last fetch. Fetch again to refresh.',
        ),
      )
      .toBeVisible()

    await screen.unmount()
  })

  it('clears discovery search on Escape without closing the Radix Dialog', async () => {
    const { render } = await import('vitest-browser-react')
    const { page, userEvent } = await import('vitest/browser')

    vi.spyOn(api, 'discoverModelsDraft').mockResolvedValue({
      source: 'upstream',
      discovery_protocol: 'openai_models',
      endpoint_url: 'https://api.openai.com/v1/models',
      credential_source: 'none',
      credential_masked: '',
      models: [{ id: 'gpt-6-luna', source: 'upstream', recommended: true }],
      total: 1,
      latency_ms: 10,
      warning: null,
      warning_code: null,
      upstream_error: null,
    })

    const screen = await render(
      <ProvidersPage
        providers={[makeProvider()]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        onRefresh={async () => {}}
      />,
    )

    await screen.getByRole('button', { name: 'Add provider' }).click()
    await page.getByRole('button', { name: 'Fetch Models' }).click()
    const searchInput = page.getByPlaceholder('Filter discovered models…')
    await searchInput.fill('no-such-model')
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await expect.element(searchInput).toHaveValue('')
  })

  it('dispatches stored-key vs draft endpoint in Edit mode and renders fallback, 400, and 403 states', async () => {
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')

    const provider = makeProvider()
    const savedSpy = vi
      .spyOn(api, 'discoverProviderModels')
      .mockResolvedValueOnce({
        source: 'catalog_fallback',
        discovery_protocol: 'openai_models',
        endpoint_url: 'https://api.openai.com/v1/models',
        credential_source: 'stored_key',
        credential_masked: 'sk-pr...9999',
        models: [
          {
            id: 'gpt-6-luna',
            source: 'catalog',
            recommended: true,
            context_window: 922_000,
          },
        ],
        total: 1,
        latency_ms: 85,
        warning: 'Upstream authentication failed',
        warning_code: 'UPSTREAM_AUTH_FAILED',
        upstream_error: 'HTTP 401: invalid_api_key',
      })

    const draftSpy = vi
      .spyOn(api, 'discoverModelsDraft')
      .mockRejectedValueOnce(
        new ApiError({
          status: 400,
          code: 'UPSTREAM_URL_BLOCKED',
          message: 'UPSTREAM_URL_BLOCKED: blocked',
        }),
      )
      .mockRejectedValueOnce(
        new ApiError({
          status: 403,
          code: 'USER_FORBIDDEN',
          message: 'Forbidden',
        }),
      )

    const screen = await render(
      <ProvidersPage
        providers={[provider]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        onRefresh={async () => {}}
      />,
    )

    // Open Edit modal
    await screen.getByRole('button', { name: 'Edit OpenAI Production' }).click()

    // Unchanged endpoint/protocol -> calls discoverProviderModels(provider.id)
    await page.getByRole('button', { name: 'Fetch Models' }).click()
    expect(savedSpy).toHaveBeenCalledWith(provider.id, expect.any(AbortSignal))
    await expect
      .element(page.getByText('Upstream authentication failed — showing fallback catalog'))
      .toBeVisible()
    await expect.element(page.getByText('Stored key (sk-pr...9999)')).toBeVisible()
    await expect.element(page.getByText('HTTP 401: invalid_api_key')).toBeVisible()

    // Modify base URL -> calls discoverModelsDraft with provider_id and shows 400 SSRF error
    const baseUrlInput = page.getByPlaceholder('https://api.openai.com/v1')
    await baseUrlInput.fill('http://169.254.169.254/v1')
    await page.getByRole('button', { name: 'Fetch Models' }).first().click()
    expect(draftSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        base_url: 'http://169.254.169.254/v1',
        provider_id: provider.id,
      }),
      expect.any(AbortSignal),
    )
    await expect
      .element(page.getByText('This upstream Base URL is blocked by server security policy.'))
      .toBeVisible()

    // Retry -> triggers 403 permission denied message
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect
      .element(page.getByText('You do not have permission to discover models for providers.'))
      .toBeVisible()

    await screen.unmount()
  })

  it('saves per-key request headers, balance query config, method, and threshold', async () => {
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')

    const createSpy = vi.spyOn(api, 'createProvider').mockResolvedValue(makeProvider())

    const screen = await render(
      <ProvidersPage
        providers={[]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        onRefresh={async () => {}}
      />,
    )

    await screen.getByRole('button', { name: 'Add provider' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabelText('Key 1 API key').fill('sk-test-key')
    await dialog.getByText(/Key 1 settings/).click()
    await dialog.getByRole('button', { name: /Key 1: Add header/ }).click()
    await dialog.getByLabelText('Key 1 header name 1').fill('New-Api-User')
    await dialog.getByLabelText('Key 1 header value 1').fill('294')
    await dialog
      .getByRole('button', { name: /Key 1: Add balance header/ })
      .click()
    await dialog
      .getByLabelText('Key 1 balance header name 1')
      .fill('Authorization')
    await dialog
      .getByLabelText('Key 1 balance header value 1')
      .fill('raw-balance-token')
    await dialog
      .getByRole('button', { name: /Key 1: Add balance header/ })
      .click()
    await dialog
      .getByLabelText('Key 1 balance header name 2')
      .fill('New-Api-User')
    await dialog.getByLabelText('Key 1 balance header value 2').fill('294')
    await dialog
      .getByLabelText('Key 1 Balance Query URL')
      .fill('https://tokens.store/api/enterprise/companies/c_510b3ed7a6db4267/wallet/my')
    await dialog.getByLabelText('Key 1 JSON Path').fill('data.personalBalance')
    await dialog.getByRole('button', { name: 'Key 1: POST' }).click()
    await dialog.getByLabelText('Key 1 Low-Balance Alert Threshold').fill('10')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    expect(createSpy).toHaveBeenCalledTimes(1)
    const payload = createSpy.mock.calls[0][0] as Record<string, unknown>
    expect(payload).not.toHaveProperty('request_headers')
    expect(payload).not.toHaveProperty('balance_request_headers')
    expect(payload).not.toHaveProperty('balance_method')
    expect(payload).not.toHaveProperty('low_balance_threshold')
    expect(payload.keys).toEqual([
      expect.objectContaining({
        api_key: 'sk-test-key',
        request_headers: [{ name: 'New-Api-User', value: '294' }],
        balance_request_headers: [
          { name: 'Authorization', value: 'raw-balance-token' },
          { name: 'New-Api-User', value: '294' },
        ],
        balance_url: 'https://tokens.store/api/enterprise/companies/c_510b3ed7a6db4267/wallet/my',
        balance_path: 'data.personalBalance',
        balance_method: 'POST',
        low_balance_threshold: 10,
      }),
    ])

    await screen.unmount()
  })

  it('keeps two keys in the same provider on independent key-level configs', async () => {
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')

    const createSpy = vi.spyOn(api, 'createProvider').mockResolvedValue(makeProvider())

    const screen = await render(
      <ProvidersPage
        providers={[]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        onRefresh={async () => {}}
      />,
    )

    await screen.getByRole('button', { name: 'Add provider' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabelText('Key 1 API key').fill('sk-first-key')
    await dialog.getByRole('button', { name: 'Add another API key' }).click()
    await dialog.getByLabelText('Key 2 API key').fill('sk-second-key')

    await dialog.getByText(/Key 1 settings/).click()
    await dialog.getByRole('button', { name: /Key 1: Add header/ }).click()
    await dialog.getByLabelText('Key 1 header name 1').fill('X-Model-1')
    await dialog.getByLabelText('Key 1 header value 1').fill('model-1')
    await dialog
      .getByRole('button', { name: /Key 1: Add balance header/ })
      .click()
    await dialog
      .getByLabelText('Key 1 balance header name 1')
      .fill('Authorization')
    await dialog
      .getByLabelText('Key 1 balance header value 1')
      .fill('raw-balance-1')
    await dialog.getByRole('button', { name: 'Key 1: GET' }).click()
    await dialog.getByLabelText('Key 1 Low-Balance Alert Threshold').fill('5')

    await dialog.getByText(/Key 2 settings/).click()
    await dialog.getByRole('button', { name: /Key 2: Add header/ }).click()
    await dialog.getByLabelText('Key 2 header name 1').fill('X-Model-2')
    await dialog.getByLabelText('Key 2 header value 1').fill('model-2')
    await dialog
      .getByRole('button', { name: /Key 2: Add balance header/ })
      .click()
    await dialog
      .getByLabelText('Key 2 balance header name 1')
      .fill('New-Api-User')
    await dialog
      .getByLabelText('Key 2 balance header value 1')
      .fill('302')
    await dialog.getByRole('button', { name: 'Key 2: POST' }).click()
    await dialog.getByLabelText('Key 2 Low-Balance Alert Threshold').fill('20')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    expect(createSpy).toHaveBeenCalledTimes(1)
    const payload = createSpy.mock.calls[0][0] as {
      keys: Array<Record<string, unknown>>
    }
    expect(payload.keys).toHaveLength(2)
    expect(payload.keys[0]).toMatchObject({
      api_key: 'sk-first-key',
      request_headers: [{ name: 'X-Model-1', value: 'model-1' }],
      balance_request_headers: [
        { name: 'Authorization', value: 'raw-balance-1' },
      ],
      balance_method: 'GET',
      low_balance_threshold: 5,
    })
    expect(payload.keys[1]).toMatchObject({
      api_key: 'sk-second-key',
      request_headers: [{ name: 'X-Model-2', value: 'model-2' }],
      balance_request_headers: [{ name: 'New-Api-User', value: '302' }],
      balance_method: 'POST',
      low_balance_threshold: 20,
    })

    await screen.unmount()
  })

  it('renders cleanly at 390px mobile viewport without horizontal overflow and maintains >=44px touch targets', async () => {
    const { render } = await import('vitest-browser-react')
    const { page } = await import('vitest/browser')

    await page.viewport(390, 844)

    vi.spyOn(api, 'discoverModelsDraft').mockResolvedValue({
      source: 'upstream',
      discovery_protocol: 'openai_models',
      endpoint_url: 'https://api.openai.com/v1/models',
      credential_source: 'none',
      credential_masked: '',
      models: [
        {
          id: 'accounts/fireworks/models/deepseek-v4-pro-very-long-model-identifier',
          source: 'upstream',
          recommended: true,
          context_window: 1_000_000,
        },
      ],
      total: 1,
      latency_ms: 18,
      warning: null,
      warning_code: null,
      upstream_error: null,
    })

    const screen = await render(
      <ProvidersPage
        providers={[makeProvider()]}
        vendorCatalog={SAMPLE_CATALOG_RESPONSE}
        onRefresh={async () => {}}
      />,
    )

    await screen.getByRole('button', { name: 'Add provider' }).click()
    await page.getByRole('button', { name: 'Fetch Models' }).click()
    await expect.element(page.getByText('Live from upstream · 1 models · 18ms')).toBeVisible()

    const dialogEl = document.querySelector('[role="dialog"]') as HTMLElement | null
    expect(dialogEl).not.toBeNull()
    if (dialogEl) {
      expect(dialogEl.scrollWidth).toBeLessThanOrEqual(dialogEl.clientWidth + 2)
    }

    const rowLabel = document.querySelector('[role="group"][aria-label="Discovered models"] label') as HTMLElement | null
    expect(rowLabel).not.toBeNull()
    if (rowLabel) {
      expect(rowLabel.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    }

    await screen.unmount()
  })
})
