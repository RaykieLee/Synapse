import { Link } from '@tanstack/react-router'
import { LockKeyhole, Sparkles } from 'lucide-react'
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
import { AgentPagesNav } from './agent-pages-nav'

export interface UnsupportedFeatureMeta {
  title: string
  milestone: 'M2.5'
  reason: string
}

export const DEFERRED_AGENT_FEATURES: Record<
  'sop' | 'channel' | 'voice-profile',
  UnsupportedFeatureMeta
> = {
  sop: {
    title: '标准作业流程（SOP）',
    milestone: 'M2.5',
    reason: '标准作业流程（SOP）编排尚未纳入当前交付范围，现已开放智能体、对话审批、权限知识库、MCP/技能与定时任务。',
  },
  channel: {
    title: '外部消息渠道',
    milestone: 'M2.5',
    reason: '外部消息渠道接入尚未完成多租户凭据与回调隔离验收，暂不开放。',
  },
  'voice-profile': {
    title: '语音配置',
    milestone: 'M2.5',
    reason: '语音合成与音色配置能力尚未纳入当前范围，现仅支持文本、知识检索、工具调用与审批交互。',
  },
}

export function UnsupportedFeatureNotice({
  workspaceId,
  feature,
}: {
  workspaceId: string
  feature: keyof typeof DEFERRED_AGENT_FEATURES
}) {
  const meta = DEFERRED_AGENT_FEATURES[feature]

  return (
    <div className='mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <Card>
        <CardHeader className='space-y-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <Badge variant='secondary' className='gap-1.5'>
              <LockKeyhole className='size-3.5' aria-hidden='true' />
              <span>计划中 · 尚未开放</span>
            </Badge>
            <Badge variant='outline' className='gap-1'>
              <Sparkles className='size-3.5' aria-hidden='true' />
              <span>目标里程碑：{meta.milestone}</span>
            </Badge>
          </div>
          <CardTitle>
            <h1 className='text-xl font-semibold tracking-tight'>{meta.title}</h1>
          </CardTitle>
          <CardDescription>
            当前工作空间（<span className='font-mono'>{workspaceId}</span>）未启用该扩展功能模块。
          </CardDescription>
        </CardHeader>

        <CardContent className='space-y-4'>
          <Alert>
            <AlertTitle>未开放原因与数据安全说明</AlertTitle>
            <AlertDescription className='space-y-1.5 text-sm leading-relaxed'>
              <p>{meta.reason}</p>
              <p className='text-muted-foreground'>
                历史实验性数据结构保持冻结隔离，不会被误读写或展示伪造数据。
              </p>
            </AlertDescription>
          </Alert>

          <div className='flex flex-wrap items-center gap-2.5'>
            <Button asChild className='min-h-11'>
              <Link to='/w/$workspaceId/agents' params={{ workspaceId }}>
                返回智能体工作台
              </Link>
            </Button>
            <Button variant='outline' asChild className='min-h-11'>
              <Link to='/w/$workspaceId/chat' params={{ workspaceId }}>
                前往智能体对话
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
