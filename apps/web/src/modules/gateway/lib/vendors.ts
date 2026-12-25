import type { VendorCatalogItem } from "@/modules/gateway/api/gateway";

export type VendorCategory = "international" | "china" | "cloud_local";

export interface VendorPreset {
  id: string;
  label: string;
  labelZh: string;
  category: VendorCategory;
  icon: string;
  monochrome?: boolean;
  protocol: "openai_compatible" | "anthropic" | "gemini" | "litellm_native" | "mock";
  base_url: string;
  models: string[];
  modelDetails?: Array<{
    id: string;
    context_window?: number | null;
    max_output_tokens?: number | null;
    recommended?: boolean;
  }>;
  supportsModelDiscovery?: boolean;
  requiresApiKeyForDiscovery?: boolean;
  description: string;
  descriptionZh: string;
}

export function normalizeVendorCatalogItem(item: VendorCatalogItem): VendorPreset {
  return {
    id: item.id,
    label: item.label,
    labelZh: item.label_zh,
    category: item.category,
    icon: item.icon,
    monochrome: item.monochrome,
    protocol: item.protocol,
    base_url: item.base_url,
    models: item.models,
    modelDetails: item.model_details,
    supportsModelDiscovery: item.supports_model_discovery,
    requiresApiKeyForDiscovery: item.requires_api_key_for_discovery,
    description: item.description,
    descriptionZh: item.description_zh,
  };
}

export const VENDOR_CATALOG: VendorPreset[] = [
  // --- International ---
  {
    id: "openai",
    label: "OpenAI",
    labelZh: "OpenAI",
    category: "international",
    icon: "/vendor-icons/openai.svg",
    monochrome: true,
    protocol: "openai_compatible",
    base_url: "https://api.openai.com/v1",
    models: ["gpt-6.2-sol", "gpt-6-luna", "gpt-4.1", "o4-mini", "gpt-4o-mini"],
    description: "GPT-6 & o-series reasoning models",
    descriptionZh: "GPT-6 与 o 系列推理模型",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    labelZh: "Anthropic (Claude)",
    category: "international",
    icon: "/vendor-icons/claude-color.svg",
    protocol: "anthropic",
    base_url: "https://api.anthropic.com",
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5"],
    description: "Claude native Messages API via LiteLLM",
    descriptionZh: "Claude 原生 Messages 协议（LiteLLM 适配）",
  },
  {
    id: "gemini",
    label: "Google Gemini",
    labelZh: "Google Gemini",
    category: "international",
    icon: "/vendor-icons/gemini-color.svg",
    protocol: "gemini",
    base_url: "",
    models: ["gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-2.5-pro", "gemini-2.5-flash"],
    description: "Gemini AI Studio native adapter via LiteLLM",
    descriptionZh: "Google Gemini 原生协议（LiteLLM 适配）",
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    labelZh: "xAI (Grok)",
    category: "international",
    icon: "/vendor-icons/xai.svg",
    monochrome: true,
    protocol: "litellm_native",
    base_url: "https://api.x.ai/v1",
    models: ["grok-4.7", "grok-4.6", "grok-code-fast"],
    description: "xAI Grok models via LiteLLM",
    descriptionZh: "xAI Grok 系列模型",
  },
  {
    id: "mistral",
    label: "Mistral AI",
    labelZh: "Mistral AI",
    category: "international",
    icon: "/vendor-icons/mistral-color.svg",
    protocol: "litellm_native",
    base_url: "https://api.mistral.ai/v1",
    models: ["mistral-large-latest", "mistral-large-4", "codestral-latest", "mistral-small-latest"],
    description: "Mistral & Codestral via LiteLLM",
    descriptionZh: "Mistral 与 Codestral 代码模型",
  },
  {
    id: "groq",
    label: "Groq",
    labelZh: "Groq",
    category: "international",
    icon: "/vendor-icons/groq.svg",
    monochrome: true,
    protocol: "litellm_native",
    base_url: "https://api.groq.com/openai/v1",
    models: ["qwen/qwen3.8-27b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"],
    description: "Ultra-fast LPU inference via LiteLLM",
    descriptionZh: "超低延迟 LPU 推理引擎",
  },
  {
    id: "cohere",
    label: "Cohere",
    labelZh: "Cohere",
    category: "international",
    icon: "/vendor-icons/cohere-color.svg",
    protocol: "litellm_native",
    base_url: "",
    models: ["command-a-plus-05-2026", "command-a-reasoning-08-2025", "command-a-03-2025"],
    description: "Command A enterprise RAG & reasoning models",
    descriptionZh: "Command A 企业级检索增强与推理模型",
  },
  {
    id: "perplexity",
    label: "Perplexity",
    labelZh: "Perplexity",
    category: "international",
    icon: "/vendor-icons/perplexity-color.svg",
    protocol: "litellm_native",
    base_url: "https://api.perplexity.ai",
    models: ["sonar-reasoning-pro", "sonar-pro", "sonar"],
    description: "Online search-augmented Sonar models",
    descriptionZh: "自带联网搜索的 Sonar 模型",
  },

  // --- China Domestic ---
  {
    id: "deepseek",
    label: "DeepSeek",
    labelZh: "DeepSeek 深度求索",
    category: "china",
    icon: "/vendor-icons/deepseek-color.svg",
    protocol: "openai_compatible",
    base_url: "https://api.deepseek.com/v1",
    models: ["deepseek-v4-pro", "deepseek-v4-flash", "deepseek-chat", "deepseek-reasoner"],
    description: "DeepSeek V4 / V3 / R1 official API",
    descriptionZh: "DeepSeek V4 / V3 / R1 官方接口",
  },
  {
    id: "qwen",
    label: "Alibaba Qwen",
    labelZh: "阿里云百炼 (通义千问)",
    category: "china",
    icon: "/vendor-icons/qwen-color.svg",
    protocol: "openai_compatible",
    base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen4-max", "qwen3.8-max", "qwen3.8-flash", "qwen-max", "qwen-plus", "qwq-plus"],
    description: "DashScope OpenAI-compatible endpoint",
    descriptionZh: "阿里云 DashScope 兼容端点",
  },
  {
    id: "zhipu",
    label: "Zhipu GLM",
    labelZh: "智谱 AI (GLM)",
    category: "china",
    icon: "/vendor-icons/zhipu-color.svg",
    protocol: "openai_compatible",
    base_url: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-5.4", "glm-5.3-flash", "glm-5", "glm-4.7"],
    description: "Zhipu Open Platform GLM-5 / GLM-4",
    descriptionZh: "智谱开放平台 GLM-5 / GLM-4 系列",
  },
  {
    id: "moonshot",
    label: "Moonshot Kimi",
    labelZh: "月之暗面 (Kimi)",
    category: "china",
    icon: "/vendor-icons/kimi-color.svg",
    protocol: "openai_compatible",
    base_url: "https://api.moonshot.cn/v1",
    models: ["kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "kimi-latest"],
    description: "Kimi long-context & K3 / K2 coding models",
    descriptionZh: "Kimi 长上下文与 K3 / K2 编程模型",
  },
  {
    id: "doubao",
    label: "Volcengine Ark",
    labelZh: "火山引擎方舟 (豆包)",
    category: "china",
    icon: "/vendor-icons/doubao-color.svg",
    protocol: "openai_compatible",
    base_url: "https://ark.cn-beijing.volces.com/api/v3",
    models: [
      "doubao-seed-2-1-pro-260915",
      "doubao-seed-2-1-lite-260915",
      "doubao-seed-2-0-code-preview-260215",
      "deepseek-v3-2-251201",
    ],
    description: "Volcengine Ark endpoints",
    descriptionZh: "火山方舟豆包与满血托管接入点",
  },
  {
    id: "minimax",
    label: "MiniMax",
    labelZh: "MiniMax",
    category: "china",
    icon: "/vendor-icons/minimax-color.svg",
    protocol: "openai_compatible",
    base_url: "https://api.minimax.chat/v1",
    models: ["MiniMax-M3.1-Flash", "MiniMax-M3", "MiniMax-M2.5"],
    description: "MiniMax M3 / M2.5 long-context API",
    descriptionZh: "MiniMax M3 / M2.5 长上下文模型接口",
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    labelZh: "硅基流动 (SiliconFlow)",
    category: "china",
    icon: "/vendor-icons/siliconcloud-color.svg",
    protocol: "openai_compatible",
    base_url: "https://api.siliconflow.cn/v1",
    models: [
      "deepseek-ai/DeepSeek-V3.2",
      "deepseek-ai/DeepSeek-R1",
      "Qwen/Qwen3-Coder-480B-A35B-Instruct",
    ],
    description: "Hosted open-weights inference cloud",
    descriptionZh: "高性价比开源模型托管推理云",
  },
  {
    id: "hunyuan",
    label: "Tencent Hunyuan",
    labelZh: "腾讯混元",
    category: "china",
    icon: "/vendor-icons/hunyuan-color.svg",
    protocol: "openai_compatible",
    base_url: "https://api.hunyuan.cloud.tencent.com/v1",
    models: ["hunyuan-turbos-latest", "hunyuan-t1-latest"],
    description: "Tencent Cloud Hunyuan OpenAI-compatible API",
    descriptionZh: "腾讯云混元 OpenAI 兼容接口",
  },
  {
    id: "wenxin",
    label: "Baidu Qianfan",
    labelZh: "百度千帆 (文心)",
    category: "china",
    icon: "/vendor-icons/wenxin-color.svg",
    protocol: "openai_compatible",
    base_url: "https://qianfan.baidubce.com/v2",
    models: ["ernie-4.5-turbo-128k", "ernie-x1-turbo-32k"],
    description: "Baidu Qianfan V2 OpenAI-compatible API",
    descriptionZh: "百度千帆 V2 兼容接口",
  },
  {
    id: "longcat",
    label: "Meituan LongCat",
    labelZh: "美团 LongCat",
    category: "china",
    icon: "",
    protocol: "openai_compatible",
    base_url: "https://api.longcat.chat/openai/v1",
    models: ["LongCat-Flash-Chat", "longcat-2.0"],
    description: "Meituan LongCat 1M-context reasoning models",
    descriptionZh: "美团 LongCat 百万上下文推理模型",
  },
  {
    id: "mimo",
    label: "Xiaomi MiMo",
    labelZh: "小米 MiMo",
    category: "china",
    icon: "",
    protocol: "openai_compatible",
    base_url: "https://api.xiaomimimo.com/v1",
    models: ["mimo-v2.6-pro", "mimo-v2-flash"],
    description: "Xiaomi MiMo lightweight reasoning models",
    descriptionZh: "小米 MiMo 高效推理模型",
  },
  {
    id: "stepfun",
    label: "StepFun",
    labelZh: "阶跃星辰 (StepFun)",
    category: "china",
    icon: "",
    protocol: "openai_compatible",
    base_url: "https://api.stepfun.com/v1",
    models: ["step-3.7-flash", "step-2-16k"],
    description: "StepFun multimodal & reasoning models",
    descriptionZh: "阶跃星辰多模态与推理模型",
  },

  // --- Cloud / Aggregator / Local ---
  {
    id: "openrouter",
    label: "OpenRouter",
    labelZh: "OpenRouter 聚合",
    category: "cloud_local",
    icon: "/vendor-icons/openrouter.svg",
    monochrome: true,
    protocol: "litellm_native",
    base_url: "https://openrouter.ai/api/v1",
    models: [
      "openai/gpt-6.2-sol",
      "anthropic/claude-fable-5.2",
      "google/gemini-4-hydrogen",
      "deepseek/deepseek-v4-pro",
    ],
    description: "Unified multi-model router via LiteLLM",
    descriptionZh: "全球多模型聚合路由",
  },
  {
    id: "azure",
    label: "Azure OpenAI",
    labelZh: "Azure OpenAI",
    category: "cloud_local",
    icon: "/vendor-icons/azure-color.svg",
    protocol: "litellm_native",
    base_url: "https://YOUR-RESOURCE.openai.azure.com",
    models: ["gpt-6.2-sol", "gpt-6-luna", "gpt-4.1", "gpt-4o-mini"],
    description: "Enterprise Azure OpenAI deployment",
    descriptionZh: "企业级 Azure OpenAI 部署",
  },
  {
    id: "bedrock",
    label: "AWS Bedrock",
    labelZh: "AWS Bedrock",
    category: "cloud_local",
    icon: "/vendor-icons/bedrock-color.svg",
    protocol: "litellm_native",
    base_url: "",
    models: [
      "us.anthropic.claude-sonnet-4-6",
      "us.anthropic.claude-opus-4-6-v1",
      "us.openai.gpt-6-luna",
    ],
    description: "AWS Bedrock native adapter via LiteLLM",
    descriptionZh: "AWS Bedrock 原生适配（LiteLLM）",
  },
  {
    id: "vertex",
    label: "Google Vertex AI",
    labelZh: "Google Vertex AI",
    category: "cloud_local",
    icon: "/vendor-icons/vertexai-color.svg",
    protocol: "litellm_native",
    base_url: "",
    models: ["gemini-4-neon", "gemini-3.8-flash", "claude-sonnet-5-5", "claude-opus-5-5"],
    description: "Google Cloud Vertex AI via LiteLLM",
    descriptionZh: "GCP Vertex AI 原生适配",
  },
  {
    id: "together",
    label: "Together AI",
    labelZh: "Together AI",
    category: "cloud_local",
    icon: "/vendor-icons/together-color.svg",
    protocol: "litellm_native",
    base_url: "https://api.together.xyz/v1",
    models: [
      "zai-org/GLM-5.3",
      "MiniMaxAI/MiniMax-M3",
      "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    ],
    description: "Fast open-weights inference cloud",
    descriptionZh: "开源模型云推理平台",
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    labelZh: "Fireworks AI",
    category: "cloud_local",
    icon: "/vendor-icons/fireworks-color.svg",
    protocol: "litellm_native",
    base_url: "https://api.fireworks.ai/inference/v1",
    models: [
      "accounts/fireworks/models/deepseek-v4-pro",
      "accounts/fireworks/models/deepseek-v4-flash",
      "accounts/fireworks/models/kimi-k3",
      "accounts/fireworks/models/qwen4-max",
    ],
    description: "Low-latency serverless inference",
    descriptionZh: "低延迟 Serverless 模型推理",
  },
  {
    id: "ollama",
    label: "Ollama (Local)",
    labelZh: "Ollama 本地模型",
    category: "cloud_local",
    icon: "/vendor-icons/ollama.svg",
    monochrome: true,
    protocol: "openai_compatible",
    base_url: "http://127.0.0.1:11434/v1",
    models: ["qwen3:14b", "deepseek-r1:14b", "llama3.3"],
    description: "Local Ollama OpenAI-compatible server",
    descriptionZh: "本机 Ollama 服务（无需 API Key）",
  },
  {
    id: "vllm",
    label: "vLLM / Custom",
    labelZh: "vLLM / 自建中转",
    category: "cloud_local",
    icon: "/vendor-icons/vllm-color.svg",
    protocol: "openai_compatible",
    base_url: "http://127.0.0.1:8001/v1",
    models: ["Qwen/Qwen3-32B", "deepseek-ai/DeepSeek-V3.2"],
    description: "Self-hosted vLLM or custom OpenAI relay",
    descriptionZh: "自建 vLLM 或任意 OpenAI 兼容中转站",
  },
  {
    id: "mock",
    label: "Built-in Mock",
    labelZh: "内置 Mock 模拟",
    category: "cloud_local",
    icon: "",
    protocol: "mock",
    base_url: "mock://custom.local/v1",
    models: ["gpt-6-luna", "gpt-4o-mini"],
    description: "Local simulator for failover & PII testing",
    descriptionZh: "本地故障转移与脱敏测试模拟器",
  },
];

export function inferVendorId(vendor?: string, slug?: string, modelId?: string): string {
  const hay = `${vendor || ""} ${slug || ""} ${modelId || ""}`.toLowerCase();
  if (vendor && VENDOR_CATALOG.some((v) => v.id === vendor.toLowerCase())) {
    return vendor.toLowerCase();
  }
  if (hay.includes("claude") || hay.includes("anthropic")) return "anthropic";
  if (hay.includes("deepseek")) return "deepseek";
  if (hay.includes("gemini") || hay.includes("vertex")) return "gemini";
  if (hay.includes("qwen") || hay.includes("qwq") || hay.includes("dashscope")) return "qwen";
  if (hay.includes("glm") || hay.includes("zhipu")) return "zhipu";
  if (hay.includes("kimi") || hay.includes("moonshot")) return "moonshot";
  if (hay.includes("doubao") || hay.includes("volc") || hay.includes("ark")) return "doubao";
  if (hay.includes("minimax") || hay.includes("abab")) return "minimax";
  if (hay.includes("longcat")) return "longcat";
  if (hay.includes("mimo")) return "mimo";
  if (hay.includes("stepfun") || /\bstep-\d/.test(hay)) return "stepfun";
  if (hay.includes("silicon")) return "siliconflow";
  if (hay.includes("hunyuan")) return "hunyuan";
  if (hay.includes("ernie") || hay.includes("qianfan") || hay.includes("wenxin")) return "wenxin";
  if (hay.includes("cohere") || hay.includes("command-")) return "cohere";
  if (hay.includes("perplexity") || hay.includes("sonar")) return "perplexity";
  if (hay.includes("openrouter")) return "openrouter";
  if (hay.includes("groq")) return "groq";
  if (hay.includes("grok") || hay.includes("xai")) return "xai";
  if (hay.includes("mistral") || hay.includes("codestral") || hay.includes("devstral") || hay.includes("magistral")) return "mistral";
  if (hay.includes("llama")) return "llama";
  if (hay.includes("azure")) return "azure";
  if (hay.includes("bedrock")) return "bedrock";
  if (hay.includes("ollama")) return "ollama";
  if (hay.includes("vllm")) return "vllm";
  if (hay.includes("gpt") || hay.includes("openai") || /\bo[134]\b/.test(hay)) return "openai";
  return "custom";
}

export function getVendorPreset(id: string): VendorPreset | undefined {
  return VENDOR_CATALOG.find((v) => v.id === id);
}

const bundledAvatars = import.meta.glob("../assets/avatars/*.{webp,jpg,jpeg,png}", {
  eager: true,
  import: "default",
  query: "?inline",
}) as Record<string, string>;

const bundledCooldownAvatars = import.meta.glob("../assets/avatars/cooldown/*.{webp,jpg,jpeg,png}", {
  eager: true,
  import: "default",
  query: "?inline",
}) as Record<string, string>;

function lookupAvatar(map: Record<string, string>, name: string): string | undefined {
  const target = name.toLowerCase();
  for (const [path, url] of Object.entries(map)) {
    const file = path.split("/").pop() || "";
    const stem = file.replace(/\.[^.]+$/, "").toLowerCase();
    if (stem === target) {
      return url;
    }
  }
  return undefined;
}

function inferAvatarKey(modelId: string, vendor?: string, slug?: string): string {
  // 1. Check modelId first so models behind aggregators (OpenRouter / Groq / SiliconFlow / Ollama) get their own character!
  const m = (modelId || "").toLowerCase();
  if (m.includes("claude")) return "claude";
  if (m.includes("deepseek")) return "deepseek";
  if (m.includes("gemini") || m.includes("gemma")) return "gemini";
  if (m.includes("qwen") || m.includes("qwq")) return "qwen";
  if (m.includes("kimi") || m.includes("moonshot")) return "kimi";
  if (m.includes("glm") || m.includes("zhipu")) return "zhipu";
  if (m.includes("doubao")) return "doubao";
  if (m.includes("minimax") || m.includes("abab")) return "minimax";
  if (m.includes("longcat")) return "longcat";
  if (m.includes("mimo")) return "mimo";
  if (m.includes("stepfun") || /\bstep[-_]/.test(m)) return "stepfun";
  if (m.includes("hunyuan")) return "hunyuan";
  if (m.includes("ernie") || m.includes("wenxin")) return "wenxin";
  if (m.includes("grok")) return "xai";
  if (m.includes("mistral") || m.includes("codestral") || m.includes("devstral") || m.includes("magistral") || m.includes("pixtral")) return "mistral";
  if (m.includes("llama")) return "llama";
  if (m.includes("command") || m.includes("cohere")) return "cohere";
  if (m.includes("sonar") || m.includes("perplexity")) return "perplexity";
  if (m.includes("gpt") || /\bo[134](-|$)/.test(m)) return "openai";

  // 2. Fallback to vendor/slug inference with canonical aliases
  const vid = inferVendorId(vendor, slug, modelId);
  const aliasMap: Record<string, string> = {
    anthropic: "claude",
    moonshot: "kimi",
    azure: "openai",
    grok: "xai",
  };
  return aliasMap[vid] || vid;
}

/**
 * Resolve the Q-version chibi avatar from src/assets/avatars/ (bundled by Vite for instant local loading).
 * Supports per-character normal avatars and per-character cooldown/<name>.jpg illustrations!
 */
export function resolveChibiAvatar(
  modelId: string,
  vendor?: string,
  slug?: string,
  isResting = false
): { primarySrc: string; fallbackSrc: string } {
  const avatarKey = inferAvatarKey(modelId, vendor, slug);
  const defaultNormal = lookupAvatar(bundledAvatars, "default") || lookupAvatar(bundledAvatars, "openai") || "";
  const defaultCooldown =
    lookupAvatar(bundledCooldownAvatars, "default") ||
    lookupAvatar(bundledAvatars, "cooldown") ||
    defaultNormal;

  if (isResting) {
    const restSrc = lookupAvatar(bundledCooldownAvatars, avatarKey) || defaultCooldown;
    return { primarySrc: restSrc, fallbackSrc: defaultCooldown };
  }

  const normalSrc = lookupAvatar(bundledAvatars, avatarKey) || defaultNormal;
  return { primarySrc: normalSrc, fallbackSrc: defaultNormal };
}
