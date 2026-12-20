import avatarAnalyst from '@/assets/avatars/avatar-analyst.webp'
import avatarEngineer from '@/assets/avatars/avatar-engineer.webp'
import avatarGeneral from '@/assets/avatars/avatar-general.webp'
import avatarMarketing from '@/assets/avatars/avatar-marketing.webp'
import avatarOps from '@/assets/avatars/avatar-ops.webp'
import avatarProduct from '@/assets/avatars/avatar-product.webp'
import avatarSupport from '@/assets/avatars/avatar-support.webp'
import avatarWriter from '@/assets/avatars/avatar-writer.webp'
import { cn } from '@/lib/utils'

export interface EmployeeRolePreset {
  id: string
  label: string
  avatar: string
  keywords: string[]
}

export const EMPLOYEE_ROLE_PRESETS: EmployeeRolePreset[] = [
  {
    id: 'engineer',
    label: '研发助手',
    avatar: avatarEngineer,
    keywords: ['代码', '审查', '研发', '开发', '工程', 'code', 'dev', 'bug', 'git', 'pull request'],
  },
  {
    id: 'product',
    label: '产品顾问',
    avatar: avatarProduct,
    keywords: ['产品', '需求', 'prd', '设计', '规划', '方案'],
  },
  {
    id: 'analyst',
    label: '数据分析',
    avatar: avatarAnalyst,
    keywords: ['数据', '分析', '报表', 'sql', 'bi', '指标', '统计'],
  },
  {
    id: 'writer',
    label: '文档专员',
    avatar: avatarWriter,
    keywords: ['周报', '总结', '文档', '文案', '写作', '纪要', '报告'],
  },
  {
    id: 'support',
    label: '客服专员',
    avatar: avatarSupport,
    keywords: ['客服', '支持', '答疑', '工单', '售后', 'faq'],
  },
  {
    id: 'ops',
    label: '运维专家',
    avatar: avatarOps,
    keywords: ['运维', '安全', '监控', '告警', '部署', 'ops', 'sre'],
  },
  {
    id: 'marketing',
    label: '运营策划',
    avatar: avatarMarketing,
    keywords: ['运营', '营销', '活动', '内容', '投放', '增长'],
  },
  {
    id: 'general',
    label: '通用数字员工',
    avatar: avatarGeneral,
    keywords: [],
  },
]

export function inferEmployeeRole(name?: string, description?: string): EmployeeRolePreset {
  const haystack = `${name ?? ''} ${description ?? ''}`.toLowerCase()
  if (haystack.trim()) {
    for (const preset of EMPLOYEE_ROLE_PRESETS) {
      if (preset.keywords.some((kw) => haystack.includes(kw))) {
        return preset
      }
    }
  }
  return EMPLOYEE_ROLE_PRESETS[EMPLOYEE_ROLE_PRESETS.length - 1]
}

export function DigitalEmployeeAvatar({
  name,
  description,
  size = 'md',
  status,
  className,
}: {
  name?: string
  description?: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  status?: 'ready' | 'warning' | 'idle'
  className?: string
}) {
  const role = inferEmployeeRole(name, description)

  const sizeClass = {
    sm: 'size-8 rounded-lg',
    md: 'size-9 rounded-xl',
    lg: 'size-12 rounded-xl',
    xl: 'size-16 rounded-2xl',
  }[size]

  const dotClass =
    status === 'ready'
      ? 'bg-emerald-500'
      : status === 'warning'
        ? 'bg-amber-500'
        : 'bg-muted-foreground/50'

  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center border border-border/80 bg-white p-0.5 shadow-2xs',
        sizeClass,
        className,
      )}
    >
      <img
        src={role.avatar}
        alt={role.label}
        className='size-full rounded-[inherit] object-cover'
        loading='lazy'
      />
      {status && (
        <span
          aria-hidden='true'
          className={cn(
            'ring-background absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2',
            dotClass,
          )}
        />
      )}
    </div>
  )
}
