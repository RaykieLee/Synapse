import { useState } from 'react'
import avatarAiResearcher from '@/assets/avatars/avatar-ai-researcher.webp'
import avatarAnalyst from '@/assets/avatars/avatar-analyst.webp'
import avatarArchitect from '@/assets/avatars/avatar-architect.webp'
import avatarBackend from '@/assets/avatars/avatar-backend.webp'
import avatarBrandStrategist from '@/assets/avatars/avatar-brand-strategist.webp'
import avatarCeoAssistant from '@/assets/avatars/avatar-ceo-assistant.webp'
import avatarCloudArchitect from '@/assets/avatars/avatar-cloud-architect.webp'
import avatarCodeReviewer from '@/assets/avatars/avatar-code-reviewer.webp'
import avatarCustomerSuccess from '@/assets/avatars/avatar-customer-success.webp'
import avatarDataAnalyst from '@/assets/avatars/avatar-data-analyst.webp'
import avatarDataEngineer from '@/assets/avatars/avatar-data-engineer.webp'
import avatarDba from '@/assets/avatars/avatar-dba.webp'
import avatarDevops from '@/assets/avatars/avatar-devops.webp'
import avatarDocCurator from '@/assets/avatars/avatar-doc-curator.webp'
import avatarEcommerceOps from '@/assets/avatars/avatar-ecommerce-ops.webp'
import avatarEngineer from '@/assets/avatars/avatar-engineer.webp'
import avatarFrontend from '@/assets/avatars/avatar-frontend.webp'
import avatarGeneral from '@/assets/avatars/avatar-general.webp'
import avatarGitReviewer from '@/assets/avatars/avatar-git-reviewer.webp'
import avatarGrowthHacker from '@/assets/avatars/avatar-growth-hacker.webp'
import avatarHealthAdvisor from '@/assets/avatars/avatar-health-advisor.webp'
import avatarInterviewer from '@/assets/avatars/avatar-interviewer.webp'
import avatarKnowledgeCurator from '@/assets/avatars/avatar-knowledge-curator.webp'
import avatarMarketResearch from '@/assets/avatars/avatar-market-research.webp'
import avatarMarketing from '@/assets/avatars/avatar-marketing.webp'
import avatarMeetingNotes from '@/assets/avatars/avatar-meeting-notes.webp'
import avatarMobile from '@/assets/avatars/avatar-mobile.webp'
import avatarOps from '@/assets/avatars/avatar-ops.webp'
import avatarPersonalDev from '@/assets/avatars/avatar-personal-dev.webp'
import avatarPresales from '@/assets/avatars/avatar-presales.webp'
import avatarProduct from '@/assets/avatars/avatar-product.webp'
import avatarProductivityCoach from '@/assets/avatars/avatar-productivity-coach.webp'
import avatarPromptEngineer from '@/assets/avatars/avatar-prompt-engineer.webp'
import avatarQa from '@/assets/avatars/avatar-qa.webp'
import avatarRiskControl from '@/assets/avatars/avatar-risk-control.webp'
import avatarSales from '@/assets/avatars/avatar-sales.webp'
import avatarSecurityCompliance from '@/assets/avatars/avatar-security-compliance.webp'
import avatarSecurity from '@/assets/avatars/avatar-security.webp'
import avatarSupport from '@/assets/avatars/avatar-support.webp'
import avatarTrainer from '@/assets/avatars/avatar-trainer.webp'
import avatarTravelPlanner from '@/assets/avatars/avatar-travel-planner.webp'
import avatarWriter from '@/assets/avatars/avatar-writer.webp'
import { cn } from '@/lib/utils'

export interface EmployeeRolePreset {
  id: string
  label: string
  avatar: string
  keywords: string[]
}

export const EMPLOYEE_ROLE_PRESETS: EmployeeRolePreset[] = [
  // More specific multi-character presets first to avoid substring shadowing
  {
    id: 'cloud-architect',
    label: '云架构师',
    avatar: avatarCloudArchitect,
    keywords: ['云架构', '云原生', 'aws', '阿里云', '腾讯云', 'cloud'],
  },
  // Flagship page-assets presets
  {
    id: 'architect',
    label: '架构助手',
    avatar: avatarArchitect,
    keywords: ['架构', 'c4', 'architect', '系统设计', '方案选型', '技术演进'],
  },
  {
    id: 'data-analyst',
    label: '数据分析专家',
    avatar: avatarDataAnalyst,
    keywords: ['数据分析', 'sql', 'bi', '多维数据', '数据可视化', '业务指标', '报表', '统计'],
  },
  {
    id: 'code-reviewer',
    label: '代码评审员',
    avatar: avatarCodeReviewer,
    keywords: ['代码评审', 'code review', '评审员', '代码审查', '审查代码', '重构方案'],
  },
  {
    id: 'security-compliance',
    label: '安全合规顾问',
    avatar: avatarSecurityCompliance,
    keywords: ['安全合规', '合规', '开源许可证', '敏感数据', 'compliance'],
  },
  {
    id: 'doc-curator',
    label: '文档知识管家',
    avatar: avatarDocCurator,
    keywords: ['文档知识', '知识管家', '技术文档', '文档归档', 'wiki'],
  },
  {
    id: 'personal-dev',
    label: '个人研发助理',
    avatar: avatarPersonalDev,
    keywords: ['个人研发', '研发助理', '个人助理', '个人待办', '代码片段'],
  },
  // Specialized engineering & AI presets
  {
    id: 'devops',
    label: 'DevOps / K8s 工程师',
    avatar: avatarDevops,
    keywords: ['devops', 'k8s', 'kubernetes', 'docker', 'ci/cd', '容器', '发布流水线'],
  },
  {
    id: 'data-engineer',
    label: '数据工程 / ETL 专家',
    avatar: avatarDataEngineer,
    keywords: ['数据工程', 'etl', '数仓', 'spark', 'flink', 'pipeline'],
  },
  {
    id: 'prompt-engineer',
    label: 'Prompt 工程师',
    avatar: avatarPromptEngineer,
    keywords: ['prompt', '提示词', '指令工程'],
  },
  {
    id: 'ai-researcher',
    label: 'AI 算法工程师',
    avatar: avatarAiResearcher,
    keywords: ['算法', '机器学习', '深度学习', 'llm', 'nlp', 'rag', '向量', 'ai研究'],
  },
  {
    id: 'frontend',
    label: '前端工程师',
    avatar: avatarFrontend,
    keywords: ['前端', 'frontend', 'react', 'vue', 'css', 'typescript', '页面'],
  },
  {
    id: 'backend',
    label: '后端工程师',
    avatar: avatarBackend,
    keywords: ['后端', 'backend', '微服务', 'api设计', 'fastapi', 'java', 'golang'],
  },
  {
    id: 'mobile',
    label: '移动端工程师',
    avatar: avatarMobile,
    keywords: ['移动端', 'ios', 'android', 'flutter', '小程序', 'mobile'],
  },
  {
    id: 'dba',
    label: 'DBA 数据库专家',
    avatar: avatarDba,
    keywords: ['dba', '数据库', 'postgres', 'mysql', 'redis', '索引', '慢查询'],
  },
  {
    id: 'qa',
    label: '测试 QA 工程师',
    avatar: avatarQa,
    keywords: ['测试', 'qa', '自动化测试', '用例', '质检', '回归'],
  },
  {
    id: 'git-reviewer',
    label: 'Git / PR 助手',
    avatar: avatarGitReviewer,
    keywords: ['pull request', 'git', 'pr', '分支', '合并请求'],
  },
  {
    id: 'security',
    label: '安全审计专家',
    avatar: avatarSecurity,
    keywords: ['安全审计', '安全', '漏洞', '渗透', 'security'],
  },
  // Business, operations, knowledge & productivity presets
  {
    id: 'knowledge-curator',
    label: '知识库管理员',
    avatar: avatarKnowledgeCurator,
    keywords: ['知识库', 'knowledge', '词条', '语料', '知识检索'],
  },
  {
    id: 'meeting-notes',
    label: '会议纪要助手',
    avatar: avatarMeetingNotes,
    keywords: ['会议纪要', '会议', '纪要', '速记', 'meeting'],
  },
  {
    id: 'ceo-assistant',
    label: '高管助理',
    avatar: avatarCeoAssistant,
    keywords: ['高管', 'ceo', '总裁', '秘书', '行程安排', 'executive'],
  },
  {
    id: 'productivity-coach',
    label: '个人效率教练',
    avatar: avatarProductivityCoach,
    keywords: ['效率', '时间管理', '复盘', '待办', '日程', 'productivity', 'coach'],
  },
  {
    id: 'market-research',
    label: '行业研究员',
    avatar: avatarMarketResearch,
    keywords: ['行业研究', '市场调研', '竞品', '研报', 'market research'],
  },
  {
    id: 'presales',
    label: '售前方案专家',
    avatar: avatarPresales,
    keywords: ['售前', '标书', '投标', 'poc', 'presales'],
  },
  {
    id: 'sales',
    label: '销售顾问',
    avatar: avatarSales,
    keywords: ['销售', '商机', '报价', '成单', 'sales'],
  },
  {
    id: 'customer-success',
    label: '客户成功经理',
    avatar: avatarCustomerSuccess,
    keywords: ['客户成功', '续费', '留存', 'csm', 'customer success'],
  },
  {
    id: 'growth-hacker',
    label: '增长黑客',
    avatar: avatarGrowthHacker,
    keywords: ['增长黑客', '拉新', '裂变', '增长', 'growth'],
  },
  {
    id: 'brand-strategist',
    label: '品牌策略师',
    avatar: avatarBrandStrategist,
    keywords: ['品牌', '定位', '公关', 'brand'],
  },
  {
    id: 'ecommerce-ops',
    label: '电商运营',
    avatar: avatarEcommerceOps,
    keywords: ['电商', '店铺', '商品运营', '直播', 'ecommerce'],
  },
  {
    id: 'trainer',
    label: '企业培训师',
    avatar: avatarTrainer,
    keywords: ['培训', '课程', '教学', '导师', 'trainer'],
  },
  {
    id: 'interviewer',
    label: '面试官',
    avatar: avatarInterviewer,
    keywords: ['面试', '招聘', '简历', 'hr', 'interviewer'],
  },
  {
    id: 'risk-control',
    label: '风控专家',
    avatar: avatarRiskControl,
    keywords: ['风控', '反欺诈', '风险评估', 'risk'],
  },
  {
    id: 'health-advisor',
    label: '健康顾问',
    avatar: avatarHealthAdvisor,
    keywords: ['健康', '营养', '运动', '医疗', 'health'],
  },
  {
    id: 'travel-planner',
    label: '行程规划师',
    avatar: avatarTravelPlanner,
    keywords: ['差旅', '行程', '旅游', '出差', 'travel'],
  },
  // Broad core role presets
  {
    id: 'engineer',
    label: '研发助手',
    avatar: avatarEngineer,
    keywords: ['代码', '审查', '研发', '开发', '工程', 'code', 'dev', 'bug'],
  },
  {
    id: 'product',
    label: '产品顾问',
    avatar: avatarProduct,
    keywords: ['产品', '需求', 'prd', '设计', '规划', '方案', 'product'],
  },
  {
    id: 'analyst',
    label: '数据分析',
    avatar: avatarAnalyst,
    keywords: ['数据', '分析', '指标', '洞察', 'analyst'],
  },
  {
    id: 'writer',
    label: '文档专员',
    avatar: avatarWriter,
    keywords: ['周报', '总结', '文档', '文案', '写作', '报告', 'writer'],
  },
  {
    id: 'support',
    label: '客服专员',
    avatar: avatarSupport,
    keywords: ['客服', '支持', '答疑', '工单', '售后', 'faq', 'support'],
  },
  {
    id: 'ops',
    label: '运维专家',
    avatar: avatarOps,
    keywords: ['运维', '监控', '告警', '部署', 'ops', 'sre'],
  },
  {
    id: 'marketing',
    label: '运营策划',
    avatar: avatarMarketing,
    keywords: ['运营', '营销', '活动', '内容', '投放', 'marketing'],
  },
  {
    id: 'general',
    label: '通用数字员工',
    avatar: avatarGeneral,
    keywords: [],
  },
]

export function inferEmployeeRole(
  name?: string,
  description?: string,
): EmployeeRolePreset {
  const normalizedName = (name ?? '').trim().toLowerCase()
  const normalizedDesc = (description ?? '').trim().toLowerCase()

  // Prioritize matching on agent name first so the title drives role identity
  if (normalizedName) {
    for (const preset of EMPLOYEE_ROLE_PRESETS) {
      if (preset.keywords.some((kw) => normalizedName.includes(kw))) {
        return preset
      }
    }
  }

  // Fall back to matching against description when name has no role cue
  if (normalizedDesc) {
    for (const preset of EMPLOYEE_ROLE_PRESETS) {
      if (preset.keywords.some((kw) => normalizedDesc.includes(kw))) {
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
  shape = 'rounded',
  status,
  showStatusDot = true,
  alt,
  className,
}: {
  name?: string
  description?: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  shape?: 'rounded' | 'circle'
  status?: 'ready' | 'warning' | 'idle'
  showStatusDot?: boolean
  alt?: string
  className?: string
}) {
  const role = inferEmployeeRole(name, description)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const imgSrc = failedSrc === role.avatar ? avatarGeneral : role.avatar

  const sizeClass = {
    sm: shape === 'circle' ? 'size-8 rounded-full' : 'size-8 rounded-lg',
    md: shape === 'circle' ? 'size-10 rounded-full' : 'size-9 rounded-xl',
    lg: shape === 'circle' ? 'size-13 rounded-full' : 'size-12 rounded-xl',
    xl: shape === 'circle' ? 'size-16 rounded-full' : 'size-16 rounded-2xl',
  }[size]

  const dotClass =
    status === 'ready'
      ? 'bg-emerald-500'
      : status === 'warning'
        ? 'bg-amber-500'
        : 'bg-muted-foreground/50'

  const trimmedName = name?.trim()
  const resolvedAlt =
    alt ??
    (trimmedName
      ? trimmedName === role.label
        ? `${trimmedName}头像`
        : `${trimmedName}（${role.label}）头像`
      : `${role.label}头像`)

  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden border border-border/70 bg-muted/55 shadow-2xs dark:border-border/80 dark:bg-zinc-100',
        sizeClass,
        className,
      )}
    >
      <img
        src={imgSrc}
        alt={resolvedAlt}
        width={512}
        height={512}
        loading='lazy'
        decoding='async'
        onError={() => {
          if (imgSrc !== avatarGeneral) {
            setFailedSrc(role.avatar)
          }
        }}
        className='size-full object-cover object-top mix-blend-multiply dark:mix-blend-normal'
      />
      {status && showStatusDot && (
        <span
          aria-hidden='true'
          className={cn(
            'ring-background absolute right-0 bottom-0 size-2.5 rounded-full ring-2',
            dotClass,
          )}
        />
      )}
    </div>
  )
}
