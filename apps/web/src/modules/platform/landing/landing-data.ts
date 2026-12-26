import avatarCodeReviewer from '@/assets/avatars/avatar-code-reviewer.webp'
import avatarDataAnalyst from '@/assets/avatars/avatar-data-analyst.webp'
import avatarDevops from '@/assets/avatars/avatar-devops.webp'
import avatarKnowledgeCurator from '@/assets/avatars/avatar-knowledge-curator.webp'
import avatarRiskControl from '@/assets/avatars/avatar-risk-control.webp'
import synapseMark from '@/assets/brand/synapse-mark.png'
import { VENDOR_CATALOG, type VendorPreset } from '@/modules/gateway/lib/vendors'
import agentSkillKnowledgeImg from './assets/agent-skill-knowledge.webp'
import digitalWorkforceStudioImg from './assets/digital-workforce-studio.webp'
import privacyApprovalGateImg from './assets/privacy-approval-gate.webp'

export interface LandingAsset {
  src: string
  width: number
  height: number
}

export const LANDING_BRAND_MARK: LandingAsset = {
  src: synapseMark,
  width: 192,
  height: 192,
}

export const PILLAR_ASSETS = [
  {
    id: 'workforce-studio',
    src: digitalWorkforceStudioImg,
    width: 1280,
    height: 720,
  },
  {
    id: 'skill-knowledge',
    src: agentSkillKnowledgeImg,
    width: 1280,
    height: 720,
  },
  {
    id: 'privacy-security',
    src: privacyApprovalGateImg,
    width: 1280,
    height: 720,
  },
] as const

export const CLOSING_AVATARS = [
  {
    id: 'risk-control',
    src: avatarRiskControl,
    width: 512,
    height: 512,
    altZh: '法务风控数字员工头像',
    altEn: 'Legal and risk-control digital employee avatar',
  },
  {
    id: 'devops',
    src: avatarDevops,
    width: 512,
    height: 512,
    altZh: '研发运维数字员工头像',
    altEn: 'DevOps digital employee avatar',
  },
  {
    id: 'data-analyst',
    src: avatarDataAnalyst,
    width: 512,
    height: 512,
    altZh: '运营分析数字员工头像',
    altEn: 'Operations analyst digital employee avatar',
  },
  {
    id: 'knowledge-curator',
    src: avatarKnowledgeCurator,
    width: 512,
    height: 512,
    altZh: '知识库整理数字员工头像',
    altEn: 'Knowledge curator digital employee avatar',
  },
  {
    id: 'code-reviewer',
    src: avatarCodeReviewer,
    width: 512,
    height: 512,
    altZh: '代码评审数字员工头像',
    altEn: 'Code review digital employee avatar',
  },
] as const

export const ECOSYSTEM_VENDORS: readonly VendorPreset[] = VENDOR_CATALOG.filter(
  (vendor) => vendor.id !== 'mock',
)
