from __future__ import annotations

import importlib.metadata
import ipaddress
import json
import re
import socket
import time
from functools import lru_cache
from typing import Any
from urllib.parse import quote, urlparse

import httpx

from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.domain.request_headers import (
    merge_header_dicts,
    sensitive_header_values,
)

CATALOG_VERSION = "2026.12"
MAX_DISCOVERY_RESPONSE_BYTES = 2 * 1024 * 1024  # 2 MiB
ANTHROPIC_VERSION = "2023-06-01"

_ALWAYS_BLOCKED_HOSTNAMES = frozenset(
    {
        "metadata.google.internal",
        "metadata.goog",
        "instance-data",
    }
)

_ALWAYS_BLOCKED_NETWORKS = (
    ipaddress.ip_network("169.254.0.0/16"),  # IPv4 link-local & cloud IMDS
    ipaddress.ip_network("100.100.100.200/32"),  # Alibaba Cloud metadata
    ipaddress.ip_network("0.0.0.0/8"),  # Unspecified / this-network
    ipaddress.ip_network("fe80::/10"),  # IPv6 link-local
    ipaddress.ip_network("fd00:ec2::254/128"),  # AWS IPv6 IMDS
    ipaddress.ip_network("::/128"),  # IPv6 unspecified
)

_PRIVATE_NETWORKS = (
    ipaddress.ip_network("127.0.0.0/8"),  # IPv4 loopback
    ipaddress.ip_network("10.0.0.0/8"),  # RFC1918
    ipaddress.ip_network("172.16.0.0/12"),  # RFC1918
    ipaddress.ip_network("192.168.0.0/16"),  # RFC1918
    ipaddress.ip_network("::1/128"),  # IPv6 loopback
    ipaddress.ip_network("fc00::/7"),  # IPv6 unique-local
)

_NON_CHAT_KEYWORDS = (
    "audio",
    "tts",
    "whisper",
    "transcribe",
    "realtime",
    "moderation",
    "embedding",
    "embed",
    "dall-e",
    "sora",
    "imagen",
    "veo",
    "music",
    "speech",
    "ocr",
    "rerank",
    "babbage",
    "davinci",
    "curie",
    "ada",
    "computer-use",
    "container",
    "sample_spec",
    "prompt-guard",
    "safeguard",
    "1-month-commitment",
    "6-month-commitment",
    "provisioned",
    "together-ai-",
    "fireworks-ai-",
)

_DATED_SUFFIX_RE = re.compile(
    r"(?:-\d{4}-\d{2}-\d{2}|-\d{8}|-\d{6}|-\d{4}|@\d{8})$"
)
_KEY_QUERY_RE = re.compile(r"([?&](?:api_)?key=)[^&\s\"']+", re.IGNORECASE)

VENDOR_CATALOG: list[dict[str, Any]] = [
    # --- International ---
    {
        "id": "openai",
        "label": "OpenAI",
        "label_zh": "OpenAI",
        "category": "international",
        "icon": "/vendor-icons/openai.svg",
        "monochrome": True,
        "protocol": "openai_compatible",
        "base_url": "https://api.openai.com/v1",
        "models": ["gpt-6.2-sol", "gpt-6-luna", "gpt-4.1", "o4-mini", "gpt-4o-mini"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "GPT-6, GPT-4.1 & o-series reasoning models",
        "description_zh": "GPT-6、GPT-4.1 与 o 系列推理模型",
    },
    {
        "id": "anthropic",
        "label": "Anthropic",
        "label_zh": "Anthropic (Claude)",
        "category": "international",
        "icon": "/vendor-icons/claude-color.svg",
        "monochrome": False,
        "protocol": "anthropic",
        "base_url": "https://api.anthropic.com",
        "models": [
            "claude-opus-5-5",
            "claude-sonnet-5-5",
            "claude-opus-4-8",
            "claude-sonnet-4-6",
            "claude-haiku-4-5",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Claude native Messages API via LiteLLM",
        "description_zh": "Claude 原生 Messages 协议（LiteLLM 适配）",
    },
    {
        "id": "gemini",
        "label": "Google Gemini",
        "label_zh": "Google Gemini",
        "category": "international",
        "icon": "/vendor-icons/gemini-color.svg",
        "monochrome": False,
        "protocol": "gemini",
        "base_url": "",
        "models": [
            "gemini-4-neon",
            "gemini-4-hydrogen",
            "gemini-3.8-flash",
            "gemini-2.5-pro",
            "gemini-2.5-flash",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Gemini AI Studio native adapter via LiteLLM",
        "description_zh": "Google Gemini 原生协议（LiteLLM 适配）",
    },
    {
        "id": "xai",
        "label": "xAI (Grok)",
        "label_zh": "xAI (Grok)",
        "category": "international",
        "icon": "/vendor-icons/xai.svg",
        "monochrome": True,
        "protocol": "litellm_native",
        "base_url": "https://api.x.ai/v1",
        "models": ["grok-4.7", "grok-4.6", "grok-code-fast"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "xAI Grok models via LiteLLM",
        "description_zh": "xAI Grok 系列模型",
    },
    {
        "id": "mistral",
        "label": "Mistral AI",
        "label_zh": "Mistral AI",
        "category": "international",
        "icon": "/vendor-icons/mistral-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "https://api.mistral.ai/v1",
        "models": [
            "mistral-large-latest",
            "mistral-large-4",
            "codestral-latest",
            "mistral-small-latest",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Mistral & Codestral via LiteLLM",
        "description_zh": "Mistral 与 Codestral 代码模型",
    },
    {
        "id": "groq",
        "label": "Groq",
        "label_zh": "Groq",
        "category": "international",
        "icon": "/vendor-icons/groq.svg",
        "monochrome": True,
        "protocol": "litellm_native",
        "base_url": "https://api.groq.com/openai/v1",
        "models": [
            "qwen/qwen3.8-27b",
            "openai/gpt-oss-120b",
            "llama-3.3-70b-versatile",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Ultra-fast LPU inference via LiteLLM",
        "description_zh": "超低延迟 LPU 推理引擎",
    },
    {
        "id": "cohere",
        "label": "Cohere",
        "label_zh": "Cohere",
        "category": "international",
        "icon": "/vendor-icons/cohere-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "",
        "models": [
            "command-a-plus-05-2026",
            "command-a-reasoning-08-2025",
            "command-a-03-2025",
        ],
        "supports_model_discovery": False,
        "requires_api_key_for_discovery": True,
        "description": "Command A enterprise RAG & reasoning models",
        "description_zh": "Command A 企业级检索增强与推理模型",
    },
    {
        "id": "perplexity",
        "label": "Perplexity",
        "label_zh": "Perplexity",
        "category": "international",
        "icon": "/vendor-icons/perplexity-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "https://api.perplexity.ai",
        "models": ["sonar-reasoning-pro", "sonar-pro", "sonar"],
        "supports_model_discovery": False,
        "requires_api_key_for_discovery": True,
        "description": "Online search-augmented Sonar models",
        "description_zh": "自带联网搜索的 Sonar 模型",
    },
    # --- China Domestic ---
    {
        "id": "deepseek",
        "label": "DeepSeek",
        "label_zh": "DeepSeek 深度求索",
        "category": "china",
        "icon": "/vendor-icons/deepseek-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.deepseek.com/v1",
        "models": [
            "deepseek-v4-pro",
            "deepseek-v4-flash",
            "deepseek-chat",
            "deepseek-reasoner",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "DeepSeek V4 / V3 / R1 official API",
        "description_zh": "DeepSeek V4 / V3 / R1 官方接口",
    },
    {
        "id": "qwen",
        "label": "Alibaba Qwen",
        "label_zh": "阿里云百炼 (通义千问)",
        "category": "china",
        "icon": "/vendor-icons/qwen-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "models": [
            "qwen4-max",
            "qwen3.8-max",
            "qwen3.8-flash",
            "qwen-max",
            "qwen-plus",
            "qwq-plus",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "DashScope OpenAI-compatible endpoint",
        "description_zh": "阿里云 DashScope 兼容端点",
    },
    {
        "id": "zhipu",
        "label": "Zhipu GLM",
        "label_zh": "智谱 AI (GLM)",
        "category": "china",
        "icon": "/vendor-icons/zhipu-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://open.bigmodel.cn/api/paas/v4",
        "models": ["glm-5.4", "glm-5.3-flash", "glm-5", "glm-4.7"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Zhipu Open Platform GLM-5 / GLM-4",
        "description_zh": "智谱开放平台 GLM-5 / GLM-4 系列",
    },
    {
        "id": "moonshot",
        "label": "Moonshot Kimi",
        "label_zh": "月之暗面 (Kimi)",
        "category": "china",
        "icon": "/vendor-icons/kimi-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.moonshot.cn/v1",
        "models": ["kimi-k3.1-pro", "kimi-k3", "kimi-k2.7-code", "kimi-latest"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Kimi K3 long-context & coding models",
        "description_zh": "Kimi K3 长上下文与编程模型",
    },
    {
        "id": "doubao",
        "label": "Volcengine Ark",
        "label_zh": "火山引擎方舟 (豆包)",
        "category": "china",
        "icon": "/vendor-icons/doubao-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://ark.cn-beijing.volces.com/api/v3",
        "models": [
            "doubao-seed-2-1-pro-260915",
            "doubao-seed-2-1-lite-260915",
            "doubao-seed-2-0-code-preview-260215",
            "deepseek-v3-2-251201",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Volcengine Ark endpoints",
        "description_zh": "火山方舟豆包与满血托管接入点",
    },
    {
        "id": "minimax",
        "label": "MiniMax",
        "label_zh": "MiniMax",
        "category": "china",
        "icon": "/vendor-icons/minimax-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.minimax.chat/v1",
        "models": ["MiniMax-M3.1-Flash", "MiniMax-M3", "MiniMax-M2.5"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "MiniMax M3 long-context API",
        "description_zh": "MiniMax M3 长上下文模型接口",
    },
    {
        "id": "siliconflow",
        "label": "SiliconFlow",
        "label_zh": "硅基流动 (SiliconFlow)",
        "category": "china",
        "icon": "/vendor-icons/siliconcloud-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.siliconflow.cn/v1",
        "models": [
            "deepseek-ai/DeepSeek-V3.2",
            "deepseek-ai/DeepSeek-R1",
            "Qwen/Qwen3-Coder-480B-A35B-Instruct",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Hosted open-weights inference cloud",
        "description_zh": "高性价比开源模型托管推理云",
    },
    {
        "id": "hunyuan",
        "label": "Tencent Hunyuan",
        "label_zh": "腾讯混元",
        "category": "china",
        "icon": "/vendor-icons/hunyuan-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.hunyuan.cloud.tencent.com/v1",
        "models": ["hunyuan-turbos-latest", "hunyuan-t1-latest"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Tencent Cloud Hunyuan OpenAI-compatible API",
        "description_zh": "腾讯云混元 OpenAI 兼容接口",
    },
    {
        "id": "wenxin",
        "label": "Baidu Qianfan",
        "label_zh": "百度千帆 (文心)",
        "category": "china",
        "icon": "/vendor-icons/wenxin-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://qianfan.baidubce.com/v2",
        "models": ["ernie-4.5-turbo-128k", "ernie-x1-turbo-32k"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Baidu Qianfan V2 OpenAI-compatible API",
        "description_zh": "百度千帆 V2 兼容接口",
    },
    {
        "id": "longcat",
        "label": "Meituan LongCat",
        "label_zh": "美团 LongCat",
        "category": "china",
        "icon": "",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.longcat.chat/openai/v1",
        "models": ["LongCat-Flash-Chat", "longcat-2.0"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Meituan LongCat 1M-context reasoning models",
        "description_zh": "美团 LongCat 百万上下文推理模型",
    },
    {
        "id": "mimo",
        "label": "Xiaomi MiMo",
        "label_zh": "小米 MiMo",
        "category": "china",
        "icon": "",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.xiaomimimo.com/v1",
        "models": ["mimo-v2.6-pro", "mimo-v2-flash"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Xiaomi MiMo lightweight reasoning models",
        "description_zh": "小米 MiMo 高效推理模型",
    },
    {
        "id": "stepfun",
        "label": "StepFun",
        "label_zh": "阶跃星辰 (StepFun)",
        "category": "china",
        "icon": "",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "https://api.stepfun.com/v1",
        "models": ["step-3.7-flash", "step-2-16k"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "StepFun multimodal & reasoning models",
        "description_zh": "阶跃星辰多模态与推理模型",
    },
    # --- Cloud / Aggregator / Local ---
    {
        "id": "openrouter",
        "label": "OpenRouter",
        "label_zh": "OpenRouter 聚合",
        "category": "cloud_local",
        "icon": "/vendor-icons/openrouter.svg",
        "monochrome": True,
        "protocol": "litellm_native",
        "base_url": "https://openrouter.ai/api/v1",
        "models": [
            "openai/gpt-6.2-sol",
            "anthropic/claude-fable-5.2",
            "google/gemini-4-hydrogen",
            "deepseek/deepseek-v4-pro",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": False,
        "description": "Unified multi-model router via LiteLLM",
        "description_zh": "全球多模型聚合路由",
    },
    {
        "id": "azure",
        "label": "Azure OpenAI",
        "label_zh": "Azure OpenAI",
        "category": "cloud_local",
        "icon": "/vendor-icons/azure-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "https://YOUR-RESOURCE.openai.azure.com",
        "models": ["gpt-6.2-sol", "gpt-6-luna", "gpt-4.1", "gpt-4o-mini"],
        "supports_model_discovery": False,
        "requires_api_key_for_discovery": True,
        "description": "Enterprise Azure OpenAI deployment",
        "description_zh": "企业级 Azure OpenAI 部署",
    },
    {
        "id": "bedrock",
        "label": "AWS Bedrock",
        "label_zh": "AWS Bedrock",
        "category": "cloud_local",
        "icon": "/vendor-icons/bedrock-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "",
        "models": [
            "us.anthropic.claude-sonnet-4-6",
            "us.anthropic.claude-opus-4-6-v1",
            "us.openai.gpt-6-luna",
        ],
        "supports_model_discovery": False,
        "requires_api_key_for_discovery": True,
        "description": "AWS Bedrock native adapter via LiteLLM",
        "description_zh": "AWS Bedrock 原生适配（LiteLLM）",
    },
    {
        "id": "vertex",
        "label": "Google Vertex AI",
        "label_zh": "Google Vertex AI",
        "category": "cloud_local",
        "icon": "/vendor-icons/vertexai-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "",
        "models": [
            "gemini-4-neon",
            "gemini-3.8-flash",
            "claude-sonnet-5-5",
            "claude-opus-5-5",
        ],
        "supports_model_discovery": False,
        "requires_api_key_for_discovery": True,
        "description": "Google Cloud Vertex AI via LiteLLM",
        "description_zh": "GCP Vertex AI 原生适配",
    },
    {
        "id": "together",
        "label": "Together AI",
        "label_zh": "Together AI",
        "category": "cloud_local",
        "icon": "/vendor-icons/together-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "https://api.together.xyz/v1",
        "models": [
            "zai-org/GLM-5.3",
            "MiniMaxAI/MiniMax-M3",
            "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Fast open-weights inference cloud",
        "description_zh": "开源模型云推理平台",
    },
    {
        "id": "fireworks",
        "label": "Fireworks AI",
        "label_zh": "Fireworks AI",
        "category": "cloud_local",
        "icon": "/vendor-icons/fireworks-color.svg",
        "monochrome": False,
        "protocol": "litellm_native",
        "base_url": "https://api.fireworks.ai/inference/v1",
        "models": [
            "accounts/fireworks/models/deepseek-v4-pro",
            "accounts/fireworks/models/deepseek-v4-flash",
            "accounts/fireworks/models/kimi-k3",
            "accounts/fireworks/models/qwen4-max",
        ],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": True,
        "description": "Low-latency serverless inference",
        "description_zh": "低延迟 Serverless 模型推理",
    },
    {
        "id": "ollama",
        "label": "Ollama (Local)",
        "label_zh": "Ollama 本地模型",
        "category": "cloud_local",
        "icon": "/vendor-icons/ollama.svg",
        "monochrome": True,
        "protocol": "openai_compatible",
        "base_url": "http://127.0.0.1:11434/v1",
        "models": ["qwen3:14b", "deepseek-r1:14b", "llama3.3"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": False,
        "description": "Local Ollama OpenAI-compatible server",
        "description_zh": "本机 Ollama 服务（无需 API Key）",
    },
    {
        "id": "vllm",
        "label": "vLLM / Custom",
        "label_zh": "vLLM / 自建中转",
        "category": "cloud_local",
        "icon": "/vendor-icons/vllm-color.svg",
        "monochrome": False,
        "protocol": "openai_compatible",
        "base_url": "http://127.0.0.1:8001/v1",
        "models": ["Qwen/Qwen3-32B", "deepseek-ai/DeepSeek-V3.2"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": False,
        "description": "Self-hosted vLLM or custom OpenAI relay",
        "description_zh": "自建 vLLM 或任意 OpenAI 兼容中转站",
    },
    {
        "id": "mock",
        "label": "Built-in Mock",
        "label_zh": "内置 Mock 模拟",
        "category": "cloud_local",
        "icon": "",
        "monochrome": False,
        "protocol": "mock",
        "base_url": "mock://custom.local/v1",
        "models": ["gpt-6-luna", "gpt-4o-mini"],
        "supports_model_discovery": True,
        "requires_api_key_for_discovery": False,
        "description": "Local simulator for failover & PII testing",
        "description_zh": "本地故障转移与脱敏测试模拟器",
    },
]

_VENDOR_BY_ID: dict[str, dict[str, Any]] = {v["id"]: v for v in VENDOR_CATALOG}

_VENDOR_LITELLM_PROVIDERS: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = {
    "openai": (("openai",), ("openai/",)),
    "anthropic": (("anthropic",), ("anthropic/",)),
    "gemini": (("gemini",), ("gemini/",)),
    "xai": (("xai",), ("xai/",)),
    "mistral": (("mistral",), ("mistral/",)),
    "groq": (("groq",), ("groq/",)),
    "cohere": (("cohere_chat", "cohere"), ("cohere_chat/", "cohere/")),
    "perplexity": (("perplexity",), ("perplexity/",)),
    "deepseek": (("deepseek",), ("deepseek/",)),
    "qwen": (
        ("dashscope", "qwen_ai_platform", "qwencloud"),
        ("dashscope/", "qwen_ai_platform/", "qwencloud/"),
    ),
    "zhipu": (("zai", "zhipu"), ("zai/", "zhipu/")),
    "moonshot": (("moonshot",), ("moonshot/",)),
    "doubao": (("volcengine",), ("volcengine/",)),
    "minimax": (("minimax",), ("minimax/",)),
    "hunyuan": (("tencent",), ("tencent/",)),
    "mimo": (("xiaomi_mimo",), ("xiaomi_mimo/",)),
    "openrouter": (("openrouter",), ("openrouter/",)),
    "azure": (("azure",), ("azure/",)),
    "bedrock": (("bedrock", "bedrock_converse"), ("bedrock/",)),
    "vertex": (
        ("vertex_ai", "vertex_ai-anthropic_models"),
        ("vertex_ai/",),
    ),
    "together": (("together_ai",), ("together_ai/",)),
    "fireworks": (("fireworks_ai",), ("fireworks_ai/",)),
    "ollama": (("ollama",), ("ollama/",)),
}

_COMMON_LITELLM_PREFIXES = (
    "openai/",
    "anthropic/",
    "gemini/",
    "deepseek/",
    "dashscope/",
    "zai/",
    "moonshot/",
    "volcengine/",
    "minimax/",
    "xai/",
    "mistral/",
    "groq/",
    "openrouter/",
    "vertex_ai/",
    "bedrock/",
    "together_ai/",
    "fireworks_ai/",
    "xiaomi_mimo/",
    "tencent/",
    "perplexity/",
    "cohere_chat/",
    "cohere/",
    "azure/",
    "ollama/",
)


class _ResponseTooLargeError(Exception):
    pass


def _positive_int(val: Any) -> int | None:
    if isinstance(val, bool):
        return None
    if isinstance(val, (int, float)) and val > 0:
        return int(val)
    return None


@lru_cache(maxsize=1)
def get_litellm_version() -> str:
    try:
        return importlib.metadata.version("litellm")
    except Exception:
        return "unknown"


def _get_litellm_model_cost() -> dict[str, Any]:
    try:
        import litellm

        mc = getattr(litellm, "model_cost", None)
        return mc if isinstance(mc, dict) else {}
    except Exception:
        return {}


@lru_cache(maxsize=2048)
def lookup_litellm_model_limits(
    model_id: str, vendor: str = ""
) -> tuple[int | None, int | None]:
    """Look up (context_window, max_output_tokens) in litellm.model_cost."""
    cleaned = (model_id or "").strip()
    if not cleaned:
        return None, None

    mc = _get_litellm_model_cost()
    if not mc:
        return None, None

    vendor_key = (vendor or "").strip().lower()
    candidates: list[str] = [cleaned]
    if cleaned.lower() != cleaned:
        candidates.append(cleaned.lower())

    if vendor_key and vendor_key in _VENDOR_LITELLM_PROVIDERS:
        _, prefixes = _VENDOR_LITELLM_PROVIDERS[vendor_key]
        for pref in prefixes:
            if not cleaned.startswith(pref):
                candidates.append(f"{pref}{cleaned}")
                if cleaned.lower() != cleaned:
                    candidates.append(f"{pref}{cleaned.lower()}")

    if "/" in cleaned:
        after_first = cleaned.split("/", 1)[1]
        after_last = cleaned.rsplit("/", 1)[-1]
        for stripped in (after_first, after_last):
            if stripped and stripped not in candidates:
                candidates.append(stripped)
            if stripped and stripped.lower() not in candidates:
                candidates.append(stripped.lower())

    for pref in _COMMON_LITELLM_PREFIXES:
        if not cleaned.startswith(pref):
            cand = f"{pref}{cleaned}"
            if cand not in candidates:
                candidates.append(cand)

    for key in candidates:
        info = mc.get(key)
        if not isinstance(info, dict):
            continue
        ctx = _positive_int(info.get("max_input_tokens")) or _positive_int(
            info.get("max_tokens")
        )
        out = _positive_int(info.get("max_output_tokens")) or _positive_int(
            info.get("max_tokens")
        )
        if ctx is not None or out is not None:
            return ctx, out

    return None, None


def _is_clean_chat_model(raw_key: str, model_id: str, info: dict[str, Any]) -> bool:
    mode = info.get("mode")
    if mode is not None and mode != "chat":
        return False

    low = model_id.lower()
    raw_low = raw_key.lower()
    if not model_id or len(model_id) > 120:
        return False
    if raw_low.startswith("ft:") or low.startswith("ft:") or ":ft-" in low:
        return False
    if "/*/" in raw_low or "*" in model_id:
        return False
    if any(
        raw_low.startswith(pref)
        for pref in (
            "azure/eu/",
            "azure/us/",
            "azure/global/",
            "bedrock/ap-",
            "bedrock/eu-",
            "bedrock/us-",
            "bedrock/ca-",
            "bedrock/sa-",
            "bedrock/me-",
            "tencent/ap-",
        )
    ):
        return False
    for kw in _NON_CHAT_KEYWORDS:
        if kw in low or kw in raw_low:
            return False
    return True


@lru_cache(maxsize=64)
def _cached_litellm_vendor_models(vendor_id: str, limit: int) -> tuple[str, ...]:
    vendor_key = (vendor_id or "").strip().lower()
    spec = _VENDOR_LITELLM_PROVIDERS.get(vendor_key)
    if not spec:
        return ()

    providers, strip_prefixes = spec
    provider_set = set(providers)
    mc = _get_litellm_model_cost()
    if not mc:
        return ()

    candidates: list[str] = []
    seen: set[str] = set()
    for raw_key, info in mc.items():
        if not isinstance(info, dict):
            continue
        if info.get("litellm_provider") not in provider_set:
            continue

        model_id = raw_key
        for pref in strip_prefixes:
            if model_id.startswith(pref):
                model_id = model_id[len(pref) :]
                break

        if not _is_clean_chat_model(raw_key, model_id, info):
            continue

        # For Azure, avoid nested region paths like eu/gpt-4o
        if vendor_key == "azure" and "/" in model_id:
            continue
        # For Bedrock, avoid region-prefixed paths with slashes
        if vendor_key == "bedrock" and "/" in model_id:
            continue

        if model_id not in seen:
            seen.add(model_id)
            candidates.append(model_id)

    # Drop dated snapshots when a non-dated base name already exists
    candidate_set = set(candidates)
    filtered: list[str] = []
    for mid in candidates:
        base = _DATED_SUFFIX_RE.sub("", mid)
        if base != mid and base in candidate_set:
            continue
        filtered.append(mid)

    filtered.sort(key=lambda m: m.lower())
    return tuple(filtered[: max(0, limit)])


def get_litellm_vendor_models(vendor_id: str, limit: int = 40) -> list[str]:
    """Extract clean chat models for a vendor from litellm.model_cost."""
    return list(_cached_litellm_vendor_models(vendor_id, limit))


def _enrich_limits(
    model_id: str,
    vendor: str = "",
    context_window: int | None = None,
    max_output_tokens: int | None = None,
) -> tuple[int | None, int | None]:
    ctx = _positive_int(context_window)
    out = _positive_int(max_output_tokens)
    if ctx is None or out is None:
        ll_ctx, ll_out = lookup_litellm_model_limits(model_id, vendor)
        if ctx is None:
            ctx = ll_ctx
        if out is None:
            out = ll_out
    if ctx is None:
        from app.modules.gateway.domain.context_analyzer import lookup_context_window

        ctx = lookup_context_window(model_id)
    return ctx, out


def build_vendor_catalog() -> dict[str, Any]:
    """Build the unified vendor catalog payload matching VendorCatalogOut."""
    vendors_out: list[dict[str, Any]] = []
    for spec in VENDOR_CATALOG:
        vid = spec["id"]
        models = list(spec["models"])
        details: list[dict[str, Any]] = []
        for mid in models:
            ctx, out = _enrich_limits(mid, vid)
            details.append(
                {
                    "id": mid,
                    "context_window": ctx,
                    "max_output_tokens": out,
                    "recommended": True,
                }
            )
        vendors_out.append(
            {
                "id": vid,
                "label": spec["label"],
                "label_zh": spec["label_zh"],
                "category": spec["category"],
                "icon": spec["icon"],
                "monochrome": bool(spec.get("monochrome", False)),
                "protocol": spec["protocol"],
                "base_url": spec["base_url"],
                "models": models,
                "model_details": details,
                "supports_model_discovery": bool(spec["supports_model_discovery"]),
                "requires_api_key_for_discovery": bool(
                    spec["requires_api_key_for_discovery"]
                ),
                "description": spec["description"],
                "description_zh": spec["description_zh"],
            }
        )
    return {
        "version": CATALOG_VERSION,
        "litellm_version": get_litellm_version(),
        "vendors": vendors_out,
    }


def _check_ip_allowed(
    ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address,
    *,
    allow_private: bool,
) -> None:
    targets: list[ipaddress.IPv4Address | ipaddress.IPv6Address] = [ip_obj]
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        targets.append(ip_obj.ipv4_mapped)

    for target in targets:
        for net in _ALWAYS_BLOCKED_NETWORKS:
            if target.version == net.version and target in net:
                raise GatewayHttpError(
                    400,
                    f"UPSTREAM_URL_BLOCKED: Upstream IP '{target}' is in a blocked link-local or cloud metadata range",
                    "upstream_url_blocked",
                )
        if not allow_private:
            for net in _PRIVATE_NETWORKS:
                if target.version == net.version and target in net:
                    raise GatewayHttpError(
                        400,
                        f"UPSTREAM_URL_BLOCKED: Private or loopback IP '{target}' is blocked by server policy",
                        "upstream_url_blocked",
                    )


def validate_upstream_base_url(
    base_url: str,
    protocol: str,
    allow_private: bool = True,
) -> str:
    """Strictly validate an upstream base URL against SSRF & malformed schemes."""
    cleaned = (base_url or "").strip()
    if protocol == "mock" and cleaned.startswith("mock://"):
        return cleaned

    if not cleaned:
        raise GatewayHttpError(
            400,
            "INVALID_UPSTREAM_URL: Upstream base URL is required",
            "invalid_upstream_url",
        )

    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise GatewayHttpError(
            400,
            f"INVALID_UPSTREAM_URL: Unsupported URL scheme '{parsed.scheme or 'none'}'; only http/https are allowed",
            "invalid_upstream_url",
        )

    if parsed.username is not None or parsed.password is not None:
        raise GatewayHttpError(
            400,
            "INVALID_UPSTREAM_URL: Embedded credentials in upstream URL are not permitted",
            "invalid_upstream_url",
        )

    hostname = (parsed.hostname or "").strip()
    if not hostname:
        raise GatewayHttpError(
            400,
            "INVALID_UPSTREAM_URL: Upstream URL must include a valid hostname",
            "invalid_upstream_url",
        )

    try:
        port = parsed.port
    except ValueError as exc:
        raise GatewayHttpError(
            400,
            f"INVALID_UPSTREAM_URL: Invalid port in upstream URL ({exc})",
            "invalid_upstream_url",
        ) from exc

    host_low = hostname.rstrip(".").lower()
    if host_low in _ALWAYS_BLOCKED_HOSTNAMES:
        raise GatewayHttpError(
            400,
            f"UPSTREAM_URL_BLOCKED: Cloud metadata host '{hostname}' is blocked",
            "upstream_url_blocked",
        )

    if not allow_private and (
        host_low == "localhost" or host_low.endswith(".localhost")
    ):
        raise GatewayHttpError(
            400,
            f"UPSTREAM_URL_BLOCKED: Loopback host '{hostname}' is blocked by server policy",
            "upstream_url_blocked",
        )

    # Check literal IP first
    try:
        literal_ip = ipaddress.ip_address(hostname)
    except ValueError:
        literal_ip = None

    if literal_ip is not None:
        _check_ip_allowed(literal_ip, allow_private=allow_private)
        return cleaned

    # Resolve DNS and check every returned IP; ignore resolution failures so unreachable
    # hostnames degrade cleanly to upstream error / catalog fallback.
    target_port = port or (443 if parsed.scheme == "https" else 80)
    try:
        addr_infos = socket.getaddrinfo(hostname, target_port, type=socket.SOCK_STREAM)
    except (socket.gaierror, OSError):
        return cleaned

    for _, _, _, _, sockaddr in addr_infos:
        if not sockaddr:
            continue
        raw_ip = str(sockaddr[0]).split("%", 1)[0]
        try:
            resolved_ip = ipaddress.ip_address(raw_ip)
        except ValueError:
            continue
        _check_ip_allowed(resolved_ip, allow_private=allow_private)

    return cleaned


def _scrub_secret(
    text: str, secret: str, extra_secrets: list[str] | None = None
) -> str:
    if not text:
        return ""
    scrubbed = _KEY_QUERY_RE.sub(r"\1***", text)
    for item in [secret, *(extra_secrets or [])]:
        if not item:
            continue
        scrubbed = scrubbed.replace(item, "***")
        encoded = quote(item, safe="")
        if encoded and encoded != item:
            scrubbed = scrubbed.replace(encoded, "***")
    return scrubbed


def _truncate_error(
    text: str,
    secret: str,
    max_len: int = 300,
    extra_secrets: list[str] | None = None,
) -> str:
    cleaned = " ".join(_scrub_secret(text, secret, extra_secrets).split())
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1] + "…"


def _build_anthropic_models_url(base_url: str) -> str:
    trimmed = base_url.rstrip("/")
    if trimmed.endswith("/v1/models"):
        return trimmed
    if trimmed.endswith("/v1"):
        return f"{trimmed}/models"
    return f"{trimmed}/v1/models"


def _build_gemini_models_url(base_url: str) -> str:
    trimmed = base_url.rstrip("/")
    if trimmed.endswith("/v1beta/models"):
        return trimmed
    if trimmed.endswith("/v1beta"):
        return f"{trimmed}/models"
    return f"{trimmed}/v1beta/models"


def _build_openai_models_url(base_url: str) -> str:
    trimmed = base_url.rstrip("/")
    if trimmed.endswith("/models"):
        return trimmed
    return f"{trimmed}/models"


def _build_ollama_tags_url(base_url: str) -> str:
    parsed = urlparse(base_url)
    return f"{parsed.scheme}://{parsed.netloc}/api/tags"


async def _fetch_json_limited(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    params: dict[str, Any] | None = None,
    timeout_seconds: float = 10.0,
) -> tuple[int, Any, str]:
    """Perform GET with follow_redirects=False and 2 MiB body cap.

    Returns (status_code, parsed_json_or_none, raw_text_preview).
    """
    async with client.stream(
        "GET",
        url,
        headers=headers or {},
        params=params,
        timeout=timeout_seconds,
        follow_redirects=False,
    ) as resp:
        content_len = resp.headers.get("content-length")
        if content_len:
            try:
                if int(content_len) > MAX_DISCOVERY_RESPONSE_BYTES:
                    raise _ResponseTooLargeError(
                        f"Upstream response exceeded {MAX_DISCOVERY_RESPONSE_BYTES} bytes"
                    )
            except ValueError:
                pass

        buf = bytearray()
        async for chunk in resp.aiter_bytes():
            buf.extend(chunk)
            if len(buf) > MAX_DISCOVERY_RESPONSE_BYTES:
                raise _ResponseTooLargeError(
                    f"Upstream response exceeded {MAX_DISCOVERY_RESPONSE_BYTES} bytes"
                )

        raw_bytes = bytes(buf)
        raw_text = raw_bytes.decode("utf-8", errors="replace")
        parsed: Any = None
        if raw_bytes:
            try:
                parsed = json.loads(raw_text)
            except ValueError:
                parsed = None
        return resp.status_code, parsed, raw_text


def _parse_anthropic_models(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        return []
    out: list[dict[str, Any]] = []
    for item in payload["data"]:
        if not isinstance(item, dict):
            continue
        mid = str(item.get("id") or "").strip()
        if not mid:
            continue
        display_name = item.get("display_name")
        out.append(
            {
                "id": mid,
                "display_name": str(display_name).strip() if display_name else None,
                "owned_by": "anthropic",
                "context_window": None,
                "max_output_tokens": None,
                "source": "upstream",
            }
        )
    return out


def _parse_gemini_models(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
        return []
    out: list[dict[str, Any]] = []
    for item in payload["models"]:
        if not isinstance(item, dict):
            continue
        methods = item.get("supportedGenerationMethods")
        if isinstance(methods, list) and "generateContent" not in methods:
            continue
        raw_name = str(item.get("name") or "").strip()
        if not raw_name:
            continue
        mid = raw_name[7:] if raw_name.startswith("models/") else raw_name
        if not mid:
            continue
        display_name = item.get("displayName")
        out.append(
            {
                "id": mid,
                "display_name": str(display_name).strip() if display_name else None,
                "owned_by": "google",
                "context_window": _positive_int(item.get("inputTokenLimit")),
                "max_output_tokens": _positive_int(item.get("outputTokenLimit")),
                "source": "upstream",
            }
        )
    return out


def _parse_ollama_tags(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
        return []
    out: list[dict[str, Any]] = []
    for item in payload["models"]:
        if not isinstance(item, dict):
            continue
        mid = str(item.get("name") or item.get("model") or "").strip()
        if not mid:
            continue
        out.append(
            {
                "id": mid,
                "display_name": None,
                "owned_by": "ollama",
                "context_window": None,
                "max_output_tokens": None,
                "source": "upstream",
            }
        )
    return out


def _parse_openai_models(payload: Any) -> list[dict[str, Any]]:
    items: list[Any] = []
    if isinstance(payload, dict):
        if isinstance(payload.get("data"), list):
            items = payload["data"]
        elif isinstance(payload.get("models"), list):
            items = payload["models"]
    elif isinstance(payload, list):
        items = payload

    out: list[dict[str, Any]] = []
    for item in items:
        if isinstance(item, str):
            mid = item.strip()
            if mid:
                out.append(
                    {
                        "id": mid,
                        "display_name": None,
                        "owned_by": None,
                        "context_window": None,
                        "max_output_tokens": None,
                        "source": "upstream",
                    }
                )
            continue
        if not isinstance(item, dict):
            continue
        mid = str(item.get("id") or item.get("name") or "").strip()
        if not mid:
            continue
        display_name = item.get("display_name") or (
            item.get("name") if item.get("id") and item.get("name") != mid else None
        )
        owned_by = item.get("owned_by")
        ctx = _positive_int(item.get("context_window")) or _positive_int(
            item.get("context_length")
        )
        top_provider = item.get("top_provider")
        out_tok = (
            _positive_int(item.get("max_output_tokens"))
            or _positive_int(item.get("max_completion_tokens"))
            or (
                _positive_int(top_provider.get("max_completion_tokens"))
                if isinstance(top_provider, dict)
                else None
            )
        )
        out.append(
            {
                "id": mid,
                "display_name": str(display_name).strip() if display_name else None,
                "owned_by": str(owned_by).strip() if owned_by else None,
                "context_window": ctx,
                "max_output_tokens": out_tok,
                "source": "upstream",
            }
        )
    return out


def _finalize_models(
    raw_models: list[dict[str, Any]],
    *,
    vendor_key: str,
) -> list[dict[str, Any]]:
    preset = _VENDOR_BY_ID.get(vendor_key)
    curated = list(preset["models"]) if preset else []
    curated_order = {mid: idx for idx, mid in enumerate(curated)}

    deduped: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw_models:
        mid = str(item.get("id") or "").strip()
        if not mid or mid in seen:
            continue
        seen.add(mid)
        ctx, out = _enrich_limits(
            mid,
            vendor_key,
            context_window=item.get("context_window"),
            max_output_tokens=item.get("max_output_tokens"),
        )
        is_rec = bool(item.get("recommended")) or (mid in curated_order)
        deduped.append(
            {
                "id": mid,
                "display_name": item.get("display_name"),
                "owned_by": item.get("owned_by"),
                "context_window": ctx,
                "max_output_tokens": out,
                "source": item.get("source") or "catalog",
                "recommended": is_rec,
            }
        )

    def _sort_key(m: dict[str, Any]) -> tuple[int, int, str]:
        mid = m["id"]
        if m["recommended"]:
            return (0, curated_order.get(mid, 10_000), mid.lower())
        return (1, 0, mid.lower())

    deduped.sort(key=_sort_key)
    return deduped


def _build_catalog_fallback_models(vendor_key: str) -> list[dict[str, Any]]:
    preset = _VENDOR_BY_ID.get(vendor_key)
    curated = list(preset["models"]) if preset else []
    raw: list[dict[str, Any]] = [
        {
            "id": mid,
            "display_name": None,
            "owned_by": vendor_key or None,
            "context_window": None,
            "max_output_tokens": None,
            "source": "catalog",
            "recommended": True,
        }
        for mid in curated
    ]
    curated_set = set(curated)
    for mid in get_litellm_vendor_models(vendor_key):
        if mid not in curated_set:
            raw.append(
                {
                    "id": mid,
                    "display_name": None,
                    "owned_by": vendor_key or None,
                    "context_window": None,
                    "max_output_tokens": None,
                    "source": "litellm",
                    "recommended": False,
                }
            )
    return _finalize_models(raw, vendor_key=vendor_key)


def _fallback_result(
    *,
    vendor_key: str,
    discovery_protocol: str,
    endpoint_url: str,
    credential_source: str,
    credential_masked: str,
    latency_ms: int,
    warning_code: str,
    warning: str,
    upstream_error: str | None = None,
    secret: str = "",
    extra_secrets: list[str] | None = None,
) -> dict[str, Any]:
    models = _build_catalog_fallback_models(vendor_key)
    return {
        "source": "catalog_fallback",
        "discovery_protocol": discovery_protocol,
        "endpoint_url": _scrub_secret(endpoint_url, secret, extra_secrets),
        "credential_source": credential_source,
        "credential_masked": credential_masked,
        "models": models,
        "total": len(models),
        "latency_ms": latency_ms,
        "warning": warning,
        "warning_code": warning_code,
        "upstream_error": (
            _truncate_error(upstream_error, secret, extra_secrets=extra_secrets)
            if upstream_error
            else None
        ),
    }


async def discover_upstream_models(
    *,
    protocol: str,
    vendor: str = "",
    base_url: str = "",
    api_key: str = "",
    request_headers: dict[str, str] | None = None,
    credential_source: str = "none",
    credential_masked: str = "",
    timeout_seconds: float = 10.0,
    allow_private: bool = True,
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Discover available models from upstream provider or fall back to curated + LiteLLM catalog."""
    proto = (protocol or "openai_compatible").strip().lower()
    vendor_key = (vendor or "").strip().lower()
    raw_base = (base_url or "").strip()
    clean_key = (api_key or "").strip()
    preset = _VENDOR_BY_ID.get(vendor_key)
    custom_headers = merge_header_dicts({}, request_headers)
    header_secrets = sensitive_header_values(custom_headers)
    custom_auth_headers = {
        "authorization",
        "x-api-key",
        "api-key",
        "x-goog-api-key",
    }
    custom_has_auth = any(
        name.strip().lower() in custom_auth_headers for name in custom_headers
    )

    # 1. Mock protocol
    if proto == "mock" or raw_base.startswith("mock://"):
        mock_preset = preset if preset and preset["models"] else _VENDOR_BY_ID["mock"]
        mock_models = _finalize_models(
            [
                {
                    "id": mid,
                    "display_name": None,
                    "owned_by": vendor_key or "mock",
                    "context_window": None,
                    "max_output_tokens": None,
                    "source": "mock",
                    "recommended": True,
                }
                for mid in mock_preset["models"]
            ],
            vendor_key=vendor_key or "mock",
        )
        return {
            "source": "mock",
            "discovery_protocol": "mock",
            "endpoint_url": raw_base or "mock://custom.local/v1",
            "credential_source": credential_source,
            "credential_masked": credential_masked,
            "models": mock_models,
            "total": len(mock_models),
            "latency_ms": 0,
            "warning": None,
            "warning_code": None,
            "upstream_error": None,
        }

    # 2. Resolve default base_url when empty
    resolved_base = raw_base
    if not resolved_base:
        if proto == "gemini" or vendor_key == "gemini":
            resolved_base = "https://generativelanguage.googleapis.com"
        elif proto == "anthropic" or vendor_key == "anthropic":
            resolved_base = "https://api.anthropic.com"
        elif preset and preset.get("base_url"):
            resolved_base = str(preset["base_url"])

    # 3. Unsupported vendor check (unless custom OpenAI-compatible URL is overridden)
    preset_base = (str(preset["base_url"]).rstrip("/") if preset else "")
    has_custom_openai_override = (
        proto == "openai_compatible"
        and bool(raw_base)
        and raw_base.rstrip("/") != preset_base
        and "YOUR-RESOURCE" not in raw_base
    )
    if (
        preset is not None
        and not preset["supports_model_discovery"]
        and not has_custom_openai_override
    ) or not resolved_base:
        return _fallback_result(
            vendor_key=vendor_key,
            discovery_protocol="catalog",
            endpoint_url="",
            credential_source=credential_source,
            credential_masked=credential_masked,
            latency_ms=0,
            warning_code="UPSTREAM_UNSUPPORTED",
            warning="This vendor does not expose a standard model listing endpoint; showing curated catalog models.",
            secret=clean_key,
            extra_secrets=header_secrets,
        )

    # 4. Strict SSRF & URL validation BEFORE any outbound HTTP request
    validated_base = validate_upstream_base_url(
        resolved_base, proto, allow_private=allow_private
    )
    parsed_base = urlparse(validated_base)
    is_ollama = vendor_key == "ollama" or parsed_base.port == 11434

    # 5. Missing required API key check
    if preset is not None:
        requires_key = bool(preset["requires_api_key_for_discovery"])
    else:
        host_low = (parsed_base.hostname or "").lower()
        requires_key = not (
            is_ollama
            or host_low in ("127.0.0.1", "localhost", "::1", "openrouter.ai")
        )

    if requires_key and not clean_key and not custom_has_auth:
        if proto == "anthropic":
            intended_url = _build_anthropic_models_url(validated_base)
        elif proto == "gemini":
            intended_url = _build_gemini_models_url(validated_base)
        else:
            intended_url = _build_openai_models_url(validated_base)
        return _fallback_result(
            vendor_key=vendor_key,
            discovery_protocol="catalog",
            endpoint_url=intended_url,
            credential_source=credential_source,
            credential_masked=credential_masked,
            latency_ms=0,
            warning_code="NO_API_KEY",
            warning="Provide an API key to query live models from this provider; showing curated catalog models.",
            secret=clean_key,
            extra_secrets=header_secrets,
        )

    # 6-9. Outbound HTTP discovery
    started = time.perf_counter()
    owns_client = http_client is None
    client = (
        httpx.AsyncClient(timeout=timeout_seconds, follow_redirects=False)
        if owns_client
        else http_client
    )

    discovery_protocol = "openai_models"
    endpoint_url = ""
    try:
        if proto == "anthropic":
            discovery_protocol = "anthropic_models"
            endpoint_url = _build_anthropic_models_url(validated_base)
            default_headers = {"anthropic-version": ANTHROPIC_VERSION}
            if clean_key:
                default_headers["x-api-key"] = clean_key
            headers = merge_header_dicts(default_headers, custom_headers)
            status, payload, raw_text = await _fetch_json_limited(
                client,
                endpoint_url,
                headers=headers,
                params={"limit": 100},
                timeout_seconds=timeout_seconds,
            )
            parsed_models = _parse_anthropic_models(payload) if status == 200 else []
        elif proto == "gemini":
            discovery_protocol = "gemini_models"
            endpoint_url = _build_gemini_models_url(validated_base)
            default_headers = {"x-goog-api-key": clean_key} if clean_key else {}
            headers = merge_header_dicts(default_headers, custom_headers)
            status, payload, raw_text = await _fetch_json_limited(
                client,
                endpoint_url,
                headers=headers,
                timeout_seconds=timeout_seconds,
            )
            parsed_models = _parse_gemini_models(payload) if status == 200 else []
        elif is_ollama:
            tags_url = _build_ollama_tags_url(validated_base)
            default_headers = (
                {"Authorization": f"Bearer {clean_key}"} if clean_key else {}
            )
            auth_headers = merge_header_dicts(default_headers, custom_headers)
            discovery_protocol = "ollama_tags"
            endpoint_url = tags_url
            parsed_models = []
            tags_error: str | None = None
            status = 0
            raw_text = ""
            try:
                status, payload, raw_text = await _fetch_json_limited(
                    client,
                    tags_url,
                    headers=auth_headers,
                    timeout_seconds=timeout_seconds,
                )
                if status == 200:
                    parsed_models = _parse_ollama_tags(payload)
                else:
                    tags_error = f"HTTP {status}: {raw_text[:200]}"
            except Exception as exc:
                tags_error = str(exc)

            if not parsed_models:
                discovery_protocol = "openai_models"
                endpoint_url = _build_openai_models_url(validated_base)
                try:
                    status, payload, raw_text = await _fetch_json_limited(
                        client,
                        endpoint_url,
                        headers=auth_headers,
                        timeout_seconds=timeout_seconds,
                    )
                    if status == 200:
                        parsed_models = _parse_openai_models(payload)
                except Exception:
                    if tags_error and status == 0:
                        raise
                    raise
        else:
            discovery_protocol = "openai_models"
            endpoint_url = _build_openai_models_url(validated_base)
            default_headers = (
                {"Authorization": f"Bearer {clean_key}"} if clean_key else {}
            )
            headers = merge_header_dicts(default_headers, custom_headers)
            status, payload, raw_text = await _fetch_json_limited(
                client,
                endpoint_url,
                headers=headers,
                timeout_seconds=timeout_seconds,
            )
            parsed_models = _parse_openai_models(payload) if status == 200 else []

        latency_ms = int((time.perf_counter() - started) * 1000)

        if status in (401, 403):
            return _fallback_result(
                vendor_key=vendor_key,
                discovery_protocol=discovery_protocol,
                endpoint_url=endpoint_url,
                credential_source=credential_source,
                credential_masked=credential_masked,
                latency_ms=latency_ms,
                warning_code="UPSTREAM_AUTH_FAILED",
                warning="Upstream authentication failed (HTTP 401/403); showing catalog fallback models.",
                upstream_error=f"HTTP {status}: {raw_text[:260]}",
                secret=clean_key,
                extra_secrets=header_secrets,
            )

        if 300 <= status < 400:
            return _fallback_result(
                vendor_key=vendor_key,
                discovery_protocol=discovery_protocol,
                endpoint_url=endpoint_url,
                credential_source=credential_source,
                credential_masked=credential_masked,
                latency_ms=latency_ms,
                warning_code="UPSTREAM_ERROR",
                warning="Upstream returned an HTTP redirect which is blocked for security; showing catalog fallback models.",
                upstream_error=f"HTTP {status} redirect blocked",
                secret=clean_key,
                extra_secrets=header_secrets,
            )

        if status != 200:
            return _fallback_result(
                vendor_key=vendor_key,
                discovery_protocol=discovery_protocol,
                endpoint_url=endpoint_url,
                credential_source=credential_source,
                credential_masked=credential_masked,
                latency_ms=latency_ms,
                warning_code="UPSTREAM_ERROR",
                warning=f"Upstream returned HTTP {status}; showing catalog fallback models.",
                upstream_error=f"HTTP {status}: {raw_text[:260]}",
                secret=clean_key,
                extra_secrets=header_secrets,
            )

        if not parsed_models:
            return _fallback_result(
                vendor_key=vendor_key,
                discovery_protocol=discovery_protocol,
                endpoint_url=endpoint_url,
                credential_source=credential_source,
                credential_masked=credential_masked,
                latency_ms=latency_ms,
                warning_code="EMPTY_UPSTREAM_LIST",
                warning="Upstream returned an empty model list; showing catalog fallback models.",
                secret=clean_key,
                extra_secrets=header_secrets,
            )

        finalized = _finalize_models(parsed_models, vendor_key=vendor_key)
        return {
            "source": "upstream",
            "discovery_protocol": discovery_protocol,
            "endpoint_url": _scrub_secret(endpoint_url, clean_key, header_secrets),
            "credential_source": credential_source,
            "credential_masked": credential_masked,
            "models": finalized,
            "total": len(finalized),
            "latency_ms": latency_ms,
            "warning": None,
            "warning_code": None,
            "upstream_error": None,
        }
    except httpx.TimeoutException as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        return _fallback_result(
            vendor_key=vendor_key,
            discovery_protocol=discovery_protocol,
            endpoint_url=endpoint_url,
            credential_source=credential_source,
            credential_masked=credential_masked,
            latency_ms=latency_ms,
            warning_code="UPSTREAM_TIMEOUT",
            warning="Upstream model discovery timed out; showing catalog fallback models.",
            upstream_error=str(exc) or "Request timed out",
            secret=clean_key,
            extra_secrets=header_secrets,
        )
    except (_ResponseTooLargeError, httpx.HTTPError, ValueError, OSError) as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        return _fallback_result(
            vendor_key=vendor_key,
            discovery_protocol=discovery_protocol,
            endpoint_url=endpoint_url,
            credential_source=credential_source,
            credential_masked=credential_masked,
            latency_ms=latency_ms,
            warning_code="UPSTREAM_ERROR",
            warning="Failed to fetch models from upstream; showing catalog fallback models.",
            upstream_error=str(exc) or exc.__class__.__name__,
            secret=clean_key,
            extra_secrets=header_secrets,
        )
    finally:
        if owns_client:
            await client.aclose()
