import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  PauseCircle,
  Plus,
  RefreshCw,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import {
  listBots,
  type BotListResponse,
  type BotPublic,
} from './api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from './api/request-meta'
import { BotChannelsPanel } from './bot/bot-channels-panel'
import { BotHomePanel } from './bot/bot-home-panel'
import { BotMemoryPanel } from './bot/bot-memory-panel'
import { BotRunsPanel } from './bot/bot-runs-panel'
import { BotSchedulesPanel } from './bot/bot-schedules-panel'
import {
  BotCreateDialog,
  BotSettingsPanel,
} from './bot/bot-settings-panel'
import { BotTasksPanel } from './bot/bot-tasks-panel'
import {
  botQueryKey,
  type BotQueryScope,
} from './bot/keys'
import { computeAgentScopePermissions } from './permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  WorkspaceReadOnlyBanner,
} from './shared-badges'

type BotPageTab =
  | 'home'
  | 'tasks'
  | 'runs'
  | 'memory'
  | 'schedules'
  | 'channels'
  | 'settings'

const BOT_TAB_SPECS: ReadonlyArray<{
  value: BotPageTab
  label: string
  ownerOnly?: boolean
}> = [
  { value: 'home', label: 'Home' },
  { value: 'tasks', label: '任务' },
  { value: 'runs', label: '执行记录' },
  { value: 'memory', label: '记忆' },
  { value: 'schedules', label: '定时唤醒' },
  { value: 'channels', label: '渠道', ownerOnly: true },
  { value: 'settings', label: '配置', ownerOnly: true },
]

function readStoredBotId(storageKey: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(storageKey)
  } catch {
    return null
  }
}

function writeStoredBotId(storageKey: string, botId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey, botId)
  } catch {
    // Storage can be blocked in privacy modes; the in-memory selection still works.
  }
}

export function BotPage({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore((state) => state.user)
  const tenantId = useAuthStore((state) => state.tenantId)
  const permissions = useContextStore((state) => state.permissions)
  const activeWorkspace = useActiveWorkspace()
  const queryClient = useQueryClient()

  const perms = computeAgentScopePermissions({
    permissions,
    isSuperuser: Boolean(user?.is_superuser),
    workspace: activeWorkspace,
  })

  const scope = useMemo<BotQueryScope>(
    () => ({
      userId: user?.id ?? null,
      tenantId: tenantId ?? null,
      workspaceId,
    }),
    [tenantId, user?.id, workspaceId],
  )
  const listKey = botQueryKey(scope, null, workspaceId)
  const storageKey = `synapse.bot.selected.${scope.userId ?? 'anonymous'}.${scope.tenantId ?? 'none'}.${workspaceId}`

  const [selectedBotId, setSelectedBotId] = useState<string | null>(() =>
    readStoredBotId(storageKey),
  )
  const [activeTab, setActiveTab] = useState<BotPageTab>('home')
  const [focusItemId, setFocusItemId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const botsQuery = useQuery({
    queryKey: listKey,
    queryFn: () => listBots({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })
  const bots = botsQuery.data?.items ?? []
  const selectedBot =
    bots.find((item) => item.id === selectedBotId) ?? bots[0] ?? null
  const isOwner = selectedBot?.access_role !== 'shared'
  const visibleTabs = BOT_TAB_SPECS.filter(
    (tab) => !tab.ownerOnly || isOwner,
  )
  const effectiveTab: BotPageTab =
    !isOwner && (activeTab === 'settings' || activeTab === 'channels')
      ? 'home'
      : activeTab

  const selectBot = (botId: string) => {
    setSelectedBotId(botId)
    writeStoredBotId(storageKey, botId)
    setFocusItemId(null)
  }

  const syncSavedBot = (saved: BotPublic, created: boolean) => {
    selectBot(saved.id)
    queryClient.setQueryData<BotListResponse>(listKey, (current) => ({
      items: [
        saved,
        ...(current?.items ?? []).filter((item) => item.id !== saved.id),
      ],
    }))
    void queryClient.invalidateQueries({ queryKey: listKey })
    if (created) setActiveTab('home')
  }

  const openItem = (itemId: string) => {
    setFocusItemId(itemId)
    setActiveTab('tasks')
  }

  const refreshBots = () => {
    void botsQuery.refetch()
  }

  if (!perms.canRead) {
    return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-3 p-3 md:p-4'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const readOnlyReason =
    effectiveTab === 'home' ||
    effectiveTab === 'tasks' ||
    effectiveTab === 'runs'
      ? perms.chatReadOnlyReason
      : perms.configReadOnlyReason

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-3 p-3 md:p-4'>
      <header className='flex flex-wrap items-center justify-between gap-2'>
        <div className='min-w-0 max-sm:sr-only'>
          <h1 className='flex items-center gap-2 text-xl font-semibold tracking-tight'>
            <Bot className='size-5' aria-hidden='true' />
            <span>Bot</span>
          </h1>
          <p className='text-muted-foreground text-xs'>
            对话、交办任务、跟进进展
          </p>
        </div>

        <div className='flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 sm:flex-nowrap'>
          {bots.length > 0 && selectedBot && (
            <div className='min-w-0 flex-1 sm:max-w-[240px]'>
              <label
                htmlFor='bot-page-selector'
                className='sr-only'
              >
                当前 Bot
              </label>
              <Select
                value={selectedBot.id}
                onValueChange={selectBot}
              >
                <SelectTrigger
                  id='bot-page-selector'
                  className='min-h-11 w-full sm:min-h-9'
                >
                  <SelectValue placeholder='选择 Bot' />
                </SelectTrigger>
                <SelectContent>
                  {bots.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                      {item.paused ? '（已暂停）' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {selectedBot && (
            <>
              <Badge
                variant='outline'
                className={
                  selectedBot.paused
                    ? 'border-amber-500/35 bg-amber-500/10 font-normal text-amber-700 dark:text-amber-300'
                    : 'border-emerald-500/30 bg-emerald-500/10 font-normal text-emerald-700 dark:text-emerald-300'
                }
              >
                {selectedBot.paused ? '已暂停' : '运行中'}
              </Badge>
              <Badge
                variant='outline'
                className='hidden font-normal sm:inline-flex'
              >
                {selectedBot.access_role === 'shared'
                  ? `共享自 ${selectedBot.owner_display_name || '空间成员'}`
                  : '个人私有'}
              </Badge>
            </>
          )}
          {perms.canConfigure && (
            <Button
              type='button'
              onClick={() => setCreateOpen(true)}
              className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
            >
              <Plus className='size-4' aria-hidden='true' />
              <span>新建 Bot</span>
            </Button>
          )}
        </div>
      </header>

      {botsQuery.isLoading ? (
        <div className='space-y-3'>
          <Skeleton className='h-10 w-full max-w-2xl' />
          <Skeleton className='h-36 w-full' />
          <Skeleton className='h-64 w-full' />
        </div>
      ) : botsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载 Bot 失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>{formatApiErrorMessage(botsQuery.error, '无法获取 Bot 列表')}</p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(botsQuery.error)}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={refreshBots}
              className='min-h-10 gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : bots.length === 0 ? (
        <Card>
          <CardHeader className='items-center text-center'>
            <div className='bg-muted mx-auto flex size-14 items-center justify-center rounded-2xl'>
              <Bot className='size-7' aria-hidden='true' />
            </div>
            <CardTitle className='text-lg'>还没有 Bot</CardTitle>
            <CardDescription className='max-w-xl'>
              创建第一个 Bot 后，会自动准备唯一 Home
              主会话。你可以为它绑定智能体、配置模型与私有记忆，再开始对话和派发任务。
            </CardDescription>
          </CardHeader>
          <CardContent className='flex flex-col items-center gap-3 pb-8'>
            {perms.canConfigure ? (
              <Button
                type='button'
                onClick={() => setCreateOpen(true)}
                className='min-h-11 gap-1.5'
              >
                <Plus className='size-4' aria-hidden='true' />
                创建第一个 Bot
              </Button>
            ) : (
              <Alert className='max-w-xl'>
                <AlertTitle>需要配置权限</AlertTitle>
                <AlertDescription>
                  当前账号缺少 agent:configure
                  权限，无法创建 Bot。请联系工作空间管理员调整角色授权。
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      ) : selectedBot ? (
        <>
          {selectedBot.access_role === 'shared' && (
            <p className='text-muted-foreground rounded-md border bg-muted/30 px-3 py-1.5 text-xs'>
              你正在使用 {selectedBot.owner_display_name || '空间成员'} 共享的
              Bot。你的会话、任务、运行记录与记忆彼此独立。
            </p>
          )}

          {selectedBot.paused && (
            <Alert className='border-amber-500/35 bg-amber-500/10 px-3 py-2'>
              <PauseCircle className='size-4' aria-hidden='true' />
              <AlertTitle>Bot 已暂停</AlertTitle>
              <AlertDescription>
                暂停期间会拒绝新的 Home
                消息、人工答复续跑、失败重试、定时唤醒和渠道执行；已排队执行不会启动，恢复后继续。历史会话、任务与执行记录仍可查看。请到“配置”中恢复。
              </AlertDescription>
            </Alert>
          )}

          <WorkspaceReadOnlyBanner reason={readOnlyReason} />

          <Tabs
            value={effectiveTab}
            onValueChange={(value) => {
              const nextTab = value as BotPageTab
              setActiveTab(nextTab)
              if (nextTab !== 'tasks') setFocusItemId(null)
            }}
            className='gap-3'
          >
            <TabsList className='grid grid-cols-4 sm:flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1'>
              {visibleTabs.map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className='min-h-9 min-w-0 px-1 text-xs sm:px-3 sm:text-sm'
                >
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value='home' className='mt-0'>
              <BotHomePanel
                key={selectedBot.id}
                workspaceId={workspaceId}
                bot={selectedBot}
                scope={scope}
                canExecute={perms.canExecute}
                onOpenItem={openItem}
                onOpenTasks={() => setActiveTab('tasks')}
              />
            </TabsContent>

            <TabsContent value='tasks' className='mt-0'>
              <BotTasksPanel
                key={selectedBot.id}
                workspaceId={workspaceId}
                bot={selectedBot}
                scope={scope}
                canExecute={perms.canExecute}
                focusItemId={focusItemId}
              />
            </TabsContent>

            <TabsContent value='runs' className='mt-0'>
              <BotRunsPanel
                key={selectedBot.id}
                workspaceId={workspaceId}
                bot={selectedBot}
                scope={scope}
                canExecute={perms.canExecute}
                onOpenItem={openItem}
              />
            </TabsContent>

            <TabsContent value='memory' className='mt-0'>
              <BotMemoryPanel
                key={selectedBot.id}
                workspaceId={workspaceId}
                bot={selectedBot}
                scope={scope}
                canConfigure={perms.canConfigure}
              />
            </TabsContent>

            <TabsContent value='schedules' className='mt-0'>
              <BotSchedulesPanel
                key={selectedBot.id}
                workspaceId={workspaceId}
                bot={selectedBot}
                scope={scope}
                canConfigure={perms.canConfigure}
                canExecute={perms.canExecute}
                onOpenRuns={() => setActiveTab('runs')}
              />
            </TabsContent>

            <TabsContent value='channels' className='mt-0'>
              <BotChannelsPanel
                key={selectedBot.id}
                workspaceId={workspaceId}
                bot={selectedBot}
                scope={scope}
                canConfigure={perms.canConfigure && isOwner}
              />
            </TabsContent>

            <TabsContent value='settings' className='mt-0'>
              <BotSettingsPanel
                key={selectedBot.id}
                workspaceId={workspaceId}
                scope={scope}
                bot={selectedBot}
                canConfigure={perms.canConfigure}
                onSaved={(saved) => syncSavedBot(saved, false)}
              />
            </TabsContent>
          </Tabs>
        </>
      ) : null}

      <BotCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        workspaceId={workspaceId}
        scope={scope}
        canConfigure={perms.canConfigure}
        onCreated={(saved) => {
          syncSavedBot(saved, true)
          setCreateOpen(false)
        }}
      />
    </div>
  )
}
