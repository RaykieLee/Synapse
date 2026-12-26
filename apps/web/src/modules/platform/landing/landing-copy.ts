import type { Locale } from '@/lib/i18n'

export interface ScenarioStageCopy {
  title: string
  tag: string
  detail: string
  tokens?: readonly string[]
}

export interface HeroScenarioCopy {
  tabLabel: string
  outcome: string
  personaName: string
  workspace: string
  status: string
  taskLabel: string
  taskPrompt: string
  stages: readonly [ScenarioStageCopy, ScenarioStageCopy, ScenarioStageCopy]
}

export interface PillarCopy {
  id: string
  title: string
  description: string
  points: readonly [string, string, string]
  imageAlt: string
}

export interface MatrixRowCopy {
  dimension: string
  genericChat: string
  lowCodeBot: string
  synapse: string
}

export interface WorkflowStepCopy {
  title: string
  description: string
}

export interface FaqItemCopy {
  question: string
  answer: string
}

export interface LandingCopy {
  skipToMain: string
  header: {
    navAriaLabel: string
    links: readonly {
      href: string
      label: string
    }[]
    signIn: string
    openDashboard: string
  }
  cta: {
    primary: string
  }
  hero: {
    title: readonly [string, string]
    subheadline: string
    exampleLabel: string
    detailLabel: string
    secondaryAnchor: string
    roleGroupLabel: string
    showcaseNote: string
    scenarios: readonly [HeroScenarioCopy, HeroScenarioCopy, HeroScenarioCopy]
  }
  pillars: {
    sectionTitle: string
    sectionDesc: string
    items: readonly [PillarCopy, PillarCopy, PillarCopy]
    midCtaText: string
  }
  ecosystem: {
    sectionTitle: string
    sectionDesc: string
    note: string
  }
  matrix: {
    sectionTitle: string
    sectionDesc: string
    columns: readonly [string, string, string, string]
    rows: readonly MatrixRowCopy[]
  }
  workflow: {
    sectionTitle: string
    sectionDesc: string
    steps: readonly WorkflowStepCopy[]
  }
  faq: {
    sectionTitle: string
    sectionDesc: string
    items: readonly FaqItemCopy[]
  }
  closing: {
    title: string
    description: string
    secondarySignIn: string
    riskNote: string
  }
  footer: {
    links: readonly { href: string; label: string }[]
    securityNote: string
    contactLabel: string
    copyright: string
  }
}

export const LANDING_COPY: Record<Locale, LandingCopy> = {
  'zh-CN': {
    skipToMain: '跳至正文',
    header: {
      navAriaLabel: '页面章节导航',
      links: [
        { href: '#capabilities', label: '核心能力' },
        { href: '#ecosystem', label: '模型生态' },
        { href: '#matrix', label: '能力对照' },
        { href: '#faq', label: '常见问题' },
      ],
      signIn: '登录控制台',
      openDashboard: '进入控制台',
    },
    cta: {
      primary: '免费创建团队工作区',
    },
    hero: {
      title: ['把任务交给', 'AI 数字员工。'],
      subheadline:
        '审合同、查告警、做周报。数字员工用团队的知识和工具处理任务，关键操作由你确认。',
      secondaryAnchor: '查看接入流程',
      roleGroupLabel: '选择数字员工岗位',
      exampleLabel: '任务示例',
      detailLabel: '查看处理过程',
      showcaseNote: '示意流程基于真实架构环节构建，字段值为脱敏演示占位。',
      scenarios: [
        {
          tabLabel: '法务',
          outcome: '已标出付款风险，等你确认',
          personaName: '法务合同专员',
          workspace: '采购与法务工作区',
          status: '等待审批',
          taskLabel: '任务',
          taskPrompt:
            '对照公司年度采购制度审查供应商框架协议，并标注违约与付款风险。',
          stages: [
            {
              title: '检索企业知识与长期记忆',
              tag: 'Qdrant + Rerank',
              detail:
                '命中《2026 采购风控手册》第 4.2 条，并结合 ReMe 长期记忆回忆历史谈判底线。',
            },
            {
              title: '调用工作区技能与文档工具',
              tag: 'MCP / Hub 技能',
              detail:
                '执行已授权的合同条款比对技能，生成修订批注草稿并写入待审清单。',
            },
            {
              title: '人工审批把关与隐私脱敏',
              tag: 'HITL + PII 保护',
              detail:
                '外发邮件与归档动作暂停等待法务主管确认；出网请求自动替换涉敏实体。',
              tokens: ['[PERSON_01]', '[PHONE_8F]', '[CONTRACT_ID_04]'],
            },
          ],
        },
        {
          tabLabel: '研发',
          outcome: '已定位异常，修复建议待确认',
          personaName: '研发值班助手',
          workspace: '基础设施研发工作区',
          status: '审批确认中',
          taskLabel: '任务',
          taskPrompt: '巡检凌晨接口超时告警，汇总根因候选并起草值班修复工单。',
          stages: [
            {
              title: '检索运行手册与历史复盘',
              tag: 'Qdrant + ReMe',
              detail:
                '二次重排定位数据库连接池耗尽预案，关联上周同类变更发布记录。',
            },
            {
              title: '执行定时巡检与只读查询',
              tag: 'Cron + MCP 工具',
              detail:
                '由 Cron 定时任务触发只读指标与日志摘要工具，按时间线归并异常请求。',
            },
            {
              title: '人工审批把关与隐私脱敏',
              tag: 'HITL + PII 保护',
              detail:
                '变更回滚与工单派发需值班工程师点击批准；日志中手机号与姓名自动替换。',
              tokens: ['[USER_09]', '[PHONE_3A]', '[HOST_INT_02]'],
            },
          ],
        },
        {
          tabLabel: '运营',
          outcome: '本周数据已汇总，周报待审阅',
          personaName: '运营分析专员',
          workspace: '增长与运营工作区',
          status: '定时运行中',
          taskLabel: '任务',
          taskPrompt:
            '每周一晨间整理各渠道线索转化周报，并提出跟进优先级建议。',
          stages: [
            {
              title: '检索业务口径与历史记忆',
              tag: 'Qdrant + ReMe',
              detail:
                '读取团队统一的转化指标定义与上期复盘结论，避免统计口径漂移。',
            },
            {
              title: '调用报表技能与定时协同',
              tag: 'Hub 技能 + Cron',
              detail:
                '定时拉取已授权工作区报表技能，输出结构化周报摘要与待跟进客户清单。',
            },
            {
              title: '人工审批把关与隐私脱敏',
              tag: 'HITL + PII 保护',
              detail:
                '群公告推送前由运营负责人复核确认；客户联系方式在调用外部模型前脱敏。',
              tokens: ['[CONTACT_12]', '[EMAIL_7C]', '[ORG_NAME_03]'],
            },
          ],
        },
      ],
    },
    pillars: {
      sectionTitle: '围绕岗位协作设计的数字员工底座',
      sectionDesc:
        '把分散的提示词和单聊工具，收敛到可配置、可复用、可审批的企业工作区中。',
      items: [
        {
          id: 'workforce-studio',
          title: '按岗位打造专属数字员工',
          description:
            '在 Agent Studio 中为法务、研发、运营、客服等岗位独立定义角色说明、对话边界与可用模型，并将工作区级 MCP 工具与 Hub 技能包按需挂载到不同成员。',
          points: [
            '按业务空间维护独立数字员工库，角色配置与工具权限分离',
            '直接挂载工作区 MCP 服务与 Hub 技能包，复用团队标准操作流',
            '支持同一工作区内多角色协同对话与任务流转，减少重复手工搬运',
          ],
          imageAlt: '研发、法务和运营同事与负责人围坐长桌，讨论合同和报表',
        },
        {
          id: 'skill-knowledge',
          title: '懂企业内部知识、守人工审批边界',
          description:
            '用 Qdrant 向量检索与 Rerank 二次重排提升内部制度、手册与 SOP 的命中准确度，结合 ReMe 长期记忆延续业务上下文，并在关键动作前强制经过人工审批。',
          points: [
            'Qdrant + Rerank 知识库挂载至具体数字员工，回答依据可追溯',
            'ReMe 长期记忆沉淀偏好与历史结论，跨会话保持工作连续性',
            '高风险 MCP 工具调用支持 HITL 人工中断确认，配合 Cron 定时值守',
          ],
          imageAlt:
            '单色精密线稿插画：模块化技能块、知识文档卡片与长期记忆底座通过虚线装配到中央平台',
        },
        {
          id: 'privacy-security',
          title: '数据安全与隐私防线',
          description:
            '当数字员工需要调用外部大模型时，内建安全网关在出网前自动识别并可逆替换姓名、手机号、证件号与合同编号等敏感字段，返回后精准还原，并配合多租户权限与全链路审计。',
          points: [
            '出网可逆 PII 隐私脱敏，敏感字段不直接离开企业网络边界',
            '租户、工作区、部门与角色多级 RBAC 隔离，个人凭据默认私有加密',
            '支持 OIDC 单点登录、MFA 双重验证，以及登录与操作双审计日志',
          ],
          imageAlt:
            '单色精密线稿插画：文档流经过光学脱敏筛屏替换敏感字段，并由人类扳动机械闸杆审批后再连接模型网络',
        },
      ],
      midCtaText: '先用一个业务岗位跑通你的第一位受控数字员工。',
    },
    ecosystem: {
      sectionTitle: '为不同岗位的数字员工按需接入 30+ 模型',
      sectionDesc:
        '无需绑定单一模型厂商。复杂分析、日常问答与涉敏内网任务可按岗位选用云端或本地私有化模型，并在出网前统一经过隐私脱敏保护。',
      note: '以上为平台已预置的上游协议与生态图标，并支持 Ollama、vLLM 及任意标准 OpenAI 兼容自建端点。',
    },
    matrix: {
      sectionTitle: '与常见 AI 使用方式的能力对照',
      sectionDesc:
        '依据 Synapse 当前仓库已实现的模块能力整理，不引入虚构基准指标。',
      columns: [
        '评估维度',
        '通用单聊 AI 工具',
        '传统低代码硬编码机器人',
        'Synapse 企业数字员工工作台',
      ],
      rows: [
        {
          dimension: '岗位角色与长期记忆',
          genericChat: '依赖手工粘贴提示词，跨会话容易丢失上下文',
          lowCodeBot: '固定问答脚本为主，难以沉淀长期业务偏好',
          synapse: 'Agent Studio 岗位化配置，配合 ReMe 长期记忆跨会话延续',
        },
        {
          dimension: 'MCP 工具与技能装配',
          genericChat: '通常局限在聊天框内，难以接入内部业务工具',
          lowCodeBot: '需逐条连线维护接口节点，跨团队复用成本高',
          synapse: '工作区级 MCP 服务与 Hub 技能市场即插即装、按角色授权',
        },
        {
          dimension: '企业知识库检索准确度',
          genericChat: '临时上传附件，缺少统一文档治理与权限边界',
          lowCodeBot: '关键词匹配为主，面对长文档与同义表述易漏召回',
          synapse: 'Qdrant 向量检索 + Rerank 二次重排，文档库按工作区隔离',
        },
        {
          dimension: '高风险动作人工审批',
          genericChat: '缺乏执行前拦截机制，依赖人工复制后自行判断',
          lowCodeBot: '多为自动执行到底，缺少可视化暂停与恢复入口',
          synapse: 'HITL 人工审批中断机制，批准或驳回后精确恢复上下文',
        },
        {
          dimension: '定时巡检与周期任务',
          genericChat: '需成员手动触发对话，无法常态化值守',
          lowCodeBot: '定时脚本与对话能力割裂，异常记录分散',
          synapse: '内置 Cron 定时任务、运行记录与手动触发复盘入口',
        },
        {
          dimension: '出网隐私脱敏保护',
          genericChat: '粘贴文本直接发往外部模型，存在涉敏外泄风险',
          lowCodeBot: '需业务侧另行开发脱敏中间件',
          synapse: '出网前自动可逆 PII 脱敏，响应返回后按映射还原',
        },
        {
          dimension: '多租户权限与双审计',
          genericChat: '个人账号分散，缺少部门角色与操作留痕',
          lowCodeBot: '权限粒度较粗，难以满足多团队独立治理',
          synapse: '租户 / 工作区 / 角色多级 RBAC、OIDC 与 MFA，登录操作双审计',
        },
      ],
    },
    workflow: {
      sectionTitle: '六步让第一位数字员工上岗',
      sectionDesc: '从建立工作区到隐私审计复盘，全程在同一控制台内完成。',
      steps: [
        {
          title: '创建团队工作区',
          description: '注册组织并划分独立工作区，配置部门角色与成员访问边界。',
        },
        {
          title: '导入文档构建知识库',
          description:
            '上传制度、手册与项目 SOP，启用 Qdrant 向量检索与 Rerank 重排。',
        },
        {
          title: '在 Agent Studio 创建数字员工',
          description: '按岗位设定名称、职责说明、长期记忆开关与适配模型。',
        },
        {
          title: '装配 MCP 工具与技能包',
          description: '为数字员工勾选已授权的 MCP 服务连接与 Hub 技能包。',
        },
        {
          title: '配置人工审批与定时值守',
          description:
            '对敏感工具启用 HITL 人工确认，为周期巡检设定 Cron 计划。',
        },
        {
          title: '隐私脱敏保护与操作审计复盘',
          description:
            '出网涉敏字段自动脱敏，并在登录与操作审计中心追溯全过程。',
        },
      ],
    },
    faq: {
      sectionTitle: '常见问题',
      sectionDesc:
        '围绕数字员工上岗、内部工具接入、人工审批安全与私有化隐私保护的常见疑问。',
      items: [
        {
          question: '如何为一个业务岗位部署并管理多位数字员工？',
          answer:
            '管理员在对应工作区进入 Agent Studio，按岗位创建数字员工、绑定知识库与技能包后即可发布给成员使用。不同工作区的数据、记忆与成员权限相互隔离，互不串扰。',
        },
        {
          question: '数字员工如何接入企业内部系统与业务工具？',
          answer:
            '通过工作区级 MCP（Model Context Protocol）服务管理页面登记内部接口或工具连接，并从 Hub 技能市场按需安装技能包，随后在数字员工配置中按最小权限原则勾选授权。',
        },
        {
          question: '如何防止数字员工误执行修改数据或外发通知等高风险操作？',
          answer:
            '对高风险 MCP 工具开启 HITL（Human-in-the-Loop）人工审批策略。当数字员工准备调用受控工具时，流程自动暂停并展示待执行参数，经负责人批准后才会继续执行并保留记录。',
        },
        {
          question: '出网前可逆 PII 隐私脱敏具体怎样工作？',
          answer:
            '调用外部模型前，内建安全网关按规则识别姓名、手机号、邮箱、证件号或自定义业务编号，将其替换为统一占位符（例如 [PERSON_01]）；模型返回结果后，系统再依据本次会话映射还原原文，降低涉敏字段外泄风险。',
        },
        {
          question: '支持内网私有化部署以及连接 Ollama、vLLM 等本地模型吗？',
          answer:
            '支持。平台可运行在企业私有环境内，并为数字员工接入 Ollama、vLLM 或其他兼容 OpenAI 接口的自建模型服务，同时保留多租户 RBAC、OIDC 单点登录与 MFA 双重验证能力。',
        },
        {
          question: '租户与工作区之间的隔离边界是什么？个人凭据会共享吗？',
          answer:
            '全局账号、租户成员与工作区成员相互独立，服务端逐请求校验作用域权限。个人凭据与私人会话默认私有，仅当管理员显式配置工作区共享资源时才在授权范围内可见。',
        },
      ],
    },
    closing: {
      title: '组建你团队的第一支受控数字员工队列',
      description:
        '免费创建团队工作区，从单一业务岗位开始装配知识库、MCP 工具与审批边界，让每次协作都有依据、可追踪。',
      secondarySignIn: '登录已有账号',
      riskNote: '无需绑卡即可创建工作区 · 数据与成员按租户严格隔离',
    },
    footer: {
      links: [
        { href: '#capabilities', label: '核心能力' },
        { href: '#ecosystem', label: '模型生态' },
        { href: '#matrix', label: '能力对照' },
        { href: '#workflow', label: '六步流程' },
        { href: '#faq', label: '常见问题' },
        { href: '#privacy-security', label: '隐私与安全' },
        { href: '/auth/register', label: '创建工作区' },
        { href: '/auth/login', label: '登录控制台' },
      ],
      securityNote:
        '凭据加密存储 (Encrypted) · 出网可逆 PII 脱敏 · 多租户 RBAC 与双审计日志',
      contactLabel: '联系我们 support@synapse.local',
      copyright: '© 2026 Synapse',
    },
  },
  'en-US': {
    skipToMain: 'Skip to main content',
    header: {
      navAriaLabel: 'Page sections',
      links: [
        { href: '#capabilities', label: 'Capabilities' },
        { href: '#ecosystem', label: 'Ecosystem' },
        { href: '#matrix', label: 'Comparison' },
        { href: '#faq', label: 'FAQ' },
      ],
      signIn: 'Sign in',
      openDashboard: 'Open dashboard',
    },
    cta: {
      primary: 'Create your team workspace',
    },
    hero: {
      title: ['Hand it off to', 'your AI team.'],
      subheadline:
        'Review contracts, investigate alerts, and write weekly reports. AI teammates use your knowledge and tools. You approve key actions.',
      secondaryAnchor: 'See how it works',
      roleGroupLabel: 'Choose an AI teammate role',
      exampleLabel: 'Example task',
      detailLabel: 'See the task steps',
      showcaseNote:
        'Illustrative trace modeled on real Synapse stages using masked placeholder tokens.',
      scenarios: [
        {
          tabLabel: 'Legal',
          outcome: 'Payment risks flagged for your review.',
          personaName: 'Contract Specialist',
          workspace: 'Procurement & Legal Workspace',
          status: 'Awaiting approval',
          taskLabel: 'Task',
          taskPrompt:
            'Review a vendor master agreement against the annual procurement policy and flag payment or liability risks.',
          stages: [
            {
              title: 'Retrieve knowledge and long-term memory',
              tag: 'Qdrant + Rerank',
              detail:
                'Matches clause 4.2 of the 2026 Procurement Policy and pulls prior negotiation rules from ReMe memory.',
            },
            {
              title: 'Run workspace skills and document tools',
              tag: 'MCP / Hub Skill',
              detail:
                'Executes the authorized clause-comparison skill to draft redlines and prepare a review checklist.',
            },
            {
              title: 'Human approval gate and PII masking',
              tag: 'HITL + PII Guard',
              detail:
                'Outbound mail and archive calls pause for legal sign-off while sensitive fields are masked before egress.',
              tokens: ['[PERSON_01]', '[PHONE_8F]', '[CONTRACT_ID_04]'],
            },
          ],
        },
        {
          tabLabel: 'Engineering',
          outcome: 'Issue found. Proposed fix ready for review.',
          personaName: 'On-Call Assistant',
          workspace: 'Infrastructure Engineering Workspace',
          status: 'Review pending',
          taskLabel: 'Task',
          taskPrompt:
            'Investigate overnight latency alerts, group root-cause candidates, and draft a remediation ticket.',
          stages: [
            {
              title: 'Retrieve runbooks and incident memory',
              tag: 'Qdrant + ReMe',
              detail:
                'Reranks database pool exhaustion runbooks and links last week’s related deployment note.',
            },
            {
              title: 'Run scheduled checks and read-only tools',
              tag: 'Cron + MCP Tools',
              detail:
                'Triggered on schedule to summarize read-only logs and metrics by error timeline.',
            },
            {
              title: 'Human approval gate and PII masking',
              tag: 'HITL + PII Guard',
              detail:
                'Rollbacks and ticket dispatch wait for engineer approval; operator phones and names stay redacted.',
              tokens: ['[USER_09]', '[PHONE_3A]', '[HOST_INT_02]'],
            },
          ],
        },
        {
          tabLabel: 'Operations',
          outcome: 'Weekly numbers compiled. Report ready for review.',
          personaName: 'Ops Analyst',
          workspace: 'Growth Operations Workspace',
          status: 'Scheduled',
          taskLabel: 'Task',
          taskPrompt:
            'Compile Monday channel conversion briefs and recommend follow-up priorities.',
          stages: [
            {
              title: 'Retrieve metric definitions and memory',
              tag: 'Qdrant + ReMe',
              detail:
                'Reads shared funnel definitions and last cycle’s notes to keep reporting consistent.',
            },
            {
              title: 'Run report skills on a schedule',
              tag: 'Hub Skill + Cron',
              detail:
                'Invokes authorized reporting skills and drafts a structured priority table.',
            },
            {
              title: 'Human approval gate and PII masking',
              tag: 'HITL + PII Guard',
              detail:
                'Team announcements wait for owner confirmation; contact details are masked before model calls.',
              tokens: ['[CONTACT_12]', '[EMAIL_7C]', '[ORG_NAME_03]'],
            },
          ],
        },
      ],
    },
    pillars: {
      sectionTitle: 'Built for controlled digital-employee teamwork',
      sectionDesc:
        'Bring scattered prompts and one-off chats into governed workspaces where roles, tools, and approvals stay explicit.',
      items: [
        {
          id: 'workforce-studio',
          title: 'Design role-based digital employees',
          description:
            'Define instructions, boundaries, and preferred models for legal, engineering, operations, or support roles in Agent Studio, then attach workspace MCP tools and Hub skills on a least-privilege basis.',
          points: [
            'Maintain a dedicated agent library per workspace with separated tool permissions',
            'Mount workspace MCP servers and Hub skill packs without rewriting glue code',
            'Coordinate multiple specialized digital employees inside the same team workspace',
          ],
          imageAlt:
            'Engineering, legal, and operations teammates review a contract and reports around a table with their team lead',
        },
        {
          id: 'skill-knowledge',
          title: 'Grounded in internal knowledge, bounded by approvals',
          description:
            'Combine Qdrant vector search with Rerank scoring to surface accurate policy and SOP passages, keep context across sessions via ReMe long-term memory, and pause high-risk actions for human sign-off.',
          points: [
            'Attach Qdrant + Rerank knowledge bases per agent for traceable citations',
            'Retain approved conventions and prior conclusions in ReMe long-term memory',
            'Pause sensitive MCP tool calls for HITL approval and automate checks with Cron',
          ],
          imageAlt:
            'Monochrome isometric line illustration of modular skill blocks, ranked document stacks, and memory modules docking into a workspace base',
        },
        {
          id: 'privacy-security',
          title: 'Privacy and security guardrails built in',
          description:
            'Whenever a digital employee calls an external model, Synapse masks names, phone numbers, IDs, and contract codes before traffic leaves your boundary and restores them on return—backed by tenant RBAC and audit logs.',
          points: [
            'Reversible outbound PII masking keeps raw identifiers off third-party endpoints',
            'Independent tenant, workspace, department, and role RBAC with encrypted private credentials',
            'OIDC SSO, TOTP MFA, and paired login and operation audit trails',
          ],
          imageAlt:
            'Monochrome technical line illustration of documents passing through an optical redaction screen and a human-operated mechanical approval gate before reaching a model network',
        },
      ],
      midCtaText:
        'Launch your first governed digital employee in one workspace.',
    },
    ecosystem: {
      sectionTitle: 'Connect 30+ models per role when your agents need them',
      sectionDesc:
        'Avoid locking your team into a single vendor. Pair cloud or private intranet models with each digital employee while outbound privacy masking stays active.',
      note: 'Built-in protocol presets shown above, plus Ollama, vLLM, and any OpenAI-compatible self-hosted endpoint.',
    },
    matrix: {
      sectionTitle: 'Architectural capability comparison',
      sectionDesc:
        'Based strictly on modules implemented in this Synapse repository, with zero invented benchmark claims.',
      columns: [
        'Capability',
        'Standalone Chat AI',
        'Hard-Coded Low-Code Bots',
        'Synapse Digital Employee Workspace',
      ],
      rows: [
        {
          dimension: 'Role persona & memory',
          genericChat: 'Manual prompt pasting; context resets each thread',
          lowCodeBot: 'Rigid FAQ scripts with limited long-term recall',
          synapse: 'Agent Studio personas backed by ReMe long-term memory',
        },
        {
          dimension: 'MCP tools & skill packs',
          genericChat: 'Isolated inside chat without governed internal tools',
          lowCodeBot: 'Brittle node graphs with heavy per-team maintenance',
          synapse: 'Workspace MCP servers and Hub skills granted per role',
        },
        {
          dimension: 'Knowledge retrieval accuracy',
          genericChat: 'Ad-hoc file uploads with weak governance boundaries',
          lowCodeBot: 'Keyword matching misses nuance in long policies',
          synapse: 'Qdrant vector search + Rerank scoring scoped by workspace',
        },
        {
          dimension: 'Human-in-the-loop approval',
          genericChat: 'No execution intercept before external side effects',
          lowCodeBot: 'Runs end-to-end with limited pause/resume controls',
          synapse:
            'HITL pause-and-resume approval gate on sensitive tool calls',
        },
        {
          dimension: 'Scheduled duty (Cron)',
          genericChat: 'Requires manual prompts for every recurring check',
          lowCodeBot: 'Cron scripts disconnected from conversational context',
          synapse: 'Built-in Cron schedules, run history, and manual triggers',
        },
        {
          dimension: 'Outbound PII masking',
          genericChat: 'Raw sensitive text sent straight to external models',
          lowCodeBot: 'Requires custom redaction middleware per flow',
          synapse: 'Automatic reversible PII masking before outbound calls',
        },
        {
          dimension: 'Multi-tenant RBAC & audits',
          genericChat: 'Scattered personal logins with no org-level trace',
          lowCodeBot: 'Coarse permissions unsuitable for isolated teams',
          synapse: 'Tenant/workspace RBAC, OIDC, MFA, login and action audits',
        },
      ],
    },
    workflow: {
      sectionTitle: 'Six steps to put your first digital employee to work',
      sectionDesc:
        'From workspace setup to audited execution, every step lives inside one console.',
      steps: [
        {
          title: 'Create a team workspace',
          description:
            'Register your organization, isolate team workspaces, and assign department roles.',
        },
        {
          title: 'Build a reranked knowledge base',
          description:
            'Upload policies, runbooks, and SOPs indexed with Qdrant and Rerank scoring.',
        },
        {
          title: 'Create an agent in Agent Studio',
          description:
            'Configure role boundaries, ReMe long-term memory, and a suitable model.',
        },
        {
          title: 'Attach MCP tools and skills',
          description:
            'Enable authorized MCP connections and Hub skill packs for each digital employee.',
        },
        {
          title: 'Set approvals and schedules',
          description:
            'Require HITL approval on sensitive tools and define Cron schedules for routine checks.',
        },
        {
          title: 'Protect privacy and review audits',
          description:
            'Mask sensitive outbound fields automatically and inspect login and operation logs.',
        },
      ],
    },
    faq: {
      sectionTitle: 'Frequently asked questions',
      sectionDesc:
        'Common questions on rolling out digital employees, connecting internal tools, safety approvals, and private deployments.',
      items: [
        {
          question:
            'How do teams deploy and manage multiple digital employees?',
          answer:
            'Workspace admins open Agent Studio, configure each role with its own instructions, knowledge base, and skill packs, and publish it to authorized members. Workspaces keep data, memory, and permissions isolated.',
        },
        {
          question:
            'How do digital employees connect to internal systems and tools?',
          answer:
            'Register internal services through the workspace MCP manager and install reusable packages from the Hub skill marketplace, then grant least-privilege access per agent.',
        },
        {
          question: 'How do we prevent accidental high-risk actions?',
          answer:
            'Enable HITL human approval on sensitive MCP tools. Execution pauses with exact parameters until a human reviewer approves or rejects the request, preserving an audit record.',
        },
        {
          question: 'How does reversible outbound PII masking work?',
          answer:
            'Before calling an external model, Synapse replaces detected names, phone numbers, emails, IDs, or custom patterns with placeholders such as [PERSON_01]. Responses are restored inside the workspace session before display.',
        },
        {
          question:
            'Can Synapse run privately with local Ollama or vLLM models?',
          answer:
            'Yes. Deploy Synapse in an intranet environment and point agents at Ollama, vLLM, or any OpenAI-compatible self-hosted endpoint while keeping RBAC, OIDC SSO, and MFA intact.',
        },
        {
          question:
            'How are tenants, workspaces, and personal credentials isolated?',
          answer:
            'Global accounts, tenant memberships, and workspace memberships are checked independently on every server request. Personal credentials and sessions remain private by default.',
        },
      ],
    },
    closing: {
      title: 'Start your first governed digital-employee team',
      description:
        'Create a free team workspace, ground one role in your internal knowledge and tools, and keep human approval over every sensitive step.',
      secondarySignIn: 'Sign in',
      riskNote:
        'No credit card required · Strict tenant and workspace isolation',
    },
    footer: {
      links: [
        { href: '#capabilities', label: 'Capabilities' },
        { href: '#ecosystem', label: 'Ecosystem' },
        { href: '#matrix', label: 'Comparison' },
        { href: '#workflow', label: '6-step workflow' },
        { href: '#faq', label: 'FAQ' },
        { href: '#privacy-security', label: 'Privacy' },
        { href: '/auth/register', label: 'Create workspace' },
        { href: '/auth/login', label: 'Sign in' },
      ],
      securityNote:
        'Encrypted credential storage · Reversible outbound PII masking · Multi-tenant RBAC & audit logs',
      contactLabel: 'Contact support@synapse.local',
      copyright: '© 2026 Synapse',
    },
  },
}
