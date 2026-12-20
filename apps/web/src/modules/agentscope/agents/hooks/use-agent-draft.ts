import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { createAgent, updateAgent, type AgentPublic } from '../../api/agents'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../../api/request-meta'
import {
  agentDraftSchema,
  createInitialAgentDraft,
  draftToRequestBody,
  type AgentDraftState,
} from '../schema'

export interface AgentDraftError {
  message: string
  requestId?: string | null
  fieldErrors?: Record<string, string>
}

export function useAgentDraft(params: {
  workspaceId: string
  mode: 'create' | 'edit'
  initialAgent?: AgentPublic
  onCreated?: (agent: AgentPublic) => void
  onUpdated?: (agent: AgentPublic) => void
}) {
  const { workspaceId, mode, initialAgent, onCreated, onUpdated } = params
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const queryClient = useQueryClient()

  const initialSnapshot = useMemo(
    () => createInitialAgentDraft(initialAgent),
    [initialAgent],
  )
  const [draft, setDraft] = useState<AgentDraftState>(initialSnapshot)
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    JSON.stringify(initialSnapshot),
  )
  const [error, setError] = useState<AgentDraftError | null>(null)

  useEffect(() => {
    const next = createInitialAgentDraft(initialAgent)
    setDraft(next)
    setSavedSnapshot(JSON.stringify(next))
    setError(null)
  }, [initialAgent])

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== savedSnapshot,
    [draft, savedSnapshot],
  )

  useEffect(() => {
    if (!isDirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [isDirty])

  const updateDraft = useCallback(
    (updater: (prev: AgentDraftState) => AgentDraftState) => {
      setDraft(updater)
      setError(null)
    },
    [],
  )

  const resetDraft = useCallback(() => {
    const parsed = JSON.parse(savedSnapshot) as AgentDraftState
    setDraft(parsed)
    setError(null)
  }, [savedSnapshot])

  const saveMutation = useMutation({
    mutationFn: async (current: AgentDraftState) => {
      const requestId = createClientRequestId()
      const body = draftToRequestBody(current)
      try {
        if (mode === 'create') {
          return await createAgent({ workspaceId, requestId, body })
        }
        if (!initialAgent) throw new Error('智能体不存在')
        return await updateAgent({
          workspaceId,
          agentId: initialAgent.id,
          requestId,
          body: {
            name: body.name,
            description: body.description,
            system_prompt: body.system_prompt,
            default_credential_id: body.default_credential_id,
            default_model: body.default_model,
            chat_config: body.chat_config,
            permission_mode: body.permission_mode,
            team: body.team,
            reme: body.reme,
            reply_budget: body.reply_budget,
            tracing_enabled: body.tracing_enabled,
            rag_binding: body.rag_binding,
          },
        })
      } catch (err) {
        if (err && typeof err === 'object') {
          ;(err as { clientRequestId?: string }).clientRequestId = requestId
        }
        throw err
      }
    },
    onSuccess: async (savedAgent) => {
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          user?.id,
          tenantId,
          workspaceId,
          'agentscope',
          'agents',
        ),
      })
      const nextDraft = createInitialAgentDraft(savedAgent)
      setDraft(nextDraft)
      setSavedSnapshot(JSON.stringify(nextDraft))
      setError(null)
      if (mode === 'create') {
        toast.success(`已创建智能体「${savedAgent.name}」`)
        onCreated?.(savedAgent)
      } else {
        toast.success(`已保存智能体「${savedAgent.name}」`)
        onUpdated?.(savedAgent)
      }
    },
    onError: (err: unknown) => {
      setError({
        message: formatApiErrorMessage(err, '保存智能体失败，请稍后重试。'),
        requestId: extractErrorRequestId(
          err,
          (err as { clientRequestId?: string })?.clientRequestId,
        ),
      })
    },
  })

  const submit = useCallback(() => {
    if (saveMutation.isPending) return
    const result = agentDraftSchema.safeParse(draft)
    if (!result.success) {
      const fieldErrors: Record<string, string> = {}
      for (const issue of result.error.issues) {
        const key = String(issue.path[0] ?? 'form')
        if (!fieldErrors[key]) fieldErrors[key] = issue.message
      }
      setError({
        message: result.error.issues[0]?.message ?? '请检查配置项输入。',
        fieldErrors,
      })
      return
    }
    if (draft.behavior.chat_config?.invite_config?.invitable) {
      const desc =
        draft.behavior.chat_config.invite_config.invite_description?.trim() ?? ''
      if (!desc) {
        setError({
          message: '启用「允许其他团队邀请」时，请填写邀请说明。',
          fieldErrors: { inviteDescription: '请填写邀请说明' },
        })
        return
      }
    }
    saveMutation.mutate(draft)
  }, [draft, saveMutation])

  return {
    draft,
    isDirty,
    error,
    isSaving: saveMutation.isPending,
    updateDraft,
    resetDraft,
    submit,
  }
}
