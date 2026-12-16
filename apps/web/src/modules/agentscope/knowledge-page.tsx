import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { AgentPagesNav } from './agent-pages-nav'
import { listCredentials } from './api/credentials'
import {
  addKnowledgeDocument,
  clampKnowledgeTopK,
  createKnowledgeBase,
  deleteKnowledgeBase,
  deleteKnowledgeDocument,
  formatPlatformFileSize,
  issueKnowledgeDocumentDownload,
  listKnowledgeBases,
  listKnowledgeDocuments,
  listPlatformFiles,
  resolveSignedDownloadUrl,
  searchKnowledgeBases,
  updateKnowledgeBase,
  type KnowledgeBasePublic,
  type KnowledgeDocumentPublic,
  type KnowledgeSearchResponse,
} from './api/knowledge'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from './api/request-meta'
import { ModelSelector } from './model-selector'
import {
  computeAgentScopePermissions,
  type ResourceScope,
} from './permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from './shared-badges'

type ScopeFilter = 'all' | ResourceScope

interface KbFormState {
  mode: 'create' | 'edit'
  target?: KnowledgeBasePublic
  name: string
  description: string
  scope: ResourceScope
  embeddingCredentialId: string
  embeddingModel: string
  fieldErrorName: string | null
  generalError: string | null
  errorRequestId?: string | null
}

interface DocFormState {
  kbId: string
  kbName: string
  kbScope: ResourceScope
  title: string
  scope: ResourceScope
  fileAssetId: string
  fileFilter: string
  contentText: string
  fieldErrorTitle: string | null
  fieldErrorContent: string | null
  generalError: string | null
  errorRequestId?: string | null
}

function emptyKbForm(): KbFormState {
  return {
    mode: 'create',
    name: '',
    description: '',
    scope: 'personal',
    embeddingCredentialId: '',
    embeddingModel: '',
    fieldErrorName: null,
    generalError: null,
    errorRequestId: null,
  }
}

export function KnowledgePage({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspace = useActiveWorkspace()
  const queryClient = useQueryClient()

  const searchInputId = useId()
  const topKSelectId = useId()
  const searchKbSelectId = useId()
  const kbNameId = useId()
  const kbDescId = useId()
  const kbScopeId = useId()
  const docTitleId = useId()
  const docScopeId = useId()
  const docFileFilterId = useId()
  const docFileSelectId = useId()
  const docContentId = useId()

  const perms = computeAgentScopePermissions({
    permissions,
    isSuperuser: Boolean(user?.is_superuser),
    workspace: activeWorkspace,
  })

  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all')
  const [selectedKbId, setSelectedKbId] = useState<string | null>(null)
  const [kbForm, setKbForm] = useState<KbFormState | null>(null)
  const [docForm, setDocForm] = useState<DocFormState | null>(null)
  const [deleteKbTarget, setDeleteKbTarget] =
    useState<KnowledgeBasePublic | null>(null)
  const [deleteDocTarget, setDeleteDocTarget] =
    useState<KnowledgeDocumentPublic | null>(null)
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [searchKbId, setSearchKbId] = useState('')
  const [searchTopK, setSearchTopK] = useState(5)
  const [searchResult, setSearchResult] =
    useState<KnowledgeSearchResponse | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searchRequestId, setSearchRequestId] = useState<string | null>(null)

  const basesKey = synapseQueryKey(
    user?.id,
    tenantId,
    workspaceId,
    'agentscope',
    'knowledge-bases',
    {},
  )

  const basesQuery = useQuery({
    queryKey: basesKey,
    queryFn: () => listKnowledgeBases({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const credentialsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'credentials',
    ),
    queryFn: () => listCredentials({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const allBases = basesQuery.data?.items ?? []
  const filteredBases = allBases.filter((item) =>
    scopeFilter === 'all' ? true : item.scope === scopeFilter,
  )
  const activeKb =
    filteredBases.find((item) => item.id === selectedKbId) ??
    filteredBases[0] ??
    null

  const docsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'knowledge-documents',
      activeKb?.id ?? '',
    ),
    queryFn: () =>
      listKnowledgeDocuments({
        workspaceId,
        kbId: activeKb!.id,
      }),
    enabled: Boolean(workspaceId && perms.canRead && activeKb?.id),
  })

  const platformFilesQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'platform-files',
      docForm?.fileFilter ?? '',
    ),
    queryFn: () =>
      listPlatformFiles({
        workspaceId,
        q: docForm?.fileFilter,
      }),
    enabled: Boolean(workspaceId && perms.canRead && docForm),
  })

  const saveKbMutation = useMutation({
    mutationFn: async (state: KbFormState) => {
      const requestId = createClientRequestId()
      const credId = state.embeddingCredentialId.trim() || null
      const model = credId ? state.embeddingModel.trim() || null : null
      if (state.mode === 'create') {
        return createKnowledgeBase({
          workspaceId,
          requestId,
          body: {
            name: state.name.trim(),
            description: state.description.trim(),
            scope: state.scope,
            embedding_credential_id: credId,
            embedding_model: model,
          },
        })
      }
      return updateKnowledgeBase({
        workspaceId,
        kbId: state.target!.id,
        requestId,
        body: {
          name: state.name.trim(),
          description: state.description.trim(),
          embedding_credential_id: credId,
          embedding_model: model,
        },
      })
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: basesKey })
      setSelectedKbId(saved.id)
      setKbForm(null)
      toast.success(`知识库「${saved.name}」已保存`)
    },
    onError: (err) => {
      const requestId = extractErrorRequestId(err)
      const message = formatApiErrorMessage(err, '保存知识库失败')
      setKbForm((prev) =>
        prev
          ? {
              ...prev,
              generalError: message,
              errorRequestId: requestId,
            }
          : prev,
      )
    },
  })

  const deleteKbMutation = useMutation({
    mutationFn: (kb: KnowledgeBasePublic) =>
      deleteKnowledgeBase({ workspaceId, kbId: kb.id }),
    onSuccess: async (_res, kb) => {
      await queryClient.invalidateQueries({ queryKey: basesKey })
      if (selectedKbId === kb.id) {
        setSelectedKbId(null)
      }
      setDeleteKbTarget(null)
      toast.success(`知识库「${kb.name}」已删除`)
    },
    onError: (err) => {
      toast.error(formatApiErrorMessage(err, '删除知识库失败'))
      setDeleteKbTarget(null)
    },
  })

  const addDocMutation = useMutation({
    mutationFn: async (state: DocFormState) => {
      const requestId = createClientRequestId()
      return addKnowledgeDocument({
        workspaceId,
        kbId: state.kbId,
        requestId,
        body: {
          title: state.title.trim(),
          scope: state.scope,
          file_asset_id: state.fileAssetId.trim() || null,
          content_text: state.contentText.trim(),
        },
      })
    },
    onSuccess: async (saved, state) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: basesKey }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'knowledge-documents',
            state.kbId,
          ),
        }),
      ])
      setDocForm(null)
      toast.success(`文档「${saved.title}」已添加到知识库`)
    },
    onError: (err) => {
      const requestId = extractErrorRequestId(err)
      const message = formatApiErrorMessage(err, '添加知识文档失败')
      setDocForm((prev) =>
        prev
          ? {
              ...prev,
              generalError: message,
              errorRequestId: requestId,
            }
          : prev,
      )
    },
  })

  const deleteDocMutation = useMutation({
    mutationFn: (doc: KnowledgeDocumentPublic) =>
      deleteKnowledgeDocument({
        workspaceId,
        kbId: doc.knowledge_base_id,
        docId: doc.id,
      }),
    onSuccess: async (_res, doc) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: basesKey }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'knowledge-documents',
            doc.knowledge_base_id,
          ),
        }),
      ])
      setDeleteDocTarget(null)
      toast.success(`文档「${doc.title}」已移除`)
    },
    onError: (err) => {
      toast.error(formatApiErrorMessage(err, '删除文档失败'))
      setDeleteDocTarget(null)
    },
  })

  const searchMutation = useMutation({
    mutationFn: () => {
      const requestId = createClientRequestId()
      return searchKnowledgeBases({
        workspaceId,
        requestId,
        body: {
          query: searchQuery.trim(),
          knowledge_base_id: searchKbId || null,
          top_k: clampKnowledgeTopK(searchTopK),
        },
      })
    },
    onSuccess: (data) => {
      setSearchResult(data)
      setSearchError(null)
      setSearchRequestId(null)
    },
    onError: (err) => {
      setSearchError(formatApiErrorMessage(err, '知识库检索失败'))
      setSearchRequestId(extractErrorRequestId(err) ?? null)
    },
  })

  const handleDownloadDocument = async (doc: KnowledgeDocumentPublic) => {
    setDownloadingDocId(doc.id)
    try {
      const signed = await issueKnowledgeDocumentDownload({
        workspaceId,
        kbId: doc.knowledge_base_id,
        docId: doc.id,
      })
      const targetUrl = resolveSignedDownloadUrl(signed.download_url)
      window.open(targetUrl, '_blank', 'noopener,noreferrer')
      toast.success(
        `已生成临时签名链接（${signed.expires_in_seconds}s 内有效）：${signed.original_name}`,
      )
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? formatApiErrorMessage(err, '获取安全下载链接失败')
          : '获取安全下载链接失败',
      )
    } finally {
      setDownloadingDocId((prev) => (prev === doc.id ? null : prev))
    }
  }

  const openCreateKb = () => setKbForm(emptyKbForm())

  const openEditKb = (kb: KnowledgeBasePublic) => {
    setKbForm({
      mode: 'edit',
      target: kb,
      name: kb.name,
      description: kb.description,
      scope: kb.scope,
      embeddingCredentialId: kb.embedding_credential_id ?? '',
      embeddingModel: kb.embedding_model ?? '',
      fieldErrorName: null,
      generalError: null,
      errorRequestId: null,
    })
  }

  const openAddDoc = (kb: KnowledgeBasePublic) => {
    setDocForm({
      kbId: kb.id,
      kbName: kb.name,
      kbScope: kb.scope,
      title: '',
      scope: kb.scope,
      fileAssetId: '',
      fileFilter: '',
      contentText: '',
      fieldErrorTitle: null,
      fieldErrorContent: null,
      generalError: null,
      errorRequestId: null,
    })
  }

  const submitKbForm = () => {
    if (!kbForm) return
    const trimmedName = kbForm.name.trim()
    if (!trimmedName || trimmedName.length > 120) {
      setKbForm((prev) =>
        prev ? { ...prev, fieldErrorName: '知识库名称需为 1–120 个字符' } : prev,
      )
      return
    }
    if (kbForm.embeddingCredentialId && !kbForm.embeddingModel.trim()) {
      setKbForm((prev) =>
        prev
          ? {
              ...prev,
              generalError: '已选择模型网关凭据，请继续选择有效的 Embedding 模型',
            }
          : prev,
      )
      return
    }
    saveKbMutation.mutate({
      ...kbForm,
      fieldErrorName: null,
      generalError: null,
      errorRequestId: null,
    })
  }

  const submitDocForm = () => {
    if (!docForm) return
    const trimmedTitle = docForm.title.trim()
    const trimmedContent = docForm.contentText.trim()
    if (!trimmedTitle || trimmedTitle.length > 200) {
      setDocForm((prev) =>
        prev ? { ...prev, fieldErrorTitle: '文档标题需为 1–200 个字符' } : prev,
      )
      return
    }
    if (!docForm.fileAssetId && !trimmedContent) {
      setDocForm((prev) =>
        prev
          ? {
              ...prev,
              fieldErrorContent: '请关联平台文件资产或填写文档正文内容',
            }
          : prev,
      )
      return
    }
    addDocMutation.mutate({
      ...docForm,
      fieldErrorTitle: null,
      fieldErrorContent: null,
      generalError: null,
      errorRequestId: null,
    })
  }

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!searchQuery.trim()) {
      setSearchError('请输入检索关键词')
      setSearchRequestId(null)
      return
    }
    searchMutation.mutate()
  }

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
        <AgentPagesNav workspaceId={workspaceId} />
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const allCredentials = credentialsQuery.data?.items ?? []
  const selectableCredentials = kbForm
    ? kbForm.scope === 'workspace'
      ? allCredentials.filter((c) => c.scope === 'workspace')
      : allCredentials
    : allCredentials
  const documents = docsQuery.data?.items ?? []
  const platformFiles = platformFilesQuery.data?.items ?? []

  return (
    <div className='mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <h1 className='text-2xl font-semibold tracking-tight'>权限知识库</h1>
          <p className='text-sm text-muted-foreground'>
            在当前工作空间按空间共享或个人私有作用域管理知识库、关联租户平台文件生成短期签名下载，并在智能体对话时按成员权限过滤检索片段。
          </p>
        </div>

        {perms.canConfigure && (
          <Button
            type='button'
            onClick={openCreateKb}
            className='min-h-11 shrink-0 gap-1.5'
          >
            <Plus className='size-4' aria-hidden='true' />
            <span>新建知识库</span>
          </Button>
        )}
      </div>

      <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='flex items-center gap-2 text-base'>
            <Search className='size-4' aria-hidden='true' />
            <span>权限隔离检索预览</span>
          </CardTitle>
          <CardDescription>
            仅返回当前成员在当前工作空间可见（空间共享或本人私有）的知识库与文档命中片段。
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          <form
            onSubmit={handleSearchSubmit}
            className='grid gap-3 md:grid-cols-12 md:items-end'
          >
            <div className='space-y-1.5 md:col-span-6'>
              <Label htmlFor={searchInputId}>检索关键词</Label>
              <Input
                id={searchInputId}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder='输入规范关键词、错误码或文档主题…'
                className='min-h-11'
              />
            </div>

            <div className='space-y-1.5 md:col-span-3'>
              <Label htmlFor={searchKbSelectId}>限定知识库</Label>
              <select
                id={searchKbSelectId}
                value={searchKbId}
                onChange={(e) => setSearchKbId(e.target.value)}
                className='border-input bg-background flex min-h-11 w-full rounded-md border px-3 py-2 text-sm'
              >
                <option value=''>全部可见知识库</option>
                {allBases.map((kb) => (
                  <option key={kb.id} value={kb.id}>
                    {kb.name}（{kb.scope === 'workspace' ? '共享' : '私有'}）
                  </option>
                ))}
              </select>
            </div>

            <div className='space-y-1.5 md:col-span-1'>
              <Label htmlFor={topKSelectId}>条数</Label>
              <select
                id={topKSelectId}
                value={String(searchTopK)}
                onChange={(e) =>
                  setSearchTopK(clampKnowledgeTopK(Number(e.target.value)))
                }
                className='border-input bg-background flex min-h-11 w-full rounded-md border px-2 py-2 text-sm'
              >
                <option value='5'>5</option>
                <option value='10'>10</option>
                <option value='20'>20</option>
              </select>
            </div>

            <div className='md:col-span-2'>
              <Button
                type='submit'
                disabled={searchMutation.isPending}
                className='min-h-11 w-full gap-1.5'
              >
                {searchMutation.isPending ? (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                ) : (
                  <Search className='size-4' aria-hidden='true' />
                )}
                <span>执行检索</span>
              </Button>
            </div>
          </form>

          {searchError && (
            <Alert variant='destructive' role='alert'>
              <AlertTitle>检索失败</AlertTitle>
              <AlertDescription>
                <p>{searchError}</p>
                <RequestIdCopyLine requestId={searchRequestId} />
              </AlertDescription>
            </Alert>
          )}

          {searchResult && (
            <div className='space-y-2.5'>
              <p className='text-xs text-muted-foreground'>
                关键词「{searchResult.query}」共命中 {searchResult.total} 条可见片段：
              </p>
              {searchResult.hits.length === 0 ? (
                <p className='rounded-md border border-dashed p-3 text-sm text-muted-foreground'>
                  当前可见知识库下没有匹配的文档片段。
                </p>
              ) : (
                <div className='space-y-2'>
                  {searchResult.hits.map((hit) => (
                    <div
                      key={`${hit.knowledge_base_id}-${hit.document_id}`}
                      className='flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between'
                    >
                      <div className='min-w-0 space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='font-medium break-words'>
                            {hit.title}
                          </span>
                          <ScopeBadge scope={hit.scope} />
                          <Badge variant='outline'>
                            {hit.knowledge_base_name}
                          </Badge>
                          <span className='text-xs text-muted-foreground'>
                            相关度 {hit.score}
                          </span>
                        </div>
                        <p className='text-sm text-muted-foreground break-words'>
                          {hit.snippet}
                        </p>
                      </div>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={() => setSelectedKbId(hit.knowledge_base_id)}
                        className='min-h-11 shrink-0'
                      >
                        定位所在库
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <div className='flex flex-wrap items-center gap-2'>
        {(
          [
            { value: 'all', label: `全部 (${allBases.length})` },
            {
              value: 'workspace',
              label: `空间共享 (${allBases.filter((i) => i.scope === 'workspace').length})`,
            },
            {
              value: 'personal',
              label: `个人私有 (${allBases.filter((i) => i.scope === 'personal').length})`,
            },
          ] as const
        ).map((opt) => (
          <Button
            key={opt.value}
            type='button'
            size='sm'
            variant={scopeFilter === opt.value ? 'secondary' : 'outline'}
            onClick={() => setScopeFilter(opt.value)}
            className='min-h-11'
          >
            {opt.label}
          </Button>
        ))}
      </div>

      {basesQuery.isLoading ? (
        <div className='space-y-3'>
          <Skeleton className='h-32 w-full' />
          <Skeleton className='h-32 w-full' />
        </div>
      ) : basesQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载知识库失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>{formatApiErrorMessage(basesQuery.error, '无法获取知识库列表')}</p>
            <RequestIdCopyLine requestId={extractErrorRequestId(basesQuery.error)} />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void basesQuery.refetch()}
              className='min-h-11 gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : allBases.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-base'>
              <BookOpen className='size-4' aria-hidden='true' />
              <span>尚未创建知识库</span>
            </CardTitle>
            <CardDescription>
              创建空间共享知识库或个人私有知识库，并上传正文或关联平台文件供智能体工具安全检索。
            </CardDescription>
          </CardHeader>
          {perms.canConfigure && (
            <CardContent>
              <Button
                type='button'
                onClick={openCreateKb}
                className='min-h-11 gap-1.5'
              >
                <Plus className='size-4' aria-hidden='true' />
                <span>新建第一个知识库</span>
              </Button>
            </CardContent>
          )}
        </Card>
      ) : filteredBases.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-start gap-3 py-6 text-sm text-muted-foreground'>
            <p>当前作用域筛选下暂无可见知识库。</p>
            <Button
              type='button'
              variant='outline'
              onClick={() => setScopeFilter('all')}
              className='min-h-11'
            >
              查看全部知识库
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className='grid gap-4 lg:grid-cols-12'>
          <div className='space-y-3 lg:col-span-5'>
            {filteredBases.map((kb) => {
              const isSelected = activeKb?.id === kb.id
              return (
                <Card
                  key={kb.id}
                  className={isSelected ? 'border-primary ring-1 ring-primary/30' : ''}
                >
                  <CardHeader className='space-y-2 pb-3'>
                    <div className='flex flex-wrap items-start justify-between gap-2'>
                      <div className='min-w-0 space-y-1'>
                        <CardTitle className='text-base break-words'>
                          {kb.name}
                        </CardTitle>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <ScopeBadge scope={kb.scope} />
                          <Badge variant='outline'>
                            文档 {kb.document_count ?? 0}
                          </Badge>
                        </div>
                      </div>
                      <Button
                        type='button'
                        size='sm'
                        variant={isSelected ? 'secondary' : 'outline'}
                        onClick={() => setSelectedKbId(kb.id)}
                        className='min-h-11 shrink-0'
                      >
                        {isSelected ? '当前选中' : '查看文档'}
                      </Button>
                    </div>
                    {kb.description && (
                      <CardDescription className='break-words'>
                        {kb.description}
                      </CardDescription>
                    )}
                  </CardHeader>
                  <CardContent className='space-y-3 pt-0 text-xs text-muted-foreground'>
                    <div className='space-y-1'>
                      <p>创建者：{kb.owner_display_name}</p>
                      {kb.embedding_credential_name && (
                        <p>
                          向量凭据：{kb.embedding_credential_name}
                          {kb.embedding_model ? ` · ${kb.embedding_model}` : ''}
                        </p>
                      )}
                    </div>
                    {(kb.can_edit || kb.can_delete) && (
                      <div className='flex flex-wrap gap-2'>
                        {kb.can_edit && (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => openEditKb(kb)}
                            className='min-h-11 gap-1.5'
                          >
                            <Pencil className='size-3.5' aria-hidden='true' />
                            <span>编辑</span>
                          </Button>
                        )}
                        {kb.can_delete && (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            onClick={() => setDeleteKbTarget(kb)}
                            className='min-h-11 gap-1.5 text-destructive hover:text-destructive'
                          >
                            <Trash2 className='size-3.5' aria-hidden='true' />
                            <span>删除</span>
                          </Button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>

          <div className='lg:col-span-7'>
            {activeKb && (
              <Card>
                <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
                  <div className='min-w-0 space-y-1'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <CardTitle className='text-lg break-words'>
                        {activeKb.name}
                      </CardTitle>
                      <ScopeBadge scope={activeKb.scope} />
                    </div>
                    <CardDescription>
                      {activeKb.description || '管理该知识库下的结构化文本或已绑定平台文件文档。'}
                    </CardDescription>
                  </div>
                  {activeKb.can_edit && (
                    <Button
                      type='button'
                      size='sm'
                      onClick={() => openAddDoc(activeKb)}
                      className='min-h-11 shrink-0 gap-1.5'
                    >
                      <Plus className='size-4' aria-hidden='true' />
                      <span>添加文档</span>
                    </Button>
                  )}
                </CardHeader>
                <CardContent className='space-y-3'>
                  {docsQuery.isLoading ? (
                    <div className='space-y-2'>
                      <Skeleton className='h-20 w-full' />
                      <Skeleton className='h-20 w-full' />
                    </div>
                  ) : docsQuery.isError ? (
                    <Alert variant='destructive' role='alert'>
                      <AlertTitle>加载文档列表失败</AlertTitle>
                      <AlertDescription className='space-y-2'>
                        <p>
                          {formatApiErrorMessage(docsQuery.error, '无法加载知识库文档')}
                        </p>
                        <RequestIdCopyLine
                          requestId={extractErrorRequestId(docsQuery.error)}
                        />
                      </AlertDescription>
                    </Alert>
                  ) : documents.length === 0 ? (
                    <div className='flex flex-col items-start gap-3 rounded-md border border-dashed p-5 text-sm text-muted-foreground'>
                      <div className='flex items-center gap-2 font-medium text-foreground'>
                        <FolderOpen className='size-4' aria-hidden='true' />
                        <span>当前知识库暂无文档</span>
                      </div>
                      <p>
                        可以粘贴规范正文或从当前租户的平台文件库中挑选文件资产建立索引记录。
                      </p>
                      {activeKb.can_edit && (
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={() => openAddDoc(activeKb)}
                          className='min-h-11 gap-1.5'
                        >
                          <Plus className='size-4' aria-hidden='true' />
                          <span>添加第一篇文档</span>
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div className='space-y-2.5'>
                      {documents.map((doc) => (
                        <div
                          key={doc.id}
                          className='flex flex-col gap-3 rounded-md border p-3.5'
                        >
                          <div className='flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between'>
                            <div className='min-w-0 space-y-1'>
                              <div className='flex flex-wrap items-center gap-2'>
                                <FileText
                                  className='size-4 shrink-0 text-muted-foreground'
                                  aria-hidden='true'
                                />
                                <span className='font-medium break-words'>
                                  {doc.title}
                                </span>
                                <ScopeBadge scope={doc.scope} />
                                <Badge variant='outline'>
                                  {doc.chunk_count} 分片
                                </Badge>
                              </div>
                              <p className='text-xs text-muted-foreground'>
                                创建者：{doc.owner_display_name}
                                {doc.file_asset_id ? ' · 已绑定平台文件资产' : ''}
                              </p>
                            </div>
                            <div className='flex flex-wrap gap-2'>
                              {doc.file_asset_id && (
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  disabled={downloadingDocId === doc.id}
                                  onClick={() => void handleDownloadDocument(doc)}
                                  className='min-h-11 gap-1.5'
                                >
                                  {downloadingDocId === doc.id ? (
                                    <Loader2
                                      className='size-3.5 animate-spin'
                                      aria-hidden='true'
                                    />
                                  ) : (
                                    <Download
                                      className='size-3.5'
                                      aria-hidden='true'
                                    />
                                  )}
                                  <span>安全下载</span>
                                </Button>
                              )}
                              {doc.can_delete && (
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  onClick={() => setDeleteDocTarget(doc)}
                                  className='min-h-11 gap-1.5 text-destructive hover:text-destructive'
                                >
                                  <Trash2 className='size-3.5' aria-hidden='true' />
                                  <span>删除</span>
                                </Button>
                              )}
                            </div>
                          </div>
                          {doc.content_preview && (
                            <p className='text-sm text-muted-foreground break-words'>
                              {doc.content_preview}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}

      <Dialog
        open={Boolean(kbForm)}
        onOpenChange={(open) => {
          if (!open) setKbForm(null)
        }}
      >
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>
              {kbForm?.mode === 'edit' ? '编辑知识库' : '新建知识库'}
            </DialogTitle>
            <DialogDescription>
              知识库作用域在创建后不可变更；空间共享知识库若需绑定 Embedding 模型，仅允许绑定空间共享凭据。
            </DialogDescription>
          </DialogHeader>

          {kbForm && (
            <div className='space-y-4 py-1'>
              <div className='space-y-1.5'>
                <Label htmlFor={kbNameId}>知识库名称</Label>
                <Input
                  id={kbNameId}
                  value={kbForm.name}
                  onChange={(e) =>
                    setKbForm((prev) =>
                      prev
                        ? { ...prev, name: e.target.value, fieldErrorName: null }
                        : prev,
                    )
                  }
                  placeholder='例如：团队研发规范与排障手册'
                  className='min-h-11'
                />
                {kbForm.fieldErrorName && (
                  <p className='text-xs text-destructive'>{kbForm.fieldErrorName}</p>
                )}
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={kbScopeId}>可见作用域</Label>
                <select
                  id={kbScopeId}
                  disabled={kbForm.mode === 'edit'}
                  value={kbForm.scope}
                  onChange={(e) => {
                    const nextScope: ResourceScope =
                      e.target.value === 'workspace' ? 'workspace' : 'personal'
                    setKbForm((prev) =>
                      prev
                        ? {
                            ...prev,
                            scope: nextScope,
                            embeddingCredentialId: '',
                            embeddingModel: '',
                          }
                        : prev,
                    )
                  }}
                  className='border-input bg-background flex min-h-11 w-full rounded-md border px-3 py-2 text-sm disabled:opacity-60'
                >
                  <option value='personal'>个人私有（仅本人可见）</option>
                  <option value='workspace'>空间共享（同工作空间成员可见）</option>
                </select>
                {kbForm.mode === 'edit' && (
                  <p className='text-xs text-muted-foreground'>
                    作用域创建后不可变，避免影响已有文档权限边界。
                  </p>
                )}
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={kbDescId}>简介说明</Label>
                <Textarea
                  id={kbDescId}
                  rows={3}
                  value={kbForm.description}
                  onChange={(e) =>
                    setKbForm((prev) =>
                      prev ? { ...prev, description: e.target.value } : prev,
                    )
                  }
                  placeholder='简述该知识库收录的内容主题与适用场景…'
                />
              </div>

              <ModelSelector
                workspaceId={workspaceId}
                credentials={selectableCredentials}
                credentialId={kbForm.embeddingCredentialId}
                model={kbForm.embeddingModel}
                canConfigureCredentials={perms.canConfigure}
                allowEmpty
                helperNote={
                  kbForm.scope === 'workspace'
                    ? '可选：绑定空间共享模型凭据用于网关 /v1/embeddings 向量化；不绑定时默认使用权限过滤关键词检索。'
                    : '可选：绑定个人私有或空间共享模型凭据用于向量化检索；不绑定时使用权限过滤关键词检索。'
                }
                onCredentialChange={(nextCred) =>
                  setKbForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          embeddingCredentialId: nextCred,
                          embeddingModel: '',
                        }
                      : prev,
                  )
                }
                onModelChange={(nextModel) =>
                  setKbForm((prev) =>
                    prev ? { ...prev, embeddingModel: nextModel } : prev,
                  )
                }
              />

              {kbForm.generalError && (
                <Alert variant='destructive' role='alert'>
                  <AlertTitle>提交失败</AlertTitle>
                  <AlertDescription>
                    <p>{kbForm.generalError}</p>
                    <RequestIdCopyLine requestId={kbForm.errorRequestId} />
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}

          <DialogFooter className='gap-2 sm:gap-0'>
            <Button
              type='button'
              variant='outline'
              onClick={() => setKbForm(null)}
              className='min-h-11'
            >
              取消
            </Button>
            <Button
              type='button'
              disabled={saveKbMutation.isPending}
              onClick={submitKbForm}
              className='min-h-11'
            >
              {saveKbMutation.isPending && (
                <Loader2 className='mr-2 size-4 animate-spin' aria-hidden='true' />
              )}
              <span>保存知识库</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(docForm)}
        onOpenChange={(open) => {
          if (!open) setDocForm(null)
        }}
      >
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>添加文档至「{docForm?.kbName}」</DialogTitle>
            <DialogDescription>
              可直接录入文本片段，或绑定当前租户下的平台文件资产（通过短期 HMAC 签名安全下载）。
            </DialogDescription>
          </DialogHeader>

          {docForm && (
            <div className='space-y-4 py-1'>
              <div className='space-y-1.5'>
                <Label htmlFor={docTitleId}>文档标题</Label>
                <Input
                  id={docTitleId}
                  value={docForm.title}
                  onChange={(e) =>
                    setDocForm((prev) =>
                      prev
                        ? { ...prev, title: e.target.value, fieldErrorTitle: null }
                        : prev,
                    )
                  }
                  placeholder='例如：AgentScope K8s Pod 部署白名单规范'
                  className='min-h-11'
                />
                {docForm.fieldErrorTitle && (
                  <p className='text-xs text-destructive'>{docForm.fieldErrorTitle}</p>
                )}
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={docScopeId}>文档作用域</Label>
                <select
                  id={docScopeId}
                  disabled={docForm.kbScope === 'personal'}
                  value={docForm.scope}
                  onChange={(e) =>
                    setDocForm((prev) =>
                      prev
                        ? {
                            ...prev,
                            scope:
                              e.target.value === 'workspace'
                                ? 'workspace'
                                : 'personal',
                          }
                        : prev,
                    )
                  }
                  className='border-input bg-background flex min-h-11 w-full rounded-md border px-3 py-2 text-sm disabled:opacity-60'
                >
                  <option value='personal'>个人私有（仅本人可见）</option>
                  <option value='workspace'>空间共享（同工作空间成员可见）</option>
                </select>
                {docForm.kbScope === 'personal' && (
                  <p className='text-xs text-muted-foreground'>
                    个人私有知识库下仅支持添加个人私有文档。
                  </p>
                )}
              </div>

              <div className='space-y-2 rounded-md border p-3'>
                <div className='space-y-1.5'>
                  <Label htmlFor={docFileFilterId}>关联平台文件（可选）</Label>
                  <Input
                    id={docFileFilterId}
                    value={docForm.fileFilter}
                    onChange={(e) =>
                      setDocForm((prev) =>
                        prev ? { ...prev, fileFilter: e.target.value } : prev,
                      )
                    }
                    placeholder='按文件名筛选当前租户已上传文件…'
                    className='min-h-11'
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor={docFileSelectId} className='sr-only'>
                    选择平台文件资产
                  </Label>
                  <select
                    id={docFileSelectId}
                    value={docForm.fileAssetId}
                    onChange={(e) =>
                      setDocForm((prev) =>
                        prev
                          ? {
                              ...prev,
                              fileAssetId: e.target.value,
                              fieldErrorContent: null,
                            }
                          : prev,
                      )
                    }
                    className='border-input bg-background flex min-h-11 w-full rounded-md border px-3 py-2 text-sm'
                  >
                    <option value=''>不绑定平台文件（纯文本收录）</option>
                    {platformFiles.map((file) => (
                      <option key={file.id} value={file.id}>
                        {file.original_name} ({formatPlatformFileSize(file.size)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={docContentId}>文档正文 / 检索摘要</Label>
                <Textarea
                  id={docContentId}
                  rows={5}
                  value={docForm.contentText}
                  onChange={(e) =>
                    setDocForm((prev) =>
                      prev
                        ? {
                            ...prev,
                            contentText: e.target.value,
                            fieldErrorContent: null,
                          }
                        : prev,
                    )
                  }
                  placeholder='粘贴可供检索的规则说明或文档正文摘要；若已关联平台文件可补充关键检索摘要…'
                />
                {docForm.fieldErrorContent && (
                  <p className='text-xs text-destructive'>
                    {docForm.fieldErrorContent}
                  </p>
                )}
              </div>

              {docForm.generalError && (
                <Alert variant='destructive' role='alert'>
                  <AlertTitle>添加失败</AlertTitle>
                  <AlertDescription>
                    <p>{docForm.generalError}</p>
                    <RequestIdCopyLine requestId={docForm.errorRequestId} />
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}

          <DialogFooter className='gap-2 sm:gap-0'>
            <Button
              type='button'
              variant='outline'
              onClick={() => setDocForm(null)}
              className='min-h-11'
            >
              取消
            </Button>
            <Button
              type='button'
              disabled={addDocMutation.isPending}
              onClick={submitDocForm}
              className='min-h-11'
            >
              {addDocMutation.isPending && (
                <Loader2 className='mr-2 size-4 animate-spin' aria-hidden='true' />
              )}
              <span>确认添加</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteKbTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteKbTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              确认删除知识库「{deleteKbTarget?.name}」？
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteKbTarget?.scope === 'workspace'
                ? `该知识库属于空间共享资源（含 ${deleteKbTarget.document_count ?? 0} 篇文档）。删除后当前工作空间所有成员和智能体对话都将立即失去检索权限且不可恢复。`
                : `删除后该个人私有知识库及其下 ${deleteKbTarget?.document_count ?? 0} 篇文档将被永久移除。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className='min-h-11'>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                deleteKbTarget && deleteKbMutation.mutate(deleteKbTarget)
              }
              className='min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(deleteDocTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteDocTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              确认删除文档「{deleteDocTarget?.title}」？
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteDocTarget?.scope === 'workspace'
                ? '该文档为空间共享文档，移除后同工作空间成员及智能体检索将不再命中此内容（底层平台文件资产不会被删除）。'
                : '删除后该知识文档条目将从知识库中移除。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className='min-h-11'>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                deleteDocTarget && deleteDocMutation.mutate(deleteDocTarget)
              }
              className='min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
