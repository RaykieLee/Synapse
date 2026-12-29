import { apiRequest } from '@/lib/api-client'
import { createClientRequestId } from './request-meta'

export type BotStatus = 'active' | 'paused' | 'archived'
export type BotItemStatus =
  | 'planned'
  | 'working'
  | 'waiting'
  | 'needs_you'
  | 'done'
  | 'canceled'
export type BotRunStatus =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'canceled'

export interface BotPublic {
  id: string
  name: string
  description: string
  identity: string
  agent_id: string
  credential_id: string | null
  model: string | null
  memory_enabled: boolean
  paused: boolean
  status: string
  owner_user_id: string
  access_role: 'owner' | 'shared' | string
  owner_display_name: string
  version: number
  created_at: string
  updated_at: string
}

export interface BotListResponse {
  items: BotPublic[]
}

export interface BotShare {
  id: string
  bot_id: string
  shared_user_id: string
  role: string
  status: string
  created_at: string
  updated_at: string
}

export interface BotShareListResponse {
  items: BotShare[]
}

export interface BotCreateRequest {
  name: string
  description?: string
  identity?: string
  agent_id: string
  credential_id?: string | null
  model?: string | null
  memory_enabled?: boolean
}

export interface BotUpdateRequest {
  name?: string
  description?: string
  identity?: string
  agent_id?: string
  credential_id?: string | null
  model?: string | null
  memory_enabled?: boolean
  paused?: boolean
}

export interface BotConversation {
  id: string
  bot_id: string
  kind: string
  title: string
  status: string
  session_id: string | null
  external_channel_id: string | null
  external_chat_id: string | null
  last_message_at: string | null
  created_at: string
  updated_at: string
  version: number
}

export interface BotConversationListResponse {
  items: BotConversation[]
}

export interface BotMessage {
  id: string
  conversation_id: string
  role: string
  content: string
  run_id: string | null
  created_at: string
}

export interface BotMessageListResponse {
  items: BotMessage[]
}

export interface BotMessageCreateRequest {
  content: string
  item_id?: string | null
  source_kind?: string | null
  source_id?: string | null
  source_label?: string | null
  idempotency_key?: string | null
}

export interface BotMemory {
  id: string
  content: string
  source_kind: string
  source_id: string | null
  source_label: string
  created_at: string
}

export interface BotMemoryListResponse {
  items: BotMemory[]
}

export interface BotMemoryCreateRequest {
  content: string
  source_kind?: 'home' | 'manual' | 'schedule' | 'channel'
  source_id?: string | null
  source_label?: string
}

export interface BotItemLink {
  id: string
  kind: string
  ref_id: string
  label: string
  url: string | null
  state: string
  created_at: string
}

export interface BotItemEvent {
  id: string
  seq: number
  kind: string
  actor_type: string
  actor_user_id: string | null
  body: string
  payload: Record<string, unknown>
  created_at: string
}

export interface BotItem {
  id: string
  bot_id: string
  conversation_id: string | null
  number: number
  title: string
  description: string
  done_means: string | null
  status: BotItemStatus | string
  acceptance_status: string
  acceptance_note: string
  accepted_by: string | null
  accepted_at: string | null
  last_event_id: string | null
  last_activity_at: string
  version: number
  created_at: string
  updated_at: string
  links: BotItemLink[]
  events: BotItemEvent[]
}

export interface BotItemListResponse {
  items: BotItem[]
}

export interface BotItemCreateRequest {
  title: string
  description?: string
  done_means?: string | null
  status?: 'planned' | 'working'
  conversation_id?: string | null
  source_kind?: string | null
  source_id?: string | null
}

export interface BotItemUpdateRequest {
  title?: string
  description?: string
  done_means?: string | null
  status?: 'planned' | 'working' | 'waiting' | 'needs_you'
}

export interface BotItemCloseRequest {
  status: 'done' | 'canceled'
  note?: string
}

export interface BotItemAcceptanceRequest {
  passed: boolean
  note?: string
}

export interface BotItemHandoffRequest {
  target_bot_id: string
  note?: string
  idempotency_key?: string | null
}

export interface BotHandoff {
  id: string
  from_bot_id: string
  to_bot_id: string
  source_item_id: string
  target_item_id: string
  source_run_id: string | null
  note: string
  status: string
  idempotency_key: string | null
  created_at: string
  updated_at: string
}

export interface BotItemHandoffResponse {
  handoff: BotHandoff
  source_item: BotItem
  target_item: BotItem
}

export interface BotRun {
  id: string
  bot_id: string
  conversation_id: string | null
  item_id: string | null
  message_id: string | null
  attempt: number
  status: BotRunStatus | string
  trigger_kind: string
  source_kind: string
  source_id: string | null
  source_label: string
  idempotency_key: string | null
  parent_run_id: string | null
  schedule_id: string | null
  lease_token: string | null
  lease_expires_at: string | null
  prompt: string
  report: string
  error: string | null
  question_id: string | null
  started_at: string | null
  finished_at: string | null
  created_at: string
  updated_at: string
}

export interface BotRunListResponse {
  items: BotRun[]
}

export interface BotQuestionOption {
  label?: string
  value?: string
  description?: string
  [key: string]: unknown
}

export interface BotQuestionSpec {
  question?: string
  header?: string
  prompt?: string
  options?: BotQuestionOption[]
  multi_select?: boolean
  multiple?: boolean
  [key: string]: unknown
}

export interface BotQuestion {
  id: string
  bot_id: string
  item_id: string | null
  run_id: string
  conversation_id: string | null
  prompt: string
  questions: BotQuestionSpec[]
  status: string
  answer_text: string | null
  answers: Array<Record<string, unknown>>
  resume_run_id: string | null
  answered_at: string | null
  created_at: string
}

export interface BotQuestionListResponse {
  items: BotQuestion[]
}

export interface BotQuestionAnswer {
  question: string
  selected?: string[]
  other?: string | null
}

export interface BotQuestionAnswerRequest {
  answer_text?: string | null
  answers?: BotQuestionAnswer[]
}

export interface BotSchedule {
  id: string
  bot_id: string
  name: string
  prompt: string
  interval_minutes: number
  cron_expr: string | null
  timezone: string
  trigger_kind: 'schedule' | 'event' | 'wait_once' | string
  event_source: string | null
  event_type: string | null
  event_subject: string | null
  deadline_at: string | null
  consumed_at: string | null
  consumed_event_key: string | null
  last_event_key: string | null
  enabled: boolean
  status: string
  next_run_at: string
  last_run_at: string | null
  last_run_id: string | null
  last_run_status: string | null
  created_at: string
  updated_at: string
  version: number
}

export interface BotScheduleListResponse {
  items: BotSchedule[]
}

export interface BotScheduleCreateRequest {
  name: string
  prompt: string
  interval_minutes?: number
  cron_expr?: string | null
  timezone?: string
  trigger_kind?: 'schedule' | 'event' | 'wait_once'
  event_source?: string | null
  event_type?: string | null
  event_subject?: string | null
  deadline_at?: string | null
  enabled?: boolean
}

export interface BotScheduleUpdateRequest {
  name?: string
  prompt?: string
  interval_minutes?: number
  cron_expr?: string | null
  timezone?: string
  trigger_kind?: 'schedule' | 'event' | 'wait_once'
  event_source?: string | null
  event_type?: string | null
  event_subject?: string | null
  deadline_at?: string | null
  enabled?: boolean
}

export interface BotScheduleEventRequest {
  source: string
  event_type: string
  event_key: string
  subject?: string | null
  occurred_at?: string | null
}

export interface BotScheduleEventResult {
  matched: number
  dispatched: number
  duplicates: number
  ignored: number
  event_key: string
  run_ids: string[]
}

export interface BotChannelBinding {
  id: string | null
  channel_id: string
  name: string
  platform: string
  source_label: string
  enabled: boolean
}

export interface BotChannelListResponse {
  items: BotChannelBinding[]
}

function botPath(botId: string, suffix = ''): string {
  return `/ai/bots/${botId}${suffix}`
}

export async function listBots(params: {
  workspaceId: string
}): Promise<BotListResponse> {
  return apiRequest<BotListResponse>('/ai/bots', {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createBot(params: {
  workspaceId: string
  body: BotCreateRequest
  requestId?: string
}): Promise<BotPublic> {
  return apiRequest<BotPublic>('/ai/bots', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function getBot(params: {
  workspaceId: string
  botId: string
}): Promise<BotPublic> {
  return apiRequest<BotPublic>(botPath(params.botId), {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function updateBot(params: {
  workspaceId: string
  botId: string
  body: BotUpdateRequest
  requestId?: string
}): Promise<BotPublic> {
  return apiRequest<BotPublic>(botPath(params.botId), {
    method: 'PATCH',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listBotShares(params: {
  workspaceId: string
  botId: string
}): Promise<BotShareListResponse> {
  return apiRequest<BotShareListResponse>(botPath(params.botId, '/shares'), {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createBotShare(params: {
  workspaceId: string
  botId: string
  sharedUserId: string
  requestId?: string
}): Promise<BotShare> {
  return apiRequest<BotShare>(botPath(params.botId, '/shares'), {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: { shared_user_id: params.sharedUserId },
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function deleteBotShare(params: {
  workspaceId: string
  botId: string
  shareId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(botPath(params.botId, `/shares/${params.shareId}`), {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function ensureBotHome(params: {
  workspaceId: string
  botId: string
  requestId?: string
}): Promise<BotConversation> {
  return apiRequest<BotConversation>(botPath(params.botId, '/home'), {
    method: 'POST',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listBotConversations(params: {
  workspaceId: string
  botId: string
}): Promise<BotConversationListResponse> {
  return apiRequest<BotConversationListResponse>(
    botPath(params.botId, '/conversations'),
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function createBotConversation(params: {
  workspaceId: string
  botId: string
  title: string
  requestId?: string
}): Promise<BotConversation> {
  return apiRequest<BotConversation>(botPath(params.botId, '/conversations'), {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: { title: params.title },
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listBotMessages(params: {
  workspaceId: string
  botId: string
  conversationId: string
}): Promise<BotMessageListResponse> {
  return apiRequest<BotMessageListResponse>(
    botPath(
      params.botId,
      `/conversations/${params.conversationId}/messages`,
    ),
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function sendBotMessage(params: {
  workspaceId: string
  botId: string
  conversationId: string
  body: BotMessageCreateRequest
  requestId?: string
}): Promise<BotRun> {
  return apiRequest<BotRun>(
    botPath(
      params.botId,
      `/conversations/${params.conversationId}/messages`,
    ),
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function listBotMemory(params: {
  workspaceId: string
  botId: string
}): Promise<BotMemoryListResponse> {
  return apiRequest<BotMemoryListResponse>(botPath(params.botId, '/memory'), {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function addBotMemory(params: {
  workspaceId: string
  botId: string
  body: BotMemoryCreateRequest
  requestId?: string
}): Promise<BotMemory> {
  return apiRequest<BotMemory>(botPath(params.botId, '/memory'), {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function deleteBotMemory(params: {
  workspaceId: string
  botId: string
  memoryId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(botPath(params.botId, `/memory/${params.memoryId}`), {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listBotItems(params: {
  workspaceId: string
  botId: string
  status?: string
}): Promise<BotItemListResponse> {
  return apiRequest<BotItemListResponse>(botPath(params.botId, '/items'), {
    workspaceId: params.workspaceId,
    query: params.status ? { status: params.status } : undefined,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function getBotItem(params: {
  workspaceId: string
  botId: string
  itemId: string
}): Promise<BotItem> {
  return apiRequest<BotItem>(botPath(params.botId, `/items/${params.itemId}`), {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createBotItem(params: {
  workspaceId: string
  botId: string
  body: BotItemCreateRequest
  requestId?: string
}): Promise<BotItem> {
  return apiRequest<BotItem>(botPath(params.botId, '/items'), {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateBotItem(params: {
  workspaceId: string
  botId: string
  itemId: string
  body: BotItemUpdateRequest
  requestId?: string
}): Promise<BotItem> {
  return apiRequest<BotItem>(botPath(params.botId, `/items/${params.itemId}`), {
    method: 'PATCH',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function addBotItemComment(params: {
  workspaceId: string
  botId: string
  itemId: string
  body: string
  requestId?: string
}): Promise<BotItem> {
  return apiRequest<BotItem>(
    botPath(params.botId, `/items/${params.itemId}/comments`),
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: { body: params.body },
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function closeBotItem(params: {
  workspaceId: string
  botId: string
  itemId: string
  body: BotItemCloseRequest
  requestId?: string
}): Promise<BotItem> {
  return apiRequest<BotItem>(botPath(params.botId, `/items/${params.itemId}/close`), {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function acceptBotItem(params: {
  workspaceId: string
  botId: string
  itemId: string
  body: BotItemAcceptanceRequest
  requestId?: string
}): Promise<BotItem> {
  return apiRequest<BotItem>(
    botPath(params.botId, `/items/${params.itemId}/acceptance`),
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function handoffBotItem(params: {
  workspaceId: string
  botId: string
  itemId: string
  body: BotItemHandoffRequest
  requestId?: string
}): Promise<BotItemHandoffResponse> {
  return apiRequest<BotItemHandoffResponse>(
    botPath(params.botId, `/items/${params.itemId}/handoff`),
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function listBotItemQuestions(params: {
  workspaceId: string
  botId: string
  itemId: string
}): Promise<BotQuestionListResponse> {
  return apiRequest<BotQuestionListResponse>(
    botPath(params.botId, `/items/${params.itemId}/questions`),
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function answerBotQuestion(params: {
  workspaceId: string
  botId: string
  itemId: string
  questionId: string
  body: BotQuestionAnswerRequest
  requestId?: string
}): Promise<BotQuestion> {
  return apiRequest<BotQuestion>(
    botPath(
      params.botId,
      `/items/${params.itemId}/questions/${params.questionId}/answer`,
    ),
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function listBotRuns(params: {
  workspaceId: string
  botId: string
  status?: string
  itemId?: string
  conversationId?: string
  sourceKind?: string
  sourceId?: string
}): Promise<BotRunListResponse> {
  return apiRequest<BotRunListResponse>(botPath(params.botId, '/runs'), {
    workspaceId: params.workspaceId,
    query: {
      status: params.status || undefined,
      item_id: params.itemId || undefined,
      conversation_id: params.conversationId || undefined,
      source_kind: params.sourceKind || undefined,
      source_id: params.sourceId || undefined,
    },
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function retryBotRun(params: {
  workspaceId: string
  botId: string
  runId: string
  requestId?: string
}): Promise<BotRun> {
  return apiRequest<BotRun>(botPath(params.botId, `/runs/${params.runId}/retry`), {
    method: 'POST',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function cancelBotRun(params: {
  workspaceId: string
  botId: string
  runId: string
  requestId?: string
}): Promise<BotRun> {
  return apiRequest<BotRun>(botPath(params.botId, `/runs/${params.runId}/cancel`), {
    method: 'POST',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listBotSchedules(params: {
  workspaceId: string
  botId: string
}): Promise<BotScheduleListResponse> {
  return apiRequest<BotScheduleListResponse>(
    botPath(params.botId, '/schedules'),
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function createBotSchedule(params: {
  workspaceId: string
  botId: string
  body: BotScheduleCreateRequest
  requestId?: string
}): Promise<BotSchedule> {
  return apiRequest<BotSchedule>(botPath(params.botId, '/schedules'), {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateBotSchedule(params: {
  workspaceId: string
  botId: string
  scheduleId: string
  body: BotScheduleUpdateRequest
  requestId?: string
}): Promise<BotSchedule> {
  return apiRequest<BotSchedule>(
    botPath(params.botId, `/schedules/${params.scheduleId}`),
    {
      method: 'PATCH',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function deleteBotSchedule(params: {
  workspaceId: string
  botId: string
  scheduleId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(
    botPath(params.botId, `/schedules/${params.scheduleId}`),
    {
      method: 'DELETE',
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function runBotScheduleNow(params: {
  workspaceId: string
  botId: string
  scheduleId: string
  requestId?: string
}): Promise<BotRun> {
  return apiRequest<BotRun>(
    botPath(params.botId, `/schedules/${params.scheduleId}/run`),
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function listBotScheduleRuns(params: {
  workspaceId: string
  botId: string
  scheduleId: string
}): Promise<BotRunListResponse> {
  return apiRequest<BotRunListResponse>(
    botPath(params.botId, `/schedules/${params.scheduleId}/runs`),
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function sendBotScheduleEvent(params: {
  workspaceId: string
  botId: string
  body: BotScheduleEventRequest
  requestId?: string
}): Promise<BotScheduleEventResult> {
  return apiRequest<BotScheduleEventResult>(
    botPath(params.botId, '/schedules/events'),
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function listBotChannels(params: {
  workspaceId: string
  botId: string
}): Promise<BotChannelListResponse> {
  return apiRequest<BotChannelListResponse>(
    botPath(params.botId, '/channels'),
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function bindBotChannel(params: {
  workspaceId: string
  botId: string
  channelId: string
  sourceLabel: string
  requestId?: string
}): Promise<BotChannelBinding> {
  return apiRequest<BotChannelBinding>(botPath(params.botId, '/channels'), {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: { channel_id: params.channelId, source_label: params.sourceLabel },
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function unbindBotChannel(params: {
  workspaceId: string
  botId: string
  channelId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(
    botPath(params.botId, `/channels/${params.channelId}`),
    {
      method: 'DELETE',
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}
