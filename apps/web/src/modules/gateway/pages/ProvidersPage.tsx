import { useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  Trash2,
  Zap,
  KeyRound,
  Globe,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Pencil,
  Wallet,
  RefreshCw,
  Lock,
  RotateCw,
  Search,
  Power,
  PowerOff,
} from "lucide-react";
import { ApiError } from "@/lib/api-client";
import {
  api,
  type DiscoverModelsResponse,
  type DiscoverModelsWarningCode,
  type Provider,
  type ProviderKeyItem,
  type ProviderRequestHeader,
  type VendorCatalogResponse,
} from "@/modules/gateway/api/gateway";
import { useI18n, type TranslationKey } from "@/modules/gateway/lib/i18n";
import { normalizeProviderRequestHeaders } from "@/modules/gateway/lib/request-headers";
import {
  normalizeVendorCatalogItem,
  VENDOR_CATALOG,
  type VendorCategory,
  type VendorPreset,
} from "@/modules/gateway/lib/vendors";
import { VendorIcon } from "@/modules/gateway/components/VendorIcon";
import { PageHeader } from "@/modules/gateway/components/PageHeader";
import { useAuthStore } from "@/stores/auth-store";
import { hasPermission, useContextStore } from "@/stores/context-store";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import {
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from "@/components/list-row-actions";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface ProvidersPageProps {
  providers: Provider[];
  vendorCatalog?: VendorCatalogResponse;
  catalogFallbackActive?: boolean;
  onRefresh: () => Promise<void>;
}

const KEY_ROUTING_MODES = [
  { id: "order", en: "In order", zh: "按顺序", descEn: "Use #1 until rate-limited or failed", descZh: "优先用第 1 个，失败/限流才切下一个" },
  { id: "rotate", en: "Rotate", zh: "轮询", descEn: "Take turns across enabled keys", descZh: "每次请求轮流使用已启用的 Key" },
  { id: "weighted", en: "Weighted", zh: "加权", descEn: "Spread by each key's weight", descZh: "按每个 Key 的权重比例分配" },
  { id: "least_used", en: "Least used", zh: "最少使用", descEn: "Pick the key with fewest calls", descZh: "优先选择调用次数最少的 Key" },
] as const;

function parseModelList(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function formatContextWindow(tokens?: number | null): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return Math.abs(millions - Math.round(millions)) < 0.06
      ? `${Math.round(millions)}M`
      : `${millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}

type BalanceMethod = ProviderKeyItem["balance_method"];

interface KeyConfigDraft {
  request_headers: ProviderRequestHeader[];
  balance_request_headers: ProviderRequestHeader[];
  balance_url: string;
  balance_path: string;
  balance_method: BalanceMethod;
  balance_token: string;
  low_balance_threshold: string;
}

interface DraftKey extends KeyConfigDraft {
  label: string;
  api_key: string;
  weight: number;
}

function emptyKeyConfig(): KeyConfigDraft {
  return {
    request_headers: [],
    balance_request_headers: [],
    balance_url: "",
    balance_path: "",
    balance_method: "GET",
    balance_token: "",
    low_balance_threshold: "",
  };
}

function makeDraftKey(label = ""): DraftKey {
  return {
    label,
    api_key: "",
    weight: 1,
    ...emptyKeyConfig(),
  };
}

function keyConfigFromItem(key: ProviderKeyItem): KeyConfigDraft {
  return {
    request_headers: (key.request_headers || []).map((header) => ({
      name: header.name,
      value: header.value,
    })),
    balance_request_headers: (key.balance_request_headers || []).map((header) => ({
      name: header.name,
      value: header.value,
    })),
    balance_url: key.balance_url || "",
    balance_path: key.balance_path || "",
    balance_method: key.balance_method === "POST" ? "POST" : "GET",
    balance_token: "",
    low_balance_threshold:
      key.low_balance_threshold != null ? String(key.low_balance_threshold) : "",
  };
}

function parseBalanceThreshold(
  value: string
): { ok: true; value: number | null } | { ok: false } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return { ok: false };
  return { ok: true, value: parsed };
}

function keyConfigPayload(
  config: KeyConfigDraft,
  options: { includeEmptyToken?: boolean } = {}
) {
  const threshold = parseBalanceThreshold(config.low_balance_threshold);
  if (!threshold.ok) {
    throw new Error("Low-balance threshold must be a non-negative number");
  }
  const token = config.balance_token.trim();
  return {
    request_headers: normalizeProviderRequestHeaders(config.request_headers),
    balance_request_headers: normalizeProviderRequestHeaders(
      config.balance_request_headers
    ),
    balance_url: config.balance_url.trim(),
    balance_path: config.balance_path.trim(),
    balance_method: config.balance_method,
    ...(token || options.includeEmptyToken ? { balance_token: token } : {}),
    low_balance_threshold: threshold.value,
  };
}

function isKeyConfigDirty(key: ProviderKeyItem, draft: KeyConfigDraft): boolean {
  if (draft.balance_token.trim()) return true;
  if (draft.balance_url.trim() !== (key.balance_url || "").trim()) return true;
  if (draft.balance_path.trim() !== (key.balance_path || "").trim()) return true;
  if (draft.balance_method !== (key.balance_method || "GET")) return true;
  if (
    JSON.stringify(normalizeProviderRequestHeaders(draft.request_headers)) !==
    JSON.stringify(normalizeProviderRequestHeaders(key.request_headers || []))
  ) {
    return true;
  }
  if (
    JSON.stringify(
      normalizeProviderRequestHeaders(draft.balance_request_headers)
    ) !==
    JSON.stringify(
      normalizeProviderRequestHeaders(key.balance_request_headers || [])
    )
  ) {
    return true;
  }
  const threshold = parseBalanceThreshold(draft.low_balance_threshold);
  if (!threshold.ok) return true;
  return threshold.value !== key.low_balance_threshold;
}

function keyConfigSummary(config: KeyConfigDraft, zh: boolean): string {
  const parts: string[] = [];
  const modelHeaderCount = normalizeProviderRequestHeaders(config.request_headers).length;
  if (modelHeaderCount > 0) {
    parts.push(
      zh
        ? `${modelHeaderCount} 个模型请求头`
        : `${modelHeaderCount} model header${modelHeaderCount > 1 ? "s" : ""}`
    );
  }
  const balanceHeaderCount = normalizeProviderRequestHeaders(
    config.balance_request_headers
  ).length;
  if (balanceHeaderCount > 0) {
    parts.push(
      zh
        ? `${balanceHeaderCount} 个余额请求头`
        : `${balanceHeaderCount} balance header${balanceHeaderCount > 1 ? "s" : ""}`
    );
  }
  if (config.balance_url.trim()) {
    parts.push(`${config.balance_method} ${zh ? "余额查询" : "balance"}`);
  }
  if (config.low_balance_threshold.trim()) {
    parts.push(zh ? `预警 ≤ ${config.low_balance_threshold.trim()}` : `alert ≤ ${config.low_balance_threshold.trim()}`);
  }
  return parts.join(" · ") || (zh ? "未配置" : "Not configured");
}

interface KeyConfigEditorsProps {
  labelPrefix: string;
  zh: boolean;
  config: KeyConfigDraft;
  onChange: (next: KeyConfigDraft) => void;
  hasStoredToken?: boolean;
  tokenMasked?: string;
}

interface RequestHeaderRowsProps {
  kind: "model" | "balance";
  labelPrefix: string;
  zh: boolean;
  headers: ProviderRequestHeader[];
  onChange: (next: ProviderRequestHeader[]) => void;
}

function RequestHeaderRows({
  kind,
  labelPrefix,
  zh,
  headers,
  onChange,
}: RequestHeaderRowsProps) {
  const isBalance = kind === "balance";
  const addLabel = isBalance
    ? `${labelPrefix}: ${zh ? "添加余额请求头" : "Add balance header"}`
    : `${labelPrefix}: ${zh ? "添加请求头" : "Add header"}`;
  const addText = isBalance
    ? zh
      ? "添加余额请求头"
      : "Add balance header"
    : zh
      ? "添加请求头"
      : "Add header";
  const emptyText = isBalance
    ? zh
      ? "余额查询未配置自定义请求头"
      : "No custom balance headers"
    : zh
      ? "该 Key 未配置自定义请求头"
      : "No custom headers for this key";

  function updateHeader(
    index: number,
    field: "name" | "value",
    value: string
  ) {
    onChange(
      headers.map((header, i) =>
        i === index ? { ...header, [field]: value } : header
      )
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-[12px] font-semibold inline-flex items-center gap-1.5">
          <Globe className="h-3.5 w-3.5" />
          {isBalance
            ? zh
              ? "余额查询请求头"
              : "Balance Request Headers"
            : zh
              ? "模型请求头"
              : "Model Request Headers"}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-[11.5px]"
          aria-label={addLabel}
          onClick={() => onChange([...headers, { name: "", value: "" }])}
        >
          <Plus className="h-3.5 w-3.5" />
          {addText}
        </Button>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {isBalance
          ? zh
            ? "仅随余额查询发送，不会用于模型调用。可在这里单独设置 Authorization 等余额接口请求头（例如不加 Bearer 前缀的原始 Token）。敏感值仅显示掩码，保留掩码即保留原值。"
            : "Sent only with balance queries and never with model calls. Use these for balance API headers such as a raw Authorization token without a Bearer prefix. Sensitive values stay masked; leaving a mask unchanged keeps the stored value."
          : zh
            ? "仅随模型调用、流式调用、Embeddings、模型发现和连通性测试发送，不会用于余额查询。敏感值仅显示掩码，保留掩码即保留原值。"
            : "Sent only with model calls, streaming, embeddings, model discovery, and connectivity tests; never with balance queries. Sensitive values stay masked; leaving a mask unchanged keeps the stored value."}
      </p>
      {headers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card/60 px-3 py-2.5 text-[11.5px] text-muted-foreground">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-2">
          {headers.map((header, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-start sm:items-center"
            >
              <Input
                aria-label={
                  isBalance
                    ? zh
                      ? `${labelPrefix} 余额请求头名称 ${idx + 1}`
                      : `${labelPrefix} balance header name ${idx + 1}`
                    : zh
                      ? `${labelPrefix} 请求头名称 ${idx + 1}`
                      : `${labelPrefix} header name ${idx + 1}`
                }
                value={header.name}
                onChange={(event) =>
                  updateHeader(idx, "name", event.target.value)
                }
                placeholder="New-Api-User"
                className="h-8 font-mono text-[12px]"
              />
              <Input
                aria-label={
                  isBalance
                    ? zh
                      ? `${labelPrefix} 余额请求头值 ${idx + 1}`
                      : `${labelPrefix} balance header value ${idx + 1}`
                    : zh
                      ? `${labelPrefix} 请求头值 ${idx + 1}`
                      : `${labelPrefix} header value ${idx + 1}`
                }
                value={header.value}
                onChange={(event) =>
                  updateHeader(idx, "value", event.target.value)
                }
                placeholder="294"
                className="h-8 font-mono text-[12px]"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 justify-self-end sm:justify-self-auto"
                aria-label={
                  isBalance
                    ? zh
                      ? `${labelPrefix}: 删除余额请求头 ${header.name || idx + 1}`
                      : `${labelPrefix}: remove balance header ${header.name || idx + 1}`
                    : zh
                      ? `${labelPrefix}: 删除请求头 ${header.name || idx + 1}`
                      : `${labelPrefix}: remove header ${header.name || idx + 1}`
                }
                onClick={() =>
                  onChange(headers.filter((_, i) => i !== idx))
                }
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function KeyConfigEditors({
  labelPrefix,
  zh,
  config,
  onChange,
  hasStoredToken = false,
  tokenMasked = "",
}: KeyConfigEditorsProps) {
  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-lg border border-border/70 bg-secondary/20 p-2.5">
        <RequestHeaderRows
          kind="model"
          labelPrefix={labelPrefix}
          zh={zh}
          headers={config.request_headers}
          onChange={(request_headers) =>
            onChange({ ...config, request_headers })
          }
        />
      </div>

      <div className="space-y-2 rounded-lg border border-border/70 bg-secondary/20 p-2.5">
        <div className="text-[12px] font-semibold inline-flex items-center gap-1.5">
          <Wallet className="h-3.5 w-3.5" />
          {zh
            ? "余额查询与低余额预警"
            : "Balance Query & Low-Balance Alert"}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-[11.5px]">
              {zh ? "余额查询地址" : "Balance Query URL"}
            </Label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div
                role="group"
                aria-label={
                  zh
                    ? `${labelPrefix} 余额查询请求方法`
                    : `${labelPrefix} balance query HTTP method`
                }
                className="inline-flex self-start rounded-lg bg-muted p-0.5 shrink-0"
              >
                {(["GET", "POST"] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    aria-label={`${labelPrefix}: ${method}`}
                    aria-pressed={config.balance_method === method}
                    onClick={() =>
                      onChange({ ...config, balance_method: method })
                    }
                    className={`min-w-[52px] rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      config.balance_method === method
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {method}
                  </button>
                ))}
              </div>
              <Input
                aria-label={
                  zh
                    ? `${labelPrefix} 余额查询地址`
                    : `${labelPrefix} Balance Query URL`
                }
                value={config.balance_url}
                onChange={(event) =>
                  onChange({ ...config, balance_url: event.target.value })
                }
                placeholder="https://relay.example.com/api/user/self"
                className="h-8 min-w-0 flex-1 font-mono text-[12px]"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-[11.5px]">
              {zh ? "JSON 提取路径" : "JSON Path (Balance Path)"}
            </Label>
            <Input
              aria-label={
                zh
                  ? `${labelPrefix} JSON 提取路径`
                  : `${labelPrefix} JSON Path`
              }
              value={config.balance_path}
              onChange={(event) =>
                onChange({ ...config, balance_path: event.target.value })
              }
              placeholder="data.available_balance"
              className="h-8 font-mono text-[12px]"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[11.5px]">
              {hasStoredToken
                ? zh
                  ? `独立查询 Token（已加密 ${tokenMasked}，仅替换）`
                  : `Balance Token (${tokenMasked}, replace-only)`
                : zh
                  ? "独立查询 Token（可选）"
                  : "Balance Token (optional)"}
            </Label>
            <Input
              type="password"
              aria-label={
                zh
                  ? `${labelPrefix} 余额查询 Token`
                  : `${labelPrefix} Balance Token`
              }
              value={config.balance_token}
              onChange={(event) =>
                onChange({ ...config, balance_token: event.target.value })
              }
              placeholder={
                hasStoredToken
                  ? tokenMasked
                  : "Optional separate auth token"
              }
              className="h-8 font-mono text-[12px]"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-[11.5px]">
              {zh
                ? "低余额预警阈值（数值）"
                : "Low-Balance Alert Threshold"}
            </Label>
            <Input
              type="number"
              step="0.5"
              min="0"
              aria-label={
                zh
                  ? `${labelPrefix} 低余额预警阈值`
                  : `${labelPrefix} Low-Balance Alert Threshold`
              }
              value={config.low_balance_threshold}
              onChange={(event) =>
                onChange({
                  ...config,
                  low_balance_threshold: event.target.value,
                })
              }
              placeholder={zh ? "例如 10" : "e.g. 10.00"}
              className="h-8 font-mono text-[12px]"
            />
          </div>
        </div>
        <div className="space-y-2 rounded-lg border border-border/60 bg-card/50 p-2.5">
          <RequestHeaderRows
            kind="balance"
            labelPrefix={labelPrefix}
            zh={zh}
            headers={config.balance_request_headers}
            onChange={(balance_request_headers) =>
              onChange({ ...config, balance_request_headers })
            }
          />
        </div>
      </div>
    </div>
  );
}

export function ProvidersPage({
  providers,
  vendorCatalog,
  catalogFallbackActive = false,
  onRefresh,
}: ProvidersPageProps) {
  const { locale, t } = useI18n();
  const zh = locale === "zh";
  const user = useAuthStore((s) => s.user);
  const permissions = useContextStore((s) => s.permissions);
  const canManage = hasPermission(
    permissions,
    "gateway:provider:manage",
    Boolean(user?.is_superuser)
  );

  const activeCatalog = useMemo<VendorPreset[]>(
    () =>
      vendorCatalog?.vendors?.length
        ? vendorCatalog.vendors.map(normalizeVendorCatalogItem)
        : VENDOR_CATALOG,
    [vendorCatalog]
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = editingId !== null ? providers.find((p) => p.id === editingId) || null : null;

  const [vendorTab, setVendorTab] = useState<VendorCategory>("international");
  const [vendor, setVendor] = useState("openai");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [protocol, setProtocol] = useState<Provider["protocol"]>("openai_compatible");
  const [baseUrl, setBaseUrl] = useState("");
  const [modelsText, setModelsText] = useState("");
  const [simulateError, setSimulateError] = useState<string>("none");

  // Multi-key routing & creation draft keys
  const [keyRouting, setKeyRouting] = useState<Provider["key_routing"]>("order");
  const [sinkOn429, setSinkOn429] = useState(false);
  const [draftKeys, setDraftKeys] = useState<DraftKey[]>([
    makeDraftKey("Primary"),
  ]);

  // Existing provider key inline editing (replace-only: never shows plaintext!)
  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [newKeySecret, setNewKeySecret] = useState("");
  const [newKeyWeight, setNewKeyWeight] = useState(1);
  const [newKeyConfig, setNewKeyConfig] = useState<KeyConfigDraft>(emptyKeyConfig());
  const [replacingKeyId, setReplacingKeyId] = useState<string | null>(null);
  const [replaceKeyValue, setReplaceKeyValue] = useState("");
  const [editingLabelMap, setEditingLabelMap] = useState<Record<string, string>>({});
  const [keyConfigs, setKeyConfigs] = useState<Record<string, KeyConfigDraft>>({});
  const [keyBusy, setKeyBusy] = useState(false);

  // Dynamic model discovery state
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverResult, setDiscoverResult] = useState<DiscoverModelsResponse | null>(null);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverSearch, setDiscoverSearch] = useState("");
  const [selectedDiscovered, setSelectedDiscovered] = useState<Set<string>>(() => new Set());
  const [discoveredSnapshot, setDiscoveredSnapshot] = useState<{
    baseUrl: string;
    protocol: Provider["protocol"];
    vendor: string;
  } | null>(null);
  const [discoverAnnouncement, setDiscoverAnnouncement] = useState("");
  const discoverAbortRef = useRef<AbortController | null>(null);
  const discoverSearchInputRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { loading: boolean; ok?: boolean; latency_ms?: number; preview?: string; error?: string }>
  >({});
  const [balanceLoading, setBalanceLoading] = useState<Record<string, boolean>>({});

  function abortDiscovery() {
    if (discoverAbortRef.current) {
      discoverAbortRef.current.abort();
      discoverAbortRef.current = null;
    }
  }

  function resetDiscoveryState() {
    abortDiscovery();
    setDiscoverOpen(false);
    setDiscoverLoading(false);
    setDiscoverResult(null);
    setDiscoverError(null);
    setDiscoverSearch("");
    setSelectedDiscovered(new Set());
    setDiscoveredSnapshot(null);
    setDiscoverAnnouncement("");
  }

  useEffect(() => {
    return () => {
      abortDiscovery();
    };
  }, []);

  function handleDialogOpenChange(open: boolean) {
    if (!open) {
      abortDiscovery();
      setDiscoverLoading(false);
    }
    setDialogOpen(open);
  }

  const parsedModels = useMemo(() => parseModelList(modelsText), [modelsText]);
  const parsedModelSet = useMemo(() => new Set(parsedModels), [parsedModels]);

  const isDiscoverStale = Boolean(
    discoverResult &&
      discoveredSnapshot &&
      (discoveredSnapshot.baseUrl !== baseUrl ||
        discoveredSnapshot.protocol !== protocol ||
        discoveredSnapshot.vendor !== vendor)
  );

  const filteredDiscovered = useMemo(() => {
    if (!discoverResult) return [];
    const q = discoverSearch.trim().toLowerCase();
    if (!q) return discoverResult.models;
    return discoverResult.models.filter((m) => {
      const hay = `${m.id} ${m.display_name || ""} ${m.owned_by || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [discoverResult, discoverSearch]);

  const selectedIdsOrdered = useMemo(() => {
    if (!discoverResult) return [];
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const m of discoverResult.models) {
      if (selectedDiscovered.has(m.id) && !seen.has(m.id)) {
        seen.add(m.id);
        ordered.push(m.id);
      }
    }
    return ordered;
  }, [discoverResult, selectedDiscovered]);

  const newToMerge = useMemo(
    () => selectedIdsOrdered.filter((id) => !parsedModelSet.has(id)),
    [selectedIdsOrdered, parsedModelSet]
  );

  const removedOnReplaceCount = useMemo(
    () => parsedModels.filter((id) => !selectedDiscovered.has(id)).length,
    [parsedModels, selectedDiscovered]
  );

  function openCreate() {
    const defaultPreset = activeCatalog[0] ?? VENDOR_CATALOG[0];
    resetDiscoveryState();
    setEditingId(null);
    setVendorTab(defaultPreset.category);
    setVendor(defaultPreset.id);
    setName(zh ? defaultPreset.labelZh : defaultPreset.label);
    setSlug(defaultPreset.id);
    setProtocol(defaultPreset.protocol);
    setBaseUrl(defaultPreset.base_url);
    setModelsText(defaultPreset.models.join(", "));
    setKeyRouting("order");
    setSinkOn429(false);
    setDraftKeys([makeDraftKey(zh ? "主力 Key" : "Primary")]);
    setNewKeyConfig(emptyKeyConfig());
    setSimulateError("none");
    setFormError(null);
    setDialogOpen(true);
  }

  function openEdit(p: Provider) {
    resetDiscoveryState();
    setEditingId(p.id);
    setVendor(p.vendor || "");
    setName(p.name);
    setSlug(p.slug);
    setProtocol(p.protocol);
    setBaseUrl(p.base_url);
    setModelsText(p.models.join(", "));
    setKeyRouting(p.key_routing || "order");
    setSinkOn429(Boolean(p.sink_on_429));
    setSimulateError(p.extra_config?.simulate_error ? String(p.extra_config.simulate_error) : "none");
    setReplacingKeyId(null);
    setReplaceKeyValue("");
    setNewKeyLabel("");
    setNewKeySecret("");
    setNewKeyWeight(1);
    setNewKeyConfig(emptyKeyConfig());
    const lmap: Record<string, string> = {};
    const configMap: Record<string, KeyConfigDraft> = {};
    for (const k of p.keys || []) lmap[k.id] = k.label;
    for (const k of p.keys || []) configMap[k.id] = keyConfigFromItem(k);
    setEditingLabelMap(lmap);
    setKeyConfigs(configMap);
    setFormError(null);
    setDialogOpen(true);
  }

  function applyPreset(preset: VendorPreset) {
    setVendor(preset.id);
    setName(zh ? preset.labelZh : preset.label);
    setSlug(preset.id);
    setProtocol(preset.protocol);
    setBaseUrl(preset.base_url);
    setModelsText(preset.models.join(", "));
  }

  async function handleDiscoverModels() {
    abortDiscovery();
    const controller = new AbortController();
    discoverAbortRef.current = controller;

    setDiscoverOpen(true);
    setDiscoverLoading(true);
    setDiscoverError(null);
    setDiscoverAnnouncement("");

    const snapshot = { baseUrl, protocol, vendor };
    let pendingDraftKey = "";
    let normalizedHeaders: ProviderRequestHeader[] = [];
    let storedHeaders: ProviderRequestHeader[] = [];
    if (editing) {
      const replacingKey = replacingKeyId
        ? editing.keys.find((k) => k.id === replacingKeyId) ?? null
        : null;
      const fallbackKey =
        editing.keys.find((k) => k.enabled) ?? editing.keys[0] ?? null;
      if (newKeySecret.trim()) {
        pendingDraftKey = newKeySecret.trim();
        normalizedHeaders = normalizeProviderRequestHeaders(
          newKeyConfig.request_headers
        );
      } else if (replacingKey) {
        pendingDraftKey = replaceKeyValue.trim();
        const draft =
          keyConfigs[replacingKey.id] ?? keyConfigFromItem(replacingKey);
        normalizedHeaders = normalizeProviderRequestHeaders(draft.request_headers);
        storedHeaders = normalizeProviderRequestHeaders(
          replacingKey.request_headers || []
        );
      } else if (fallbackKey) {
        const draft = keyConfigs[fallbackKey.id] ?? keyConfigFromItem(fallbackKey);
        normalizedHeaders = normalizeProviderRequestHeaders(draft.request_headers);
        storedHeaders = normalizeProviderRequestHeaders(
          fallbackKey.request_headers || []
        );
      }
    } else {
      const chosen =
        draftKeys.find((key) => key.api_key.trim()) ?? draftKeys[0];
      pendingDraftKey = chosen?.api_key.trim() || "";
      normalizedHeaders = normalizeProviderRequestHeaders(
        chosen?.request_headers || []
      );
    }
    const headersChanged = editing
      ? JSON.stringify(normalizedHeaders) !== JSON.stringify(storedHeaders)
      : normalizedHeaders.length > 0;

    try {
      let res: DiscoverModelsResponse;
      if (
        editing &&
        baseUrl === editing.base_url &&
        protocol === editing.protocol &&
        !pendingDraftKey &&
        !headersChanged
      ) {
        res = await api.discoverProviderModels(editing.id, controller.signal);
      } else {
        res = await api.discoverModelsDraft(
          {
            protocol,
            vendor: vendor || undefined,
            base_url: baseUrl || undefined,
            api_key: pendingDraftKey || undefined,
            request_headers: normalizedHeaders,
            provider_id: editing ? editing.id : undefined,
          },
          controller.signal
        );
      }

      if (controller.signal.aborted) return;

      setDiscoverResult(res);
      setDiscoveredSnapshot(snapshot);
      const currentSet = new Set(parseModelList(modelsText));
      const prechecked = new Set<string>();
      for (const m of res.models) {
        if (currentSet.has(m.id)) {
          prechecked.add(m.id);
        }
      }
      setSelectedDiscovered(prechecked);
      setDiscoverSearch("");
    } catch (err) {
      if (controller.signal.aborted) return;
      let msg: string;
      if (err instanceof ApiError) {
        if (err.status === 403) {
          msg = t("discoverPermissionDenied");
        } else if (err.code === "INVALID_UPSTREAM_URL") {
          msg = t("invalidUpstreamUrlMsg");
        } else if (err.code === "UPSTREAM_URL_BLOCKED") {
          msg = t("upstreamUrlBlockedMsg");
        } else {
          msg = err.message;
        }
      } else if (err instanceof Error) {
        msg = err.message;
      } else {
        msg = "Failed to discover models";
      }
      setDiscoverError(msg);
    } finally {
      if (discoverAbortRef.current === controller) {
        discoverAbortRef.current = null;
        setDiscoverLoading(false);
      }
    }
  }

  function toggleDiscoveredModel(modelId: string) {
    setSelectedDiscovered((prev) => {
      const next = new Set(prev);
      if (next.has(modelId)) {
        next.delete(modelId);
      } else {
        next.add(modelId);
      }
      return next;
    });
  }

  function handleSelectVisibleDiscovered() {
    setSelectedDiscovered((prev) => {
      const next = new Set(prev);
      for (const m of filteredDiscovered) {
        next.add(m.id);
      }
      return next;
    });
  }

  function handleClearDiscoveredSelection() {
    setSelectedDiscovered(new Set());
  }

  function handleMergeSelectedModels() {
    if (newToMerge.length === 0) return;
    const merged = [...parsedModels, ...newToMerge];
    setModelsText(merged.join(", "));
    setDiscoverAnnouncement(
      t("discoverAppliedMerged", { added: newToMerge.length, total: merged.length })
    );
  }

  function handleReplaceSelectedModels() {
    if (selectedIdsOrdered.length === 0) return;
    setModelsText(selectedIdsOrdered.join(", "));
    setDiscoverAnnouncement(
      t("discoverAppliedReplaced", { total: selectedIdsOrdered.length })
    );
  }

  function warningCodeLabel(
    code: DiscoverModelsWarningCode | null | undefined,
    fallbackWarning?: string | null
  ): string {
    if (code) {
      const key = `discoverWarn_${code}` as TranslationKey;
      return t(key);
    }
    return fallbackWarning || t("discoverWarn_UPSTREAM_ERROR");
  }

  function credentialBadgeLabel(res: DiscoverModelsResponse): string {
    if (res.credential_source === "stored_key") {
      return t("discoverCredStored", { masked: res.credential_masked || "***" });
    }
    if (res.credential_source === "draft_key") {
      return t("discoverCredDraft");
    }
    return t("discoverCredNone");
  }

  async function handleSave() {
    setSaving(true);
    setFormError(null);
    try {
      const models = parseModelList(modelsText);
      const extra_config: Record<string, unknown> = editing ? { ...editing.extra_config } : {};
      if (protocol === "mock") {
        if (simulateError !== "none") {
          extra_config.simulate_error = Number(simulateError);
        } else {
          delete extra_config.simulate_error;
        }
      }
      if (editing) {
        const preparedKeyUpdates = editing.keys
          .map((key) => ({
            key,
            config: keyConfigs[key.id] ?? keyConfigFromItem(key),
          }))
          .filter(({ key, config }) => isKeyConfigDirty(key, config))
          .map(({ key, config }) => ({
            keyId: key.id,
            data: keyConfigPayload(config),
          }));
        await api.updateProvider(editing.id, {
          name,
          vendor,
          protocol,
          base_url: baseUrl,
          key_routing: keyRouting,
          sink_on_429: sinkOn429,
          models,
          extra_config,
        });
        for (const keyUpdate of preparedKeyUpdates) {
          await api.updateProviderKey(
            editing.id,
            keyUpdate.keyId,
            keyUpdate.data
          );
        }
      } else {
        const cleanKeys = draftKeys
          .filter((k) => k.api_key.trim())
          .map((k) => ({
            label: k.label.trim(),
            api_key: k.api_key.trim(),
            enabled: true,
            weight: k.weight || 1,
            ...keyConfigPayload(k, { includeEmptyToken: true }),
          }));
        await api.createProvider({
          name,
          slug: slug.toLowerCase().replace(/[^a-z0-9_-]/g, "-"),
          vendor,
          protocol,
          base_url: baseUrl,
          keys: cleanKeys,
          key_routing: keyRouting,
          sink_on_429: sinkOn429,
          models,
          enabled: true,
          extra_config,
        });
      }
      handleDialogOpenChange(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save provider");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddExistingKey() {
    if (!editing || !newKeySecret.trim()) return;
    setKeyBusy(true);
    setFormError(null);
    try {
      const configPayload = keyConfigPayload(newKeyConfig, {
        includeEmptyToken: true,
      });
      const created = await api.addProviderKey(editing.id, {
        label: newKeyLabel.trim(),
        api_key: newKeySecret.trim(),
        weight: newKeyWeight || 1,
        ...configPayload,
      });
      setEditingLabelMap((prev) => ({ ...prev, [created.id]: created.label }));
      setKeyConfigs((prev) => ({
        ...prev,
        [created.id]: keyConfigFromItem(created),
      }));
      setNewKeyLabel("");
      setNewKeySecret("");
      setNewKeyWeight(1);
      setNewKeyConfig(emptyKeyConfig());
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to add provider key");
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleSaveKeyLabel(pId: string, k: ProviderKeyItem) {
    const nextLabel = editingLabelMap[k.id] ?? k.label;
    if (nextLabel === k.label) return;
    await api.updateProviderKey(pId, k.id, { label: nextLabel });
    await onRefresh();
  }

  async function handleReplaceKeySecret(pId: string, keyId: string) {
    if (!replaceKeyValue.trim()) return;
    setKeyBusy(true);
    try {
      await api.updateProviderKey(pId, keyId, { api_key: replaceKeyValue.trim() });
      setReplacingKeyId(null);
      setReplaceKeyValue("");
      await onRefresh();
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleToggleKey(pId: string, k: ProviderKeyItem, enabled: boolean) {
    await api.updateProviderKey(pId, k.id, { enabled });
    await onRefresh();
  }

  async function handleUpdateKeyWeight(pId: string, k: ProviderKeyItem, weight: number) {
    await api.updateProviderKey(pId, k.id, { weight: Math.max(1, weight) });
    await onRefresh();
  }

  async function handleDeleteKey(pId: string, k: ProviderKeyItem) {
    if (!confirm(zh ? `确定删除密钥 ${k.label || k.api_key_masked}？` : `Delete key ${k.label || k.api_key_masked}?`))
      return;
    await api.deleteProviderKey(pId, k.id);
    await onRefresh();
  }

  async function handleCheckProviderBalance(p: Provider) {
    const tag = `p:${p.id}`;
    setBalanceLoading((prev) => ({ ...prev, [tag]: true }));
    try {
      await api.checkProviderBalance(p.id);
      await onRefresh();
    } finally {
      setBalanceLoading((prev) => ({ ...prev, [tag]: false }));
    }
  }

  async function handleCheckSingleKeyBalance(pId: string, kId: string) {
    const tag = `k:${kId}`;
    setBalanceLoading((prev) => ({ ...prev, [tag]: true }));
    try {
      await api.checkSingleKeyBalance(pId, kId);
      await onRefresh();
    } finally {
      setBalanceLoading((prev) => ({ ...prev, [tag]: false }));
    }
  }

  async function handleToggle(p: Provider, checked: boolean) {
    await api.updateProvider(p.id, { enabled: checked });
    await onRefresh();
  }

  async function handleDelete(p: Provider) {
    if (!confirm(t("deleteProviderConfirm", { name: p.name }))) return;
    await api.deleteProvider(p.id);
    await onRefresh();
  }

  function handleToggleWithConfirm(enabled: boolean, name: string, action: () => Promise<void>) {
    if (!enabled && !confirm(zh ? `确定停用“${name}”吗？` : `Disable "${name}"?`)) return;
    void action();
  }

  async function handleTest(p: Provider) {
    setTestResults((prev) => ({ ...prev, [p.id]: { loading: true } }));
    try {
      const res = await api.testProvider(p.id);
      setTestResults((prev) => ({ ...prev, [p.id]: { loading: false, ...res } }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [p.id]: { loading: false, ok: false, error: err instanceof Error ? err.message : "Test failed" },
      }));
    }
  }

  const protocolLabel = (proto: string) => {
    if (proto === "openai_compatible") return t("protocolOpenAI");
    if (proto === "anthropic") return t("protocolAnthropic");
    if (proto === "gemini") return "Gemini Native";
    if (proto === "litellm_native") return "LiteLLM Native";
    return t("protocolMock");
  };

  const keyRoutingLabel = (mode: string) => {
    const found = KEY_ROUTING_MODES.find((m) => m.id === mode);
    if (!found) return mode;
    return zh ? found.zh : found.en;
  };

  const tabVendors = activeCatalog.filter((v) => v.category === vendorTab);

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("providersTitle")}
        description={t("providersDesc")}
        actions={
          canManage ? (
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" />
              {t("addProvider")}
            </Button>
          ) : (
            <Badge variant="outline" className="text-[11px] text-muted-foreground">
              <Lock className="h-3 w-3" />
              {t("discoverReadOnlyHint")}
            </Badge>
          )
        }
      />

      <div className="space-y-2.5">
        {providers.map((p) => {
          const tr = testResults[p.id];
          const isSimulatingError = Boolean(p.extra_config?.simulate_error);
          const isCheckingAll = Boolean(balanceLoading[`p:${p.id}`]);
          return (
            <Card key={p.id} className="group/row p-4 transition-colors hover:border-border/80">
              <div className="flex flex-col gap-4">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {/* Official LobeHub Vendor Icon */}
                  <div className="h-9 w-9 rounded-lg border border-border bg-secondary/45 flex items-center justify-center shrink-0 mt-0.5">
                    <VendorIcon vendor={p.vendor} slug={p.slug} modelId={p.models[0]} size={20} />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: !p.enabled
                            ? "var(--muted-foreground)"
                            : p.in_cooldown || isSimulatingError
                            ? "var(--status-amber)"
                            : "var(--status-green)",
                        }}
                        title={p.enabled ? (p.in_cooldown ? t("inCooldown") : t("healthy")) : t("disabled")}
                      />
                      <span className="text-sm font-semibold wrap-anywhere">{p.name}</span>
                      <code className="max-w-full rounded bg-secondary px-1.5 py-0.5 font-mono text-xs wrap-anywhere text-muted-foreground">
                        {p.slug}
                      </code>
                      <Badge variant="outline" className="text-[11px]">
                        {protocolLabel(p.protocol)}
                      </Badge>
                      {p.in_cooldown && (
                        <Badge variant="warning">
                          <AlertTriangle className="h-3 w-3" /> {t("inCooldown")}
                        </Badge>
                      )}
                      {isSimulatingError && (
                        <Badge variant="warning">
                          {t("simulatingHttp", { code: String(p.extra_config.simulate_error) })}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-3 flex-wrap text-[12px] text-muted-foreground">
                      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-mono">
                        <Globe className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        <span className="wrap-anywhere">{p.base_url || t("defaultEndpoint")}</span>
                      </span>
                      {p.keys.length > 1 && (
                        <span className="inline-flex items-center gap-1 text-[11.5px]">
                          <RotateCw className="h-3 w-3 opacity-70" />
                          {keyRoutingLabel(p.key_routing)} · {p.keys.length} Keys
                          {p.sink_on_429 && p.key_routing !== "rotate" ? (zh ? " · 429沉底" : " · Sink 429") : ""}
                        </span>
                      )}
                    </div>

                    {/* Magpie-style Multi-API-Key Aligned Grid (*** masked + notes + balance pills) */}
                    {p.keys.length > 0 && (
                      <div className="@container/keys divide-y divide-border/60 rounded-lg border border-border/70 bg-secondary/25">
                        {p.keys.map((k) => {
                          const checkingK = Boolean(balanceLoading[`k:${k.id}`]);
                          return (
                            <div
                              key={k.id}
                              className={`group/row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2 text-xs @lg/keys:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto_minmax(0,1fr)_auto] ${
                                !k.enabled ? "opacity-55" : ""
                              }`}
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <KeyRound className="h-3 w-3 text-muted-foreground shrink-0" />
                                  <span className="truncate font-medium text-foreground" title={k.label}>
                                    {k.label || (zh ? "未命名 Key" : "Unnamed")}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground">
                                  {k.request_headers.length > 0 ? (
                                    <span>{zh ? `${k.request_headers.length} 个模型请求头` : `${k.request_headers.length} model header${k.request_headers.length > 1 ? "s" : ""}`}</span>
                                  ) : (
                                    <span>{zh ? "无自定义请求头" : "No custom headers"}</span>
                                  )}
                                  {(k.balance_request_headers || []).length > 0 ? (
                                    <span>{zh ? `${k.balance_request_headers.length} 个余额请求头` : `${k.balance_request_headers.length} balance header${k.balance_request_headers.length > 1 ? "s" : ""}`}</span>
                                  ) : null}
                                  {k.balance_url ? (
                                    <span>{k.balance_method} {zh ? "余额查询" : "balance"}</span>
                                  ) : null}
                                  {k.low_balance_threshold != null ? (
                                    <span>{zh ? `预警 ≤ ${k.low_balance_threshold}` : `Alert ≤ ${k.low_balance_threshold}`}</span>
                                  ) : null}
                                </div>
                              </div>

                              <code className="col-span-2 row-start-2 truncate font-mono text-xs text-muted-foreground @lg/keys:col-span-1 @lg/keys:row-auto" title={k.api_key_masked}>
                                {k.api_key_masked}
                              </code>

                              <div className="text-xs tabular-nums text-muted-foreground @lg/keys:text-end">
                                {p.key_routing === "weighted" ? `w:${k.weight}` : `${k.request_count} ${zh ? "次" : "req"}`}
                              </div>

                              <div className="flex min-w-0 items-center justify-end">
                                {k.in_cooldown ? (
                                  <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                                    {t("inCooldown")}
                                  </Badge>
                                ) : k.last_balance ? (
                                  <Badge
                                    variant={k.is_low_balance ? "warning" : "success"}
                                    className="font-mono text-[11px] tabular-nums"
                                    title={k.last_balance_detail || ""}
                                  >
                                    {k.is_low_balance && <AlertTriangle className="h-3 w-3" />}
                                    {k.last_balance}
                                  </Badge>
                                ) : k.last_balance_error ? (
                                  <span
                                    className="text-[11px] text-[var(--status-red)] truncate"
                                    title={k.last_balance_error}
                                  >
                                    {k.last_balance_error}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-muted-foreground/60">—</span>
                                )}
                              </div>

                              <div className="col-start-2 row-start-1 shrink-0 @lg/keys:col-start-auto @lg/keys:row-auto">
                                <ListRowActions>
                                  <ListIconAction
                                    label={zh ? "查询此 Key 余额" : "Query this key's balance"}
                                    disabled={checkingK}
                                    onClick={() => handleCheckSingleKeyBalance(p.id, k.id)}
                                  >
                                    <RefreshCw className={`size-4 ${checkingK ? "animate-spin" : ""}`} aria-hidden="true" />
                                  </ListIconAction>
                                  {canManage && (
                                    <ListRowActionMenu label={t("keyStatus", { name: k.label || k.api_key_masked })}>
                                      {!k.enabled && (
                                        <>
                                          <DropdownMenuItem onClick={() => handleToggleKey(p.id, k, true)}>
                                            <Power className="size-4" aria-hidden="true" />
                                            {zh ? "启用" : "Enable"}
                                          </DropdownMenuItem>
                                          <DropdownMenuSeparator />
                                        </>
                                      )}
                                      {k.enabled && (
                                        <DropdownMenuItem
                                          variant="destructive"
                                          onClick={() => handleToggleWithConfirm(false, k.label || k.api_key_masked, () => handleToggleKey(p.id, k, false))}
                                        >
                                          <PowerOff className="size-4" aria-hidden="true" />
                                          {zh ? "停用" : "Disable"}
                                        </DropdownMenuItem>
                                      )}
                                    </ListRowActionMenu>
                                  )}
                                </ListRowActions>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      {p.models.map((m) => (
                        <span
                          key={m}
                          className="max-w-full rounded-md bg-secondary/80 px-2 py-0.5 font-mono text-xs wrap-anywhere text-foreground/85"
                        >
                          {m}
                        </span>
                      ))}
                    </div>

                    {tr && !tr.loading && (
                      <div
                        className={`mt-2 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] ${
                          tr.ok
                            ? "bg-[var(--status-green-soft)] text-[var(--status-green)]"
                            : "bg-[var(--status-red-soft)] text-[var(--status-red)]"
                        }`}
                      >
                        {tr.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
                        <span className="wrap-anywhere">
                          {tr.ok
                            ? t("connectedMsg", { ms: tr.latency_ms ?? 0, preview: tr.preview || "OK" })
                            : t("failedMsg", { ms: tr.latency_ms ?? 0, error: tr.error || "" })}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
                  <ListRowActions>
                    <ListIconAction
                      label={tr?.loading ? t("testingBtn") : t("testBtn")}
                      disabled={tr?.loading}
                      onClick={() => handleTest(p)}
                    >
                      <Zap className={`size-4 ${tr?.loading ? "animate-pulse" : ""}`} aria-hidden="true" />
                    </ListIconAction>
                    <ListRowActionMenu label={t("editProvider", { name: p.name })}>
                      <DropdownMenuItem
                        disabled={isCheckingAll || p.keys.length === 0}
                        onClick={() => handleCheckProviderBalance(p)}
                      >
                        <Wallet className={`size-4 ${isCheckingAll ? "animate-pulse" : ""}`} aria-hidden="true" />
                        {zh ? "查询全部 Key 余额" : "Check all key balances"}
                      </DropdownMenuItem>
                      {canManage && (
                        <DropdownMenuItem onClick={() => openEdit(p)}>
                          <Pencil className="size-4" aria-hidden="true" />
                          {zh ? "编辑" : "Edit"}
                        </DropdownMenuItem>
                      )}
                      {canManage && !p.enabled && (
                        <DropdownMenuItem onClick={() => handleToggle(p, true)}>
                          <Power className="size-4" aria-hidden="true" />
                          {zh ? "启用" : "Enable"}
                        </DropdownMenuItem>
                      )}
                      {canManage && <DropdownMenuSeparator />}
                      {canManage && p.enabled && (
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => handleToggleWithConfirm(false, p.name, () => handleToggle(p, false))}
                        >
                          <PowerOff className="size-4" aria-hidden="true" />
                          {zh ? "停用" : "Disable"}
                        </DropdownMenuItem>
                      )}
                      {canManage && (
                        <DropdownMenuItem variant="destructive" onClick={() => handleDelete(p)}>
                          <Trash2 className="size-4" aria-hidden="true" />
                          {zh ? "删除" : "Delete"}
                        </DropdownMenuItem>
                      )}
                    </ListRowActionMenu>
                  </ListRowActions>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Add / Edit Provider Dialog: Vendor Picker + Multi-Key Manager + Balance Query Settings */}
      <Dialog open={dialogOpen} onOpenChange={handleDialogOpenChange}>
        <DialogContent
          className="w-[calc(100vw-1.5rem)] sm:max-w-2xl max-h-[90dvh] overflow-y-auto"
          onEscapeKeyDown={(event) => {
            if (
              discoverSearch.length > 0 &&
              document.activeElement === discoverSearchInputRef.current
            ) {
              event.preventDefault();
              setDiscoverSearch("");
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{editing ? t("editProvider", { name: editing.name }) : t("addProvider")}</DialogTitle>
            <DialogDescription>{t("providerDialogDesc")}</DialogDescription>
          </DialogHeader>

          {!editing && (
            <div className="space-y-2">
              {catalogFallbackActive && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-border/70 bg-secondary/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--status-amber)]" />
                  <span>{t("discoverOfflineCatalogHint")}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "international", en: "International", zh: "国际主流" },
                    { id: "china", en: "China Domestic", zh: "国内主流" },
                    { id: "cloud_local", en: "Cloud / Local", zh: "云托管 / 本地" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setVendorTab(tab.id)}
                    className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      vendorTab === tab.id
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary/70 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {zh ? tab.zh : tab.en}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-[168px] overflow-y-auto pr-1">
                {tabVendors.map((preset) => {
                  const selected = vendor === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        selected
                          ? "border-primary bg-secondary shadow-sm"
                          : "border-border bg-card hover:bg-secondary/50"
                      }`}
                    >
                      <VendorIcon vendor={preset.id} size={18} />
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium truncate">{zh ? preset.labelZh : preset.label}</div>
                        <div className="text-[10.5px] text-muted-foreground truncate">{preset.models[0]}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Basic Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("displayName")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="OpenAI Production" />
            </div>
            <div className="space-y-1.5">
              <Label>{t("slugId")}</Label>
              <Input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                disabled={Boolean(editing)}
                placeholder="openai-prod"
                className="font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("protocol")}</Label>
              <Select value={protocol} onValueChange={(v) => setProtocol(v as Provider["protocol"])}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="openai_compatible">{t("protocolOpenAI")}</SelectItem>
                  <SelectItem value="anthropic">{t("protocolAnthropicMessages")}</SelectItem>
                  <SelectItem value="gemini">Google Gemini (LiteLLM)</SelectItem>
                  <SelectItem value="litellm_native">LiteLLM Native (100+ Vendors)</SelectItem>
                  <SelectItem value="mock">{t("protocolMockDesc")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("baseUrl")}</Label>
              <Input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="font-mono"
              />
            </div>
          </div>

          {/* Models Textarea + Inline Model Discovery Panel */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Label htmlFor="provider-models-input">{t("modelsLabel")}</Label>
                <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                  {t("modelsCountBadge", { n: parsedModels.length })}
                </Badge>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-[12px]"
                onClick={() => void handleDiscoverModels()}
                disabled={discoverLoading}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${discoverLoading ? "animate-spin" : ""}`} />
                {discoverLoading ? t("fetchingModelsBtn") : t("fetchModelsBtn")}
              </Button>
            </div>

            <Textarea
              id="provider-models-input"
              rows={3}
              value={modelsText}
              onChange={(e) => setModelsText(e.target.value)}
              placeholder="gpt-6.2-sol, gpt-6-luna"
              className="font-mono text-xs"
            />

            {discoverOpen && (
              <div className="rounded-xl border border-border bg-secondary/20 p-3 space-y-2.5">
                {discoverLoading ? (
                  <div className="space-y-2" aria-busy="true">
                    <Skeleton className="h-9 w-full rounded-md" />
                    <Skeleton className="h-9 w-full rounded-md" />
                    <Skeleton className="h-9 w-full rounded-md" />
                    <Skeleton className="h-9 w-full rounded-md" />
                  </div>
                ) : discoverError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-red)]/30 bg-[var(--status-red-soft)] px-3 py-2 text-[12px] text-[var(--status-red)]"
                  >
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span className="wrap-anywhere">{discoverError}</span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-[11.5px]"
                      onClick={() => void handleDiscoverModels()}
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t("retryBtn")}
                    </Button>
                  </div>
                ) : discoverResult ? (
                  <div className="space-y-2.5">
                    {isDiscoverStale && (
                      <div
                        role="status"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-amber)]/30 bg-[var(--status-amber-soft)] px-2.5 py-1.5 text-[11.5px] text-[var(--status-amber)]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>{t("discoverStaleNotice")}</span>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => void handleDiscoverModels()}
                        >
                          <RefreshCw className="h-3 w-3" />
                          {t("fetchModelsBtn")}
                        </Button>
                      </div>
                    )}

                    {/* Result status strip */}
                    <div role="status" aria-live="polite" aria-atomic="true">
                      {discoverResult.source === "upstream" ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--status-green-soft)] px-2.5 py-1.5 text-[12px] text-[var(--status-green)]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span className="font-medium">
                              {t("discoverSourceUpstream", {
                                n: discoverResult.total,
                                ms: discoverResult.latency_ms,
                              })}
                            </span>
                          </div>
                          <Badge variant="outline" className="text-[10.5px] font-mono bg-card/80 text-foreground">
                            {credentialBadgeLabel(discoverResult)}
                          </Badge>
                        </div>
                      ) : discoverResult.source === "mock" ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/70 px-2.5 py-1.5 text-[12px] text-muted-foreground">
                          <span className="font-medium">
                            {t("discoverSourceMock", { n: discoverResult.total })}
                          </span>
                          <Badge variant="outline" className="text-[10.5px] font-mono bg-card/80 text-foreground">
                            {credentialBadgeLabel(discoverResult)}
                          </Badge>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-[var(--status-amber)]/30 bg-[var(--status-amber-soft)] px-2.5 py-2 text-[12px] text-[var(--status-amber)] space-y-1.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-start gap-1.5 min-w-0 flex-1">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-medium">
                                  {warningCodeLabel(discoverResult.warning_code, discoverResult.warning)}
                                </div>
                                <div className="text-[11px] opacity-90">
                                  {t("discoverSourceFallback", { n: discoverResult.total })}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge variant="outline" className="text-[10.5px] font-mono bg-card/80 text-foreground">
                                {credentialBadgeLabel(discoverResult)}
                              </Badge>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-6 px-2 text-[11px] bg-card/80 text-foreground"
                                onClick={() => void handleDiscoverModels()}
                              >
                                <RefreshCw className="h-3 w-3" />
                                {t("retryBtn")}
                              </Button>
                            </div>
                          </div>
                          {discoverResult.upstream_error && (
                            <p className="text-[11px] opacity-90 break-words line-clamp-3 pl-5">
                              {discoverResult.upstream_error}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {discoverResult.models.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-border bg-card/60 px-3 py-4 text-center text-[12px] text-muted-foreground">
                        {t("discoverEmptyUpstream")}
                      </div>
                    ) : (
                      <>
                        {/* Search + bulk controls */}
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <div className="relative flex-1 min-w-0">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              ref={discoverSearchInputRef}
                              value={discoverSearch}
                              onChange={(e) => setDiscoverSearch(e.target.value)}
                              placeholder={t("discoverSearchPlaceholder")}
                              className="h-8 w-full pl-8 text-xs"
                            />
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 px-2.5 text-[11.5px]"
                              onClick={handleSelectVisibleDiscovered}
                              disabled={filteredDiscovered.length === 0}
                            >
                              {t("discoverSelectVisible")}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 px-2.5 text-[11.5px]"
                              onClick={handleClearDiscoveredSelection}
                              disabled={selectedDiscovered.size === 0}
                            >
                              {t("discoverClearSelection")}
                            </Button>
                          </div>
                        </div>

                        {filteredDiscovered.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-border bg-card/60 px-3 py-4 text-center space-y-2">
                            <p className="text-[12px] text-muted-foreground">
                              {t("discoverEmptyFilter", { query: discoverSearch })}
                            </p>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-[11.5px]"
                              onClick={() => setDiscoverSearch("")}
                            >
                              {t("clearFilterBtn")}
                            </Button>
                          </div>
                        ) : (
                          <div
                            role="group"
                            aria-label={t("discoveredModelsList")}
                            className="max-h-56 sm:max-h-64 overflow-y-auto overscroll-contain rounded-lg border border-border/70 bg-card divide-y divide-border/50"
                          >
                            {filteredDiscovered.map((m, idx) => {
                              const checkboxId = `discover-model-${idx}-${m.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
                              const isChecked = selectedDiscovered.has(m.id);
                              const isAlreadyAdded = parsedModelSet.has(m.id);
                              const ctxLabel = formatContextWindow(m.context_window);
                              return (
                                <label
                                  key={`${m.id}-${idx}`}
                                  htmlFor={checkboxId}
                                  className="min-h-11 flex items-center gap-2.5 px-2.5 py-2 cursor-pointer transition-colors hover:bg-secondary/40"
                                >
                                  <Checkbox
                                    id={checkboxId}
                                    checked={isChecked}
                                    onCheckedChange={() => toggleDiscoveredModel(m.id)}
                                  />
                                  <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
                                    <span
                                      className="font-mono text-xs break-all sm:truncate text-foreground"
                                      title={m.id}
                                    >
                                      {m.id}
                                    </span>
                                    {m.recommended && (
                                      <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                        {t("discoverRecommended")}
                                      </Badge>
                                    )}
                                    {isAlreadyAdded && (
                                      <Badge variant="success" className="text-[10px] px-1.5 py-0">
                                        {t("discoverAlreadyAdded")}
                                      </Badge>
                                    )}
                                  </div>
                                  {ctxLabel && (
                                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                                      {ctxLabel}
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                          </div>
                        )}

                        {/* Merge / Replace footer */}
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-0.5">
                          <span
                            role="status"
                            aria-live="polite"
                            className="text-[11.5px] text-muted-foreground min-h-4"
                          >
                            {discoverAnnouncement}
                          </span>
                          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                            <Button
                              type="button"
                              size="sm"
                              className="h-8 text-[12px]"
                              onClick={handleMergeSelectedModels}
                              disabled={newToMerge.length === 0}
                            >
                              {t("discoverMergeBtn", { n: newToMerge.length })}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-8 text-[12px]"
                              onClick={handleReplaceSelectedModels}
                              disabled={selectedIdsOrdered.length === 0}
                            >
                              {removedOnReplaceCount > 0
                                ? t("discoverReplaceRemovesBtn", {
                                    n: selectedIdsOrdered.length,
                                    removed: removedOnReplaceCount,
                                  })
                                : t("discoverReplaceBtn", { n: selectedIdsOrdered.length })}
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {/* Magpie-style Multi-API Key Pool + Key Routing */}
          <div className="rounded-xl border border-border bg-secondary/25 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-[12.5px] font-semibold inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5" />
                {zh ? "API Key 与调度策略（每个 Key 独立配置）" : "API Keys & Key Routing (Per-Key Settings)"}
              </div>
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-0.5">
                {KEY_ROUTING_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setKeyRouting(m.id)}
                    title={zh ? m.descZh : m.descEn}
                    className={`rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                      keyRouting === m.id
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {zh ? m.zh : m.en}
                  </button>
                ))}
              </div>
            </div>

            {keyRouting !== "rotate" && (
              <label className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-[12px] cursor-pointer">
                <span className="text-muted-foreground">
                  {zh
                    ? "429 限流时沉底（发配至队尾，等其他未限流 Key 用完再试）"
                    : "Sink on 429 rate limit (demote to back of order until others are tried)"}
                </span>
                <Switch checked={sinkOn429} onCheckedChange={setSinkOn429} />
              </label>
            )}

            {editing ? (
              <div className="space-y-2">
                {editing.keys.map((k, keyIndex) => {
                  const isReplacing = replacingKeyId === k.id;
                  const config = keyConfigs[k.id] ?? keyConfigFromItem(k);
                  const labelPrefix = `Key ${keyIndex + 1}`;
                  return (
                    <div key={k.id} className="group/row rounded-lg border border-border bg-card p-2.5 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Input
                          value={editingLabelMap[k.id] ?? k.label}
                          onChange={(e) => setEditingLabelMap((prev) => ({ ...prev, [k.id]: e.target.value }))}
                          onBlur={() => handleSaveKeyLabel(editing.id, k)}
                          placeholder={zh ? "备注（如：个人主力）" : "Note (e.g. Primary)"}
                          aria-label={zh ? `${labelPrefix} 备注` : `${labelPrefix} note`}
                          className="w-[150px] h-7 text-[12px]"
                        />
                        <div className="flex items-center gap-1.5 rounded-md bg-secondary/70 px-2 py-1 font-mono text-[11.5px] text-muted-foreground flex-1 min-w-[130px]">
                          <Lock className="h-3 w-3 shrink-0" />
                          <span>{k.api_key_masked}</span>
                        </div>
                        {keyRouting === "weighted" && (
                          <Input
                            type="number"
                            min={1}
                            value={k.weight}
                            onChange={(e) => handleUpdateKeyWeight(editing.id, k, Number(e.target.value) || 1)}
                            aria-label={zh ? `${labelPrefix} 权重` : `${labelPrefix} weight`}
                            className="w-16 h-7 font-mono text-[12px]"
                            title={zh ? "权重" : "Weight"}
                          />
                        )}
                        <ListRowActions>
                          <ListRowActionMenu
                            label={zh ? `Key 操作：${k.label || labelPrefix}` : `Key actions: ${k.label || labelPrefix}`}
                          >
                            <DropdownMenuItem
                              onClick={() => {
                                setReplacingKeyId(isReplacing ? null : k.id);
                                setReplaceKeyValue("");
                              }}
                            >
                              <RotateCw className="size-4" aria-hidden="true" />
                              {isReplacing ? (zh ? "取消替换" : "Cancel replace") : (zh ? "替换" : "Replace")}
                            </DropdownMenuItem>
                            {!k.enabled && (
                              <DropdownMenuItem onClick={() => handleToggleKey(editing.id, k, true)}>
                                <Power className="size-4" aria-hidden="true" />
                                {zh ? "启用" : "Enable"}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            {k.enabled && (
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => handleToggleWithConfirm(false, k.label || labelPrefix, () => handleToggleKey(editing.id, k, false))}
                              >
                                <PowerOff className="size-4" aria-hidden="true" />
                                {zh ? "停用" : "Disable"}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem variant="destructive" onClick={() => handleDeleteKey(editing.id, k)}>
                              <Trash2 className="size-4" aria-hidden="true" />
                              {zh ? "删除" : "Delete"}
                            </DropdownMenuItem>
                          </ListRowActionMenu>
                        </ListRowActions>
                      </div>

                      {isReplacing && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <Input
                            type="password"
                            value={replaceKeyValue}
                            onChange={(e) => setReplaceKeyValue(e.target.value)}
                            placeholder={zh ? "粘贴新的完整 API Key 覆盖原密钥" : "Paste new full API key to replace"}
                            className="h-7 font-mono text-[12px]"
                          />
                          <Button
                            type="button"
                            size="sm"
                            className="h-7"
                            disabled={keyBusy || !replaceKeyValue.trim()}
                            onClick={() => handleReplaceKeySecret(editing.id, k.id)}
                          >
                            {zh ? "确认替换" : "Confirm"}
                          </Button>
                        </div>
                      )}

                      <details className="rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-2">
                        <summary className="cursor-pointer select-none text-[11.5px] font-medium text-muted-foreground">
                          {zh
                            ? `Key 级配置 · ${keyConfigSummary(config, true)}`
                            : `Key settings · ${keyConfigSummary(config, false)}`}
                        </summary>
                        <div className="pt-2.5">
                          <KeyConfigEditors
                            labelPrefix={labelPrefix}
                            zh={zh}
                            config={config}
                            hasStoredToken={k.has_balance_token}
                            tokenMasked={k.balance_token_masked}
                            onChange={(next) =>
                              setKeyConfigs((prev) => ({ ...prev, [k.id]: next }))
                            }
                          />
                        </div>
                      </details>
                    </div>
                  );
                })}

                {/* Add new key card */}
                <div className="rounded-lg border border-dashed border-border bg-card/70 p-2.5 space-y-2">
                  <div className="text-[12px] font-semibold">
                    {zh ? "添加新 Key" : "Add API key"}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      value={newKeyLabel}
                      onChange={(e) => setNewKeyLabel(e.target.value)}
                      placeholder={zh ? "新 Key 备注" : "New key note"}
                      aria-label={zh ? "新 Key 备注" : "New API key note"}
                      className="w-full sm:w-[140px] h-8 text-[12px]"
                    />
                    <Input
                      type="password"
                      value={newKeySecret}
                      onChange={(e) => setNewKeySecret(e.target.value)}
                      placeholder="sk-..."
                      aria-label={zh ? "新 Key 密钥" : "New API key secret"}
                      className="flex-1 min-w-[160px] h-8 font-mono text-[12px]"
                    />
                    {keyRouting === "weighted" && (
                      <Input
                        type="number"
                        min={1}
                        value={newKeyWeight}
                        onChange={(e) => setNewKeyWeight(Number(e.target.value) || 1)}
                        aria-label={zh ? "新 Key 权重" : "New API key weight"}
                        className="w-16 h-8 font-mono text-[12px]"
                      />
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={keyBusy || !newKeySecret.trim()}
                      onClick={handleAddExistingKey}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {zh ? "添加" : "Add"}
                    </Button>
                  </div>
                  <details className="rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-2">
                    <summary className="cursor-pointer select-none text-[11.5px] font-medium text-muted-foreground">
                      {zh
                        ? `新 Key 级配置 · ${keyConfigSummary(newKeyConfig, true)}`
                        : `New key settings · ${keyConfigSummary(newKeyConfig, false)}`}
                    </summary>
                    <div className="pt-2.5">
                      <KeyConfigEditors
                        labelPrefix="New key"
                        zh={zh}
                        config={newKeyConfig}
                        onChange={setNewKeyConfig}
                      />
                    </div>
                  </details>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {draftKeys.map((dk, idx) => {
                  const labelPrefix = `Key ${idx + 1}`;
                  return (
                    <div
                      key={idx}
                      className="group/row rounded-lg border border-border bg-card p-2.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={dk.label}
                          onChange={(e) =>
                            setDraftKeys((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, label: e.target.value } : x
                              )
                            )
                          }
                          placeholder={zh ? "备注（如：主力）" : "Note"}
                          aria-label={zh ? `${labelPrefix} 备注` : `${labelPrefix} note`}
                          className="w-full sm:w-[140px] h-8 text-[12px]"
                        />
                        <Input
                          type="password"
                          value={dk.api_key}
                          onChange={(e) =>
                            setDraftKeys((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, api_key: e.target.value } : x
                              )
                            )
                          }
                          placeholder="sk-..."
                          aria-label={zh ? `${labelPrefix} 密钥` : `${labelPrefix} API key`}
                          className="flex-1 min-w-[160px] h-8 font-mono text-[12px]"
                        />
                        {keyRouting === "weighted" && (
                          <Input
                            type="number"
                            min={1}
                            value={dk.weight}
                            onChange={(e) =>
                              setDraftKeys((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? { ...x, weight: Number(e.target.value) || 1 }
                                    : x
                                )
                              )
                            }
                            aria-label={zh ? `${labelPrefix} 权重` : `${labelPrefix} weight`}
                            className="w-16 h-8 font-mono text-[12px]"
                          />
                        )}
                        {draftKeys.length > 1 && (
                          <ListRowActions>
                            <ListRowActionMenu label={zh ? `草稿 Key 操作：${labelPrefix}` : `Draft key actions: ${labelPrefix}`}>
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => {
                                  if (!confirm(zh ? `确定删除草稿 ${labelPrefix} 吗？` : `Delete draft ${labelPrefix}?`)) return;
                                  setDraftKeys((prev) => prev.filter((_, i) => i !== idx));
                                }}
                              >
                                <Trash2 className="size-4" aria-hidden="true" />
                                {zh ? "删除" : "Delete"}
                              </DropdownMenuItem>
                            </ListRowActionMenu>
                          </ListRowActions>
                        )}
                      </div>
                      <details className="rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-2">
                        <summary className="cursor-pointer select-none text-[11.5px] font-medium text-muted-foreground">
                          {zh
                            ? `${labelPrefix} 级配置 · ${keyConfigSummary(dk, true)}`
                            : `${labelPrefix} settings · ${keyConfigSummary(dk, false)}`}
                        </summary>
                        <div className="pt-2.5">
                          <KeyConfigEditors
                            labelPrefix={labelPrefix}
                            zh={zh}
                            config={dk}
                            onChange={(next) =>
                              setDraftKeys((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, ...next } : x
                                )
                              )
                            }
                          />
                        </div>
                      </details>
                    </div>
                  );
                })}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDraftKeys((prev) => [...prev, makeDraftKey()])}
                >
                  <Plus className="h-3.5 w-3.5" />
                  {zh ? "添加另一个 API Key" : "Add another API key"}
                </Button>
              </div>
            )}
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {zh
                ? "模型请求头、余额查询请求头、余额查询方式/地址/Token 和低余额预警阈值均按每个 Key 独立保存，互不影响。"
                : "Model request headers, balance query headers, balance settings, and low-balance thresholds are stored independently per key."}
            </p>
          </div>

          {protocol === "mock" && (
            <div className="space-y-1.5">
              <Label>{t("mockSimLabel")}</Label>
              <Select value={simulateError} onValueChange={setSimulateError}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("mockHealthy")}</SelectItem>
                  <SelectItem value="429">{t("mockSim429")}</SelectItem>
                  <SelectItem value="503">{t("mockSim503")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          {formError && <p className="text-[12.5px] text-destructive">{formError}</p>}

          <DialogFooter>
            <Button variant="outline" onClick={() => handleDialogOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={handleSave} disabled={saving || !name || !slug}>
              {saving ? t("saving") : editing ? t("saveChanges") : t("addProvider")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
