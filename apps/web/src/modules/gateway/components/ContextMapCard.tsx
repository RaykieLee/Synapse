import { useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutGrid,
  Map as MapIcon,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Clock,
  GitBranch,
  Wrench,
  MessageSquare,
  Bot,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import {
  type ContextSession,
  type ContextTurnPoint,
  type PromptBreakdown,
  type PromptPart,
  type PromptPartItem,
  type PromptPartKind,
  type TurnSummary,
} from "@/modules/gateway/api/gateway";
import { useI18n } from "@/modules/gateway/lib/i18n";
import { readContextLook, saveContextLook } from "@/modules/gateway/lib/preferences";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VendorIcon } from "@/modules/gateway/components/VendorIcon";

export const PART_ORDER: PromptPartKind[] = [
  "system",
  "tools",
  "skills",
  "memory",
  "files",
  "results",
  "chat",
  "upstream",
];

export const PART_META: Record<
  PromptPartKind,
  { zh: string; en: string; descZh: string; descEn: string; color: string; softBg: string }
> = {
  system: {
    zh: "系统提示词",
    en: "System prompt",
    descZh: "系统指令与角色设定",
    descEn: "System & developer instructions",
    color: "#6366f1",
    softBg: "rgba(99, 102, 241, 0.16)",
  },
  tools: {
    zh: "工具定义",
    en: "Tools",
    descZh: "函数与工具 JSON Schema 定义",
    descEn: "Tool & function JSON schemas",
    color: "#0ea5e9",
    softBg: "rgba(14, 165, 233, 0.16)",
  },
  skills: {
    zh: "技能",
    en: "Skills",
    descZh: "已加载的 Skill 技能指令",
    descEn: "Loaded skills & instructions",
    color: "#a855f7",
    softBg: "rgba(168, 85, 247, 0.16)",
  },
  memory: {
    zh: "记忆与规则",
    en: "Memory",
    descZh: "项目规则文件、记忆与系统提醒",
    descEn: "Instruction files, memory, reminders",
    color: "#ec4899",
    softBg: "rgba(236, 72, 153, 0.16)",
  },
  files: {
    zh: "文件与图片",
    en: "Files",
    descZh: "读取的代码文件与多模态图片",
    descEn: "Read files & image attachments",
    color: "#f59e0b",
    softBg: "rgba(245, 158, 11, 0.16)",
  },
  results: {
    zh: "工具结果",
    en: "Tool results",
    descZh: "工具调用返回的结果内容",
    descEn: "Outputs returned by tool calls",
    color: "#10b981",
    softBg: "rgba(16, 185, 129, 0.16)",
  },
  chat: {
    zh: "对话历史",
    en: "Conversation",
    descZh: "用户与助手的多轮对话消息",
    descEn: "User & assistant conversation turns",
    color: "#64748b",
    softBg: "rgba(100, 116, 139, 0.18)",
  },
  upstream: {
    zh: "上游添加",
    en: "Added upstream",
    descZh: "服务商计入、但非 Agent 请求体发出的部分",
    descEn: "Counted by the vendor beyond what the agent sent",
    color: "#94a3b8",
    softBg: "rgba(148, 163, 184, 0.16)",
  },
};

export function fmtTokens(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}k`;
  return String(Math.round(n));
}

export function fmtPct(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return "0%";
  const p = ratio * 100;
  if (p < 0.1) return "<0.1%";
  if (p < 10) return `${p.toFixed(1)}%`;
  return `${Math.round(p)}%`;
}

// --- Bruls Squarified Treemap ---

interface TreemapTile {
  key: string;
  kind: PromptPartKind | "free";
  label: string;
  tokens: number;
  x: number;
  y: number;
  w: number;
  h: number;
  item?: PromptPartItem;
  items?: PromptPartItem[];
}

function squarify<T extends { tokens: number }>(
  items: T[],
  x: number,
  y: number,
  w: number,
  h: number
): Array<T & { x: number; y: number; w: number; h: number }> {
  const valid = items.filter((it) => it.tokens > 0);
  if (!valid.length || w <= 0 || h <= 0) return [];
  const total = valid.reduce((s, it) => s + it.tokens, 0);
  if (total <= 0) return [];

  const area = w * h;
  const scaled = valid.map((it) => ({ ...it, _a: (it.tokens / total) * area }));
  const out: Array<T & { x: number; y: number; w: number; h: number }> = [];

  let rx = x;
  let ry = y;
  let rw = w;
  let rh = h;
  let i = 0;

  const worst = (row: typeof scaled, side: number) => {
    const sum = row.reduce((s, r) => s + r._a, 0);
    if (sum <= 0 || side <= 0) return Infinity;
    let mn = Infinity;
    let mx = 0;
    for (const r of row) {
      if (r._a < mn) mn = r._a;
      if (r._a > mx) mx = r._a;
    }
    const s2 = side * side;
    const sum2 = sum * sum;
    return Math.max((s2 * mx) / sum2, sum2 / (s2 * Math.max(mn, 1e-9)));
  };

  while (i < scaled.length) {
    const side = Math.min(rw, rh);
    const row = [scaled[i]];
    let curWorst = worst(row, side);
    i++;
    while (i < scaled.length) {
      const next = [...row, scaled[i]];
      const nw = worst(next, side);
      if (nw <= curWorst) {
        row.push(scaled[i]);
        curWorst = nw;
        i++;
      } else {
        break;
      }
    }
    const rowSum = row.reduce((s, r) => s + r._a, 0);
    const horizontal = rw >= rh;
    if (horizontal) {
      const colW = rh > 0 ? rowSum / rh : 0;
      let cy = ry;
      for (const r of row) {
        const ch = colW > 0 ? r._a / colW : 0;
        const { _a: _, ...rest } = r;
        out.push({ ...(rest as unknown as T), x: rx, y: cy, w: colW, h: ch });
        cy += ch;
      }
      rx += colW;
      rw = Math.max(0, rw - colW);
    } else {
      const rowH = rw > 0 ? rowSum / rw : 0;
      let cx = rx;
      for (const r of row) {
        const cw = rowH > 0 ? r._a / rowH : 0;
        const { _a: _, ...rest } = r;
        out.push({ ...(rest as unknown as T), x: cx, y: ry, w: cw, h: rowH });
        cx += cw;
      }
      ry += rowH;
      rh = Math.max(0, rh - rowH);
    }
  }
  return out;
}

function buildTiles(
  breakdown: PromptBreakdown | null,
  usedTokens: number,
  windowSize: number,
  width: number,
  height: number,
  locale: "zh" | "en"
): TreemapTile[] {
  const denom = Math.max(windowSize || usedTokens, usedTokens, 1);
  const rawParts: Array<{ key: string; kind: PromptPartKind | "free"; label: string; tokens: number; part?: PromptPart }> = [];

  if (breakdown && breakdown.parts.length > 0) {
    for (const kind of PART_ORDER) {
      const p = breakdown.parts.find((x) => x.kind === kind);
      if (p && p.tokens > 0) {
        rawParts.push({
          key: kind,
          kind,
          label: locale === "zh" ? PART_META[kind].zh : PART_META[kind].en,
          tokens: p.tokens,
          part: p,
        });
      }
    }
  } else if (usedTokens > 0) {
    rawParts.push({
      key: "chat",
      kind: "chat",
      label: locale === "zh" ? PART_META.chat.zh : PART_META.chat.en,
      tokens: usedTokens,
    });
  }

  const freeTokens = Math.max(0, denom - usedTokens);
  if (freeTokens > 0) {
    rawParts.push({
      key: "free",
      kind: "free",
      label: locale === "zh" ? "剩余空间" : "Free space",
      tokens: freeTokens,
    });
  }

  const topRects = squarify(rawParts, 0, 0, width, height);
  const result: TreemapTile[] = [];

  for (const r of topRects) {
    if (r.kind === "free" || !r.part || r.part.items.length <= 1 || r.w < 96 || r.h < 52) {
      result.push({
        key: r.key,
        kind: r.kind,
        label: r.label,
        tokens: r.tokens,
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        items: r.part?.items,
      });
      continue;
    }

    // Sub-layout top items inside large part rectangles
    const sorted = [...r.part.items].sort((a, b) => b.tokens - a.tokens);
    const big = sorted.slice(0, 6);
    const rest = sorted.slice(6);
    const subInput: Array<{
      key: string;
      kind: PromptPartKind;
      label: string;
      tokens: number;
      item?: PromptPartItem;
      items?: PromptPartItem[];
    }> = big.map((it, idx) => ({
      key: `${r.kind}:${idx}:${it.name}`,
      kind: r.kind as PromptPartKind,
      label: it.n && it.n > 1 ? `${it.name} ×${it.n}` : it.name,
      tokens: it.tokens,
      item: it,
    }));
    if (rest.length > 0) {
      subInput.push({
        key: `${r.kind}:more`,
        kind: r.kind as PromptPartKind,
        label: locale === "zh" ? `其余 ${rest.length} 项` : `${rest.length} more`,
        tokens: rest.reduce((s, it) => s + it.tokens, 0),
        items: rest,
      });
    }
    const subRects = squarify(subInput, r.x, r.y, r.w, r.h);
    for (const sr of subRects) {
      result.push(sr);
    }
  }
  return result;
}

// --- 400-Cell Grid (largest-remainder allocation) ---

const TOTAL_CELLS = 400;

function buildCells(breakdown: PromptBreakdown | null, usedTokens: number, windowSize: number): Array<PromptPartKind | "free"> {
  const denom = Math.max(windowSize || usedTokens, usedTokens, 1);
  const buckets: Array<{ kind: PromptPartKind | "free"; tokens: number }> = [];

  if (breakdown && breakdown.parts.length > 0) {
    for (const kind of PART_ORDER) {
      const p = breakdown.parts.find((x) => x.kind === kind);
      if (p && p.tokens > 0) buckets.push({ kind, tokens: p.tokens });
    }
  } else if (usedTokens > 0) {
    buckets.push({ kind: "chat", tokens: usedTokens });
  }
  const freeTokens = Math.max(0, denom - usedTokens);
  if (freeTokens > 0) buckets.push({ kind: "free", tokens: freeTokens });

  const exact = buckets.map((b) => ({
    kind: b.kind,
    raw: (b.tokens / denom) * TOTAL_CELLS,
    floor: Math.floor((b.tokens / denom) * TOTAL_CELLS),
  }));
  // Ensure any non-empty prompt part gets at least 1 visible cell
  for (const e of exact) {
    if (e.kind !== "free" && e.raw > 0 && e.floor === 0) {
      e.floor = 1;
    }
  }
  let assigned = exact.reduce((s, e) => s + e.floor, 0);
  if (assigned > TOTAL_CELLS) {
    // Trim from free first, then largest
    const freeEntry = exact.find((e) => e.kind === "free");
    if (freeEntry && freeEntry.floor > 0) {
      const cut = Math.min(freeEntry.floor, assigned - TOTAL_CELLS);
      freeEntry.floor -= cut;
      assigned -= cut;
    }
  }
  const remainders = [...exact].sort((a, b) => (b.raw - b.floor) - (a.raw - a.floor));
  let ri = 0;
  while (assigned < TOTAL_CELLS && remainders.length > 0) {
    remainders[ri % remainders.length].floor += 1;
    assigned += 1;
    ri += 1;
  }

  const cells: Array<PromptPartKind | "free"> = [];
  for (const e of exact) {
    for (let i = 0; i < e.floor && cells.length < TOTAL_CELLS; i++) {
      cells.push(e.kind);
    }
  }
  while (cells.length < TOTAL_CELLS) cells.push("free");
  return cells;
}

// --- Component ---

interface ContextMapCardProps {
  session: ContextSession;
  selectedRequestId?: string | null;
  onSelectRequest?: (requestId: string) => void;
  onInspectTrace?: (traceId: string) => void;
  vendorLookup?: (providerSlug: string | null) => string;
}

const DEFAULT_VISIBLE_ITEMS = 15;

function formatJsonPreview(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function fmtSignedTokens(delta: number): string {
  if (delta === 0) return "±0";
  return `${delta > 0 ? "+" : "-"}${fmtTokens(Math.abs(delta))}`;
}

export function ContextMapCard({
  session,
  selectedRequestId,
  onSelectRequest,
  onInspectTrace,
  vendorLookup,
}: ContextMapCardProps) {
  const { locale, formatRelativeTime } = useI18n();
  const [look, setLook] = useState(readContextLook);
  useEffect(() => {
    saveContextLook(look);
  }, [look]);
  const [hoverKind, setHoverKind] = useState<PromptPartKind | "free" | null>(null);
  const [hoverTile, setHoverTile] = useState<TreemapTile | null>(null);
  const [activeTab, setActiveTab] = useState<"all" | PromptPartKind>("all");
  const [expandedItemKey, setExpandedItemKey] = useState<string | null>(null);
  const [toolsGroupExpanded, setToolsGroupExpanded] = useState(false);
  const [showAllItems, setShowAllItems] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const [mapSize, setMapSize] = useState({ w: 680, h: 210 });

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        if (w > 0 && h > 0) setMapSize({ w, h });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [look]);

  function handleSetLook(next: "map" | "grid") {
    setLook(next);
  }

  function handleSetActiveTab(next: "all" | PromptPartKind) {
    setActiveTab(next);
    setShowAllItems(false);
  }

  // Pick the active turn point (defaults to latest turn in session)
  const activeIndex = useMemo(() => {
    if (selectedRequestId) {
      const idx = session.series.findIndex((p) => p.request_id === selectedRequestId);
      if (idx >= 0) return idx;
    }
    return Math.max(0, session.series.length - 1);
  }, [session, selectedRequestId]);

  const activePoint: ContextTurnPoint | undefined = session.series[activeIndex];
  const prevPoint: ContextTurnPoint | undefined = activeIndex > 0 ? session.series[activeIndex - 1] : undefined;

  const breakdown = activePoint?.prompt_breakdown || session.latest_breakdown;
  const usedTokens = activePoint?.prompt_tokens || breakdown?.tokens || 0;
  const windowSize = activePoint?.context_window || breakdown?.window || session.context_window || 128_000;
  const fillRatio = activePoint ? activePoint.fill_ratio : session.fill_ratio;
  const health = activePoint ? activePoint.health : session.health;
  const freeTokens = Math.max(0, windowSize - usedTokens);

  const cacheRead = activePoint?.cache_read_tokens || 0;
  const cacheWrite = activePoint?.cache_write_tokens || 0;
  const hasTurnCache = cacheRead > 0 || cacheWrite > 0;
  const cacheDenom = Math.max(usedTokens, cacheRead + cacheWrite);
  const turnCacheRate =
    hasTurnCache && cacheDenom > 0 ? Math.min(cacheRead, cacheDenom) / cacheDenom : null;

  const tiles = useMemo(
    () => buildTiles(breakdown, usedTokens, windowSize, mapSize.w, mapSize.h, locale),
    [breakdown, usedTokens, windowSize, mapSize.w, mapSize.h, locale]
  );

  const cells = useMemo(
    () => buildCells(breakdown, usedTokens, windowSize),
    [breakdown, usedTokens, windowSize]
  );

  const activeParts = useMemo(() => {
    if (!breakdown) return [];
    return PART_ORDER.map((k) => breakdown.parts.find((p) => p.kind === k)).filter(
      (p): p is PromptPart => Boolean(p && p.tokens > 0)
    );
  }, [breakdown]);

  const { dynamicItems, toolItems, toolsPartTokens } = useMemo(() => {
    const dyn: Array<{ key: string; kind: PromptPartKind; item: PromptPartItem }> = [];
    const tools: Array<{ key: string; kind: PromptPartKind; item: PromptPartItem }> = [];
    let toolToks = 0;

    for (const part of activeParts) {
      if (part.kind === "tools") {
        toolToks = part.tokens;
        part.items.forEach((it, idx) => {
          tools.push({ key: `${part.kind}:${idx}:${it.name}`, kind: part.kind, item: it });
        });
        continue;
      }
      if (activeTab !== "all" && part.kind !== activeTab) continue;
      part.items.forEach((it, idx) => {
        dyn.push({ key: `${part.kind}:${idx}:${it.name}`, kind: part.kind, item: it });
      });
    }

    dyn.sort((a, b) => b.item.tokens - a.item.tokens);
    tools.sort((a, b) => b.item.tokens - a.item.tokens);

    return { dynamicItems: dyn, toolItems: tools, toolsPartTokens: toolToks };
  }, [activeParts, activeTab]);

  const showGroupedTools = activeTab === "all" && toolItems.length > 0;
  const listItems = activeTab === "tools" ? toolItems : dynamicItems;
  const displayedItems =
    activeTab === "tools" || showAllItems
      ? listItems
      : listItems.slice(0, DEFAULT_VISIBLE_ITEMS);
  const hasMoreItems = activeTab !== "tools" && listItems.length > DEFAULT_VISIBLE_ITEMS;

  const healthBadge =
    health === "near_full"
      ? { variant: "danger" as const, label: locale === "zh" ? "接近上限" : "Near full" }
      : health === "filling"
      ? { variant: "warning" as const, label: locale === "zh" ? "逐步填满" : "Filling up" }
      : { variant: "success" as const, label: locale === "zh" ? "健康" : "Healthy" };

  const vendorId = vendorLookup ? vendorLookup(activePoint?.provider_slug || session.latest_provider_slug) : "";
  const inspectTraceId = activePoint?.trace_id || activePoint?.request_id || null;
  const turnSummary: TurnSummary | null = activePoint?.turn_summary ?? null;
  const promptDelta = prevPoint ? activePoint!.prompt_tokens - prevPoint.prompt_tokens : null;

  return (
    <Card className="p-4 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div className="flex items-center gap-2.5 min-w-0">
          <VendorIcon vendor={vendorId || activePoint?.provider_slug || "openai"} size={22} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[14px] font-semibold tracking-tight truncate">
                {session.agent_name}
              </span>
              <code className="text-[11.5px] font-mono text-muted-foreground bg-secondary px-1.5 py-0.5 rounded truncate max-w-[200px]">
                {session.session_id}
              </code>
              <Badge variant={healthBadge.variant}>{healthBadge.label}</Badge>
            </div>
            <div className="text-[11.5px] text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
              <span className="font-mono">
                {activePoint?.provider_slug ? `${activePoint.provider_slug}/` : ""}
                {activePoint?.model || session.latest_model}
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {formatRelativeTime(activePoint?.created_at || session.last_active_at)}
              </span>
              {breakdown?.turns ? (
                <>
                  <span>·</span>
                  <span>
                    {locale === "zh" ? `${breakdown.turns} 轮对话` : `${breakdown.turns} turns`}
                  </span>
                </>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onInspectTrace && inspectTraceId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-[12px]"
              onClick={() => onInspectTrace(inspectTraceId)}
            >
              <GitBranch className="h-3.5 w-3.5" />
              {locale === "zh" ? "查看调用链路" : "View Trace"}
            </Button>
          )}

          {/* Look switcher: Map vs 400-cell Grid */}
          <div className="inline-flex items-center rounded-lg border border-border bg-secondary/40 p-0.5">
            <button
              type="button"
              onClick={() => handleSetLook("map")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                look === "map"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title={locale === "zh" ? "色块图（Treemap）" : "Context map (Treemap)"}
            >
              <MapIcon className="h-3.5 w-3.5" />
              {locale === "zh" ? "色块图" : "Map"}
            </button>
            <button
              type="button"
              onClick={() => handleSetLook("grid")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                look === "grid"
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title={locale === "zh" ? "400 格视图" : "400-cell block grid"}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {locale === "zh" ? "400 格" : "Grid"}
            </button>
          </div>
        </div>
      </div>

      {/* Top Metrics: Context Used & Prompt Cache */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1">
          <div className="text-[11.5px] font-medium text-muted-foreground">
            {locale === "zh" ? "上下文已用" : "Context used"}
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[22px] font-semibold tracking-tight tabular-nums">
              {fmtTokens(usedTokens)}
            </span>
            <span className="text-[12.5px] text-muted-foreground tabular-nums">
              / {fmtTokens(windowSize)} tokens
            </span>
          </div>
          <div className="text-[12px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
            <span className="font-medium text-foreground">{fmtPct(fillRatio)}</span>
            <span>·</span>
            {session.headroom_turns !== null && session.headroom_turns !== undefined ? (
              <span>
                {session.headroom_turns >= 999
                  ? locale === "zh"
                    ? "余量充足"
                    : "plenty of headroom"
                  : locale === "zh"
                  ? `预计还可对话 ~${session.headroom_turns} 轮`
                  : `~${session.headroom_turns} requests of headroom`}
              </span>
            ) : (
              <span>
                {locale === "zh"
                  ? `剩余 ${fmtTokens(freeTokens)} tokens`
                  : `${fmtTokens(freeTokens)} free`}
              </span>
            )}
          </div>
        </div>

        <div className="space-y-1" data-testid="prompt-cache-card">
          <div className="text-[11.5px] font-medium text-muted-foreground flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              {locale === "zh" ? "提示词缓存（Prompt Cache）" : "Prompt cache"}
            </span>
            {session.cache_hit_rate != null && (
              <Badge variant="secondary" className="text-[10.5px] font-normal tabular-nums">
                {locale === "zh"
                  ? `会话累计命中率 ${fmtPct(session.cache_hit_rate)}`
                  : `Session avg: ${fmtPct(session.cache_hit_rate)}`}
              </Badge>
            )}
          </div>
          <div className="flex items-baseline gap-1.5">
            <span
              className="text-[22px] font-semibold tracking-tight tabular-nums"
              data-testid="turn-cache-rate"
            >
              {turnCacheRate !== null ? fmtPct(turnCacheRate) : "—"}
            </span>
            <span className="text-[12.5px] text-muted-foreground">
              {locale === "zh" ? "本轮命中率" : "turn hit"}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{
                width: `${turnCacheRate !== null ? Math.min(100, Math.round(turnCacheRate * 100)) : 0}%`,
              }}
            />
          </div>
          <div className="text-[11.5px] text-muted-foreground">
            {hasTurnCache
              ? locale === "zh"
                ? `${fmtTokens(cacheRead)} 命中缓存 · ${fmtTokens(Math.max(0, usedTokens - cacheRead))} 新增`
                : `${fmtTokens(cacheRead)} cached · ${fmtTokens(Math.max(0, usedTokens - cacheRead))} fresh`
              : locale === "zh"
              ? "本轮请求未返回缓存明细"
              : "No cache details returned for this request"}
          </div>
        </div>
      </div>

      {/* Main Visualization: Squarified Treemap OR 400-Cell Block Grid */}
      <div className="relative">
        {look === "map" ? (
          <div
            ref={mapContainerRef}
            className="relative w-full h-[216px] rounded-xl border border-border bg-secondary/20 overflow-hidden select-none"
            onMouseLeave={() => {
              setHoverKind(null);
              setHoverTile(null);
            }}
          >
            {tiles.map((tl) => {
              const isFree = tl.kind === "free";
              const isDimmed = hoverKind !== null && hoverKind !== tl.kind;
              const isHovered = hoverTile?.key === tl.key;
              const color = tl.kind === "free" ? undefined : PART_META[tl.kind].color;
              const showLabel = tl.w >= 58 && tl.h >= 28;
              const showSub = tl.w >= 72 && tl.h >= 46;

              return (
                <div
                  key={tl.key}
                  onMouseEnter={() => {
                    setHoverKind(tl.kind);
                    setHoverTile(tl);
                  }}
                  onClick={() => {
                    if (!isFree) setActiveTab(tl.kind as PromptPartKind);
                  }}
                  style={{
                    left: `${(tl.x / Math.max(1, mapSize.w)) * 100}%`,
                    top: `${(tl.y / Math.max(1, mapSize.h)) * 100}%`,
                    width: `${(tl.w / Math.max(1, mapSize.w)) * 100}%`,
                    height: `${(tl.h / Math.max(1, mapSize.h)) * 100}%`,
                    padding: "2px",
                  }}
                  className="absolute transition-all duration-200"
                >
                  <div
                    style={
                      isFree
                        ? {
                            backgroundImage:
                              "repeating-linear-gradient(-45deg, transparent, transparent 5px, rgba(148,163,184,0.16) 5px, rgba(148,163,184,0.16) 7px)",
                          }
                        : {
                            backgroundColor: color,
                            opacity: isDimmed ? 0.28 : isHovered ? 1 : 0.88,
                          }
                    }
                    className={`w-full h-full rounded-[6px] px-2 py-1.5 flex flex-col justify-between overflow-hidden transition-opacity ${
                      isFree
                        ? "border border-dashed border-border/80 text-muted-foreground"
                        : "text-white cursor-pointer"
                    } ${isHovered ? "ring-2 ring-foreground/40" : ""}`}
                  >
                    {showLabel && (
                      <div className="text-[11.5px] font-medium leading-tight truncate">
                        {tl.label}
                      </div>
                    )}
                    {showSub && (
                      <div className="text-[10.5px] opacity-85 tabular-nums truncate">
                        {fmtTokens(tl.tokens)} · {fmtPct(tl.tokens / Math.max(windowSize, usedTokens, 1))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            className="grid gap-[2.5px] p-2.5 rounded-xl border border-border bg-secondary/20 select-none"
            style={{ gridTemplateColumns: "repeat(40, minmax(0, 1fr))" }}
            onMouseLeave={() => setHoverKind(null)}
          >
            {cells.map((kind, idx) => {
              const isFree = kind === "free";
              const isDimmed = hoverKind !== null && hoverKind !== kind;
              return (
                <div
                  key={idx}
                  onMouseEnter={() => setHoverKind(kind)}
                  onClick={() => {
                    if (!isFree) setActiveTab(kind);
                  }}
                  title={
                    isFree
                      ? `${locale === "zh" ? "剩余空间" : "Free space"} (${fmtTokens(freeTokens)})`
                      : `${locale === "zh" ? PART_META[kind].zh : PART_META[kind].en}`
                  }
                  style={{
                    backgroundColor: kind === "free" ? "var(--secondary)" : PART_META[kind].color,
                    opacity: isDimmed ? 0.2 : kind === "free" ? 0.55 : 0.9,
                  }}
                  className={`aspect-square rounded-[2px] transition-opacity ${isFree ? "" : "cursor-pointer"}`}
                />
              );
            })}
          </div>
        )}

        {/* Floating Hover Inspector Bar */}
        {hoverTile && (
          <div className="mt-2 flex items-center justify-between rounded-lg border border-border bg-secondary/40 px-3 py-1.5 text-[12px]">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-2.5 w-2.5 rounded-full shrink-0"
                style={{
                  backgroundColor:
                    hoverTile.kind === "free" ? "var(--muted-foreground)" : PART_META[hoverTile.kind].color,
                }}
              />
              <span className="font-medium truncate">{hoverTile.label}</span>
              {hoverTile.kind !== "free" && (
                <span className="text-muted-foreground text-[11.5px]">
                  ({locale === "zh" ? PART_META[hoverTile.kind].zh : PART_META[hoverTile.kind].en})
                </span>
              )}
            </div>
            <div className="tabular-nums text-muted-foreground shrink-0 ml-2">
              <strong className="text-foreground">{fmtTokens(hoverTile.tokens)}</strong> tokens ·{" "}
              {fmtPct(hoverTile.tokens / Math.max(windowSize, usedTokens, 1))}
            </div>
          </div>
        )}
      </div>

      {/* 7-Part Legend */}
      <div className="flex flex-wrap items-center gap-2">
        {activeParts.map((part) => {
          const meta = PART_META[part.kind];
          const isSelected = activeTab === part.kind;
          return (
            <button
              key={part.kind}
              type="button"
              onMouseEnter={() => setHoverKind(part.kind)}
              onMouseLeave={() => setHoverKind(null)}
              onClick={() => handleSetActiveTab(isSelected ? "all" : part.kind)}
              title={locale === "zh" ? meta.descZh : meta.descEn}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11.5px] transition-colors ${
                isSelected
                  ? "border-foreground/40 bg-secondary text-foreground font-medium"
                  : "border-border bg-card hover:bg-secondary/50 text-muted-foreground"
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />
              <span>{locale === "zh" ? meta.zh : meta.en}</span>
              <span className="font-mono text-[11px] tabular-nums text-foreground">
                {fmtTokens(part.tokens)}
              </span>
            </button>
          );
        })}
        {freeTokens > 0 && (
          <div
            onMouseEnter={() => setHoverKind("free")}
            onMouseLeave={() => setHoverKind(null)}
            className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-2 py-1 text-[11.5px] text-muted-foreground"
          >
            <span className="h-2 w-2 rounded-full bg-muted-foreground/40" />
            <span>{locale === "zh" ? "剩余空间" : "Free space"}</span>
            <span className="font-mono text-[11px] tabular-nums">{fmtTokens(freeTokens)}</span>
          </div>
        )}
      </div>

      {/* Interactive Session Context Sparkline */}
      {session.series.length > 1 && (
        <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
            <span className="font-medium text-foreground">
              {locale === "zh" ? "本会话上下文增长曲线（点击节点回溯任意轮次）" : "Session context progression (click any turn to inspect)"}
            </span>
            <span className="tabular-nums">
              {locale === "zh" ? `共 ${session.series.length} 次请求` : `${session.series.length} requests`}
            </span>
          </div>
          <SessionSparkline
            series={session.series}
            activeRequestId={activePoint?.request_id}
            windowSize={windowSize}
            onSelect={(rid) => onSelectRequest?.(rid)}
          />
        </div>
      )}

      {/* Active Turn Execution Bar */}
      {activePoint && (
        <div
          className="rounded-lg border border-border bg-secondary/15 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
          data-testid="active-turn-bar"
        >
          <div className="flex items-center gap-2 flex-wrap tabular-nums">
            <span className="font-mono font-semibold text-foreground">
              #{activeIndex + 1} / {session.series.length}
            </span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatRelativeTime(activePoint.created_at)}
            </span>
            <span className="text-muted-foreground">·</span>
            <span className="font-mono">
              {locale === "zh" ? "输入" : "In"}{" "}
              <strong className="text-foreground">{fmtTokens(activePoint.prompt_tokens)}</strong>
              {promptDelta !== null && (
                <span
                  className={`ml-1 text-[10.5px] ${
                    promptDelta > 0
                      ? "text-amber-600 dark:text-amber-400"
                      : promptDelta < 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-muted-foreground"
                  }`}
                >
                  ({fmtSignedTokens(promptDelta)})
                </span>
              )}
            </span>
            <span className="text-muted-foreground">·</span>
            <span className="font-mono">
              {locale === "zh" ? "输出" : "Out"}{" "}
              <strong className="text-foreground">{fmtTokens(activePoint.completion_tokens)}</strong>
            </span>
            <span className="text-muted-foreground">·</span>
            <span className="font-mono text-muted-foreground">{activePoint.latency_ms}ms</span>
            {activePoint.ttft_ms != null && (
              <>
                <span className="text-muted-foreground">·</span>
                <span className="font-mono text-muted-foreground">TTFT {activePoint.ttft_ms}ms</span>
              </>
            )}
            {activePoint.tps != null && (
              <>
                <span className="text-muted-foreground">·</span>
                <span className="font-mono text-muted-foreground">{activePoint.tps} tok/s</span>
              </>
            )}
            <Badge
              variant={
                activePoint.status === "succeeded" || activePoint.status === "ok"
                  ? "success"
                  : activePoint.status === "blocked"
                  ? "warning"
                  : "danger"
              }
              className="text-[10.5px]"
            >
              {activePoint.status}
            </Badge>
            {activePoint.redaction_count != null && activePoint.redaction_count > 0 && (
              <Badge variant="outline" className="text-[10.5px] text-[var(--status-green)]">
                <ShieldCheck className="h-3 w-3" />
                {activePoint.redaction_count}
              </Badge>
            )}
            {activePoint.attempt_count != null && activePoint.attempt_count > 1 && (
              <Badge variant="warning" className="text-[10.5px]">
                {locale === "zh" ? `${activePoint.attempt_count} 次尝试` : `${activePoint.attempt_count} tries`}
              </Badge>
            )}
          </div>

          {turnSummary && turnSummary.tool_calls.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap">
              {turnSummary.tool_calls.slice(0, 5).map((tc, idx) => (
                <Badge
                  key={`${tc.id || tc.name}-${idx}`}
                  variant="outline"
                  className="text-[10.5px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                >
                  <Wrench className="h-2.5 w-2.5" />
                  {tc.name}
                </Badge>
              ))}
              {turnSummary.tool_calls.length > 5 && (
                <Badge variant="secondary" className="text-[10.5px]">
                  +{turnSummary.tool_calls.length - 5}
                </Badge>
              )}
            </div>
          )}

          {activePoint.error_message && (
            <div className="w-full flex items-start gap-1.5 text-[11.5px] text-[var(--status-red)] bg-[var(--status-red-soft)] rounded px-2 py-1">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span className="break-words">{activePoint.error_message}</span>
            </div>
          )}
        </div>
      )}

      {/* Turn Summary: Input Delta & Model Output */}
      {turnSummary && (
        <div
          className="space-y-2.5 pt-2 border-t border-border"
          data-testid="turn-summary-section"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[12px] font-medium text-foreground">
              {locale === "zh"
                ? "本轮执行摘要（输入增量 & 模型输出）"
                : "Turn summary (input delta & model output)"}
            </span>
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
              <span>
                {locale === "zh"
                  ? `消息 ${turnSummary.message_count} 条`
                  : `${turnSummary.message_count} msgs`}
              </span>
              {turnSummary.tool_definition_count > 0 && (
                <span>
                  {locale === "zh"
                    ? `工具定义 ${turnSummary.tool_definition_count} 项`
                    : `${turnSummary.tool_definition_count} tools`}
                </span>
              )}
              {turnSummary.finish_reason && (
                <Badge variant="outline" className="text-[10px] font-mono">
                  {turnSummary.finish_reason}
                </Badge>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Input delta */}
            <div className="rounded-lg border border-border bg-secondary/15 p-2.5 space-y-2">
              <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                <MessageSquare className="h-3 w-3" />
                {locale === "zh" ? "输入增量" : "Input delta"}
              </div>
              {turnSummary.input_delta.length === 0 ? (
                <div className="text-[11.5px] text-muted-foreground">
                  {locale === "zh" ? "无新增输入消息" : "No new input messages"}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {turnSummary.input_delta.map((item, idx) => (
                    <div
                      key={`${item.role}-${item.tool_call_id || idx}`}
                      className="rounded-md border border-border bg-card p-2 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <Badge
                            variant={item.role === "tool" ? "success" : "secondary"}
                            className="text-[10px] font-mono uppercase"
                          >
                            {item.role}
                          </Badge>
                          {item.name && (
                            <span className="font-mono text-foreground truncate">{item.name}</span>
                          )}
                          {item.tool_call_id && (
                            <span className="font-mono text-muted-foreground truncate max-w-[140px]">
                              {item.tool_call_id}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-muted-foreground tabular-nums shrink-0">
                          {fmtTokens(item.tokens)} tok
                        </span>
                      </div>
                      <p className="text-[11.5px] text-foreground/90 whitespace-pre-wrap break-words leading-relaxed">
                        {item.preview || "—"}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Output, Reasoning & Emitted Tool Calls */}
            <div className="rounded-lg border border-border bg-secondary/15 p-2.5 space-y-2">
              <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                <Bot className="h-3 w-3" />
                {locale === "zh" ? "模型输出与工具调用" : "Model output & tool calls"}
              </div>
              {turnSummary.output_preview ? (
                <div className="rounded-md border border-border bg-card p-2 text-[11.5px] whitespace-pre-wrap break-words leading-relaxed">
                  {turnSummary.output_preview}
                </div>
              ) : (
                <div className="text-[11.5px] text-muted-foreground">
                  {turnSummary.tool_calls.length > 0
                    ? locale === "zh"
                      ? "本轮仅发出工具调用，无文本输出。"
                      : "Tool calls only, no text output."
                    : locale === "zh"
                    ? "无模型文本输出"
                    : "No text output"}
                </div>
              )}

              {turnSummary.reasoning_preview && (
                <details className="rounded-md border border-border bg-card px-2 py-1.5 text-[11.5px]">
                  <summary className="cursor-pointer font-medium text-muted-foreground select-none">
                    {locale === "zh" ? "思考过程（Reasoning）" : "Reasoning"}
                  </summary>
                  <pre className="mt-1.5 whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground">
                    {turnSummary.reasoning_preview}
                  </pre>
                </details>
              )}

              {turnSummary.tool_calls.length > 0 && (
                <div className="space-y-1.5">
                  {turnSummary.tool_calls.map((tc, idx) => (
                    <details
                      key={`${tc.id || tc.name}-${idx}`}
                      className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5 text-[11.5px]"
                    >
                      <summary className="cursor-pointer flex items-center justify-between gap-2 select-none">
                        <span className="inline-flex items-center gap-1.5 font-mono font-medium text-emerald-700 dark:text-emerald-300">
                          <Wrench className="h-3 w-3" />
                          {tc.name}
                        </span>
                        {tc.id && (
                          <span className="font-mono text-[10.5px] text-muted-foreground truncate max-w-[160px]">
                            {tc.id}
                          </span>
                        )}
                      </summary>
                      <pre className="mt-1.5 rounded bg-card border border-border p-2 whitespace-pre-wrap break-all font-mono text-[11px] text-foreground/90 overflow-x-auto">
                        {formatJsonPreview(tc.arguments_preview || "{}")}
                      </pre>
                    </details>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Contents Breakdown List */}
      <div className="space-y-2 pt-1 border-t border-border">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[12px] font-medium text-muted-foreground">
            {locale === "zh" ? "上下文构成明细（已脱敏）" : "Contents breakdown (redacted)"}
          </span>
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => handleSetActiveTab("all")}
              className={`rounded-md px-2 py-0.5 text-[11.5px] transition-colors ${
                activeTab === "all"
                  ? "bg-secondary text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {locale === "zh" ? "全部" : "All"}
            </button>
            {activeParts.map((p) => (
              <button
                key={p.kind}
                type="button"
                onClick={() => handleSetActiveTab(p.kind)}
                className={`rounded-md px-2 py-0.5 text-[11.5px] transition-colors ${
                  activeTab === p.kind
                    ? "bg-secondary text-foreground font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {locale === "zh" ? PART_META[p.kind].zh : PART_META[p.kind].en}
              </button>
            ))}
          </div>
        </div>

        {displayedItems.length === 0 && !showGroupedTools ? (
          <div className="py-5 text-center text-[12px] text-muted-foreground">
            {locale === "zh"
              ? "该请求为历史记录或暂无 7 类上下文明细（新请求将自动采集）"
              : "No itemized breakdown recorded for this request yet."}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
              {displayedItems.map(({ key, kind, item }) => {
                const isOpen = expandedItemKey === key;
                const share = item.tokens / Math.max(1, usedTokens);
                return (
                  <div key={key} className="bg-card">
                    <button
                      type="button"
                      onClick={() => setExpandedItemKey(isOpen ? null : key)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left hover:bg-secondary/35 transition-colors text-[12px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        )}
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: PART_META[kind].color }}
                        />
                        <span className="font-medium truncate">
                          {item.name}
                          {item.n && item.n > 1 ? ` ×${item.n}` : ""}
                        </span>
                        <span className="text-[11px] text-muted-foreground shrink-0">
                          {locale === "zh" ? PART_META[kind].zh : PART_META[kind].en}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="hidden sm:block w-20 h-1.5 rounded-full bg-secondary overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(4, Math.round(share * 100))}%`,
                              backgroundColor: PART_META[kind].color,
                            }}
                          />
                        </div>
                        <span className="font-mono text-[11.5px] tabular-nums w-14 text-right">
                          {fmtTokens(item.tokens)}
                        </span>
                        <span className="text-[11px] text-muted-foreground tabular-nums w-10 text-right">
                          {fmtPct(share)}
                        </span>
                      </div>
                    </button>
                    {isOpen && item.preview && (
                      <div className="px-9 pb-2.5 pt-1 text-[11.5px] font-mono text-muted-foreground bg-secondary/20 whitespace-pre-wrap break-all">
                        {item.preview}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Collapsed Tool Definitions group row on "all" tab */}
              {showGroupedTools && (
                <div className="bg-card" data-testid="tools-group-row">
                  <button
                    type="button"
                    aria-expanded={toolsGroupExpanded}
                    onClick={() => setToolsGroupExpanded((cur) => !cur)}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left bg-secondary/20 hover:bg-secondary/40 transition-colors text-[12px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {toolsGroupExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      )}
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: PART_META.tools.color }}
                      />
                      <span className="font-medium truncate">
                        {locale === "zh"
                          ? `工具定义 · ${toolItems.length} 项 · ${fmtTokens(toolsPartTokens)}`
                          : `Tool definitions · ${toolItems.length} items · ${fmtTokens(toolsPartTokens)}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="hidden sm:block w-20 h-1.5 rounded-full bg-secondary overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.max(
                              4,
                              Math.round((toolsPartTokens / Math.max(1, usedTokens)) * 100)
                            )}%`,
                            backgroundColor: PART_META.tools.color,
                          }}
                        />
                      </div>
                      <span className="font-mono text-[11.5px] tabular-nums w-14 text-right">
                        {fmtTokens(toolsPartTokens)}
                      </span>
                      <span className="text-[11px] text-muted-foreground tabular-nums w-10 text-right">
                        {fmtPct(toolsPartTokens / Math.max(1, usedTokens))}
                      </span>
                    </div>
                  </button>

                  {toolsGroupExpanded && (
                    <div className="divide-y divide-border border-t border-border bg-secondary/10">
                      {toolItems.map(({ key, item }) => {
                        const isOpen = expandedItemKey === key;
                        const share = item.tokens / Math.max(1, usedTokens);
                        return (
                          <div key={key}>
                            <button
                              type="button"
                              onClick={() => setExpandedItemKey(isOpen ? null : key)}
                              className="w-full flex items-center justify-between gap-3 pl-7 pr-3 py-1.5 text-left hover:bg-secondary/35 transition-colors text-[12px]"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {isOpen ? (
                                  <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
                                ) : (
                                  <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
                                )}
                                <span className="font-mono text-[11.5px] truncate">
                                  {item.name}
                                  {item.n && item.n > 1 ? ` ×${item.n}` : ""}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <span className="font-mono text-[11px] tabular-nums w-14 text-right text-muted-foreground">
                                  {fmtTokens(item.tokens)}
                                </span>
                                <span className="text-[10.5px] text-muted-foreground tabular-nums w-10 text-right">
                                  {fmtPct(share)}
                                </span>
                              </div>
                            </button>
                            {isOpen && item.preview && (
                              <div className="px-12 pb-2 pt-0.5 text-[11px] font-mono text-muted-foreground whitespace-pre-wrap break-all">
                                {item.preview}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {hasMoreItems && (
              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-[11.5px]"
                  onClick={() => setShowAllItems((cur) => !cur)}
                >
                  {showAllItems
                    ? locale === "zh"
                      ? "收起"
                      : "Collapse"
                    : locale === "zh"
                    ? `展开全部 ${listItems.length} 项`
                    : `Show all ${listItems.length} items`}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

// --- Session Sparkline SVG ---

function SessionSparkline({
  series,
  activeRequestId,
  windowSize,
  onSelect,
}: {
  series: ContextTurnPoint[];
  activeRequestId?: string;
  windowSize: number;
  onSelect: (requestId: string) => void;
}) {
  const W = 560;
  const H = 64;
  const padLeft = 44;
  const padRight = 12;
  const padY = 8;

  const values = series.map((p) => p.prompt_tokens);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = rawMax - rawMin;
  const showCeiling = windowSize > 0 && rawMax >= windowSize * 0.6;
  const effectiveMax = showCeiling ? Math.max(windowSize, rawMax) : rawMax;

  let yMin: number;
  let yMax: number;
  if (span === 0 && !showCeiling) {
    const pad = Math.max(100, rawMin * 0.15);
    yMin = Math.max(0, rawMin - pad);
    yMax = rawMax + pad;
  } else {
    const pad = Math.max(span * 0.15, effectiveMax * 0.02, 1);
    yMin = Math.max(0, rawMin - pad);
    yMax = effectiveMax + (showCeiling ? 0 : pad);
  }
  const yRange = Math.max(1, yMax - yMin);
  const yOf = (val: number) =>
    span === 0 && !showCeiling
      ? H / 2
      : H - padY - ((val - yMin) / yRange) * (H - padY * 2);

  const coords = series.map((pt, idx) => {
    const x =
      series.length === 1
        ? (padLeft + (W - padRight)) / 2
        : padLeft + (idx / (series.length - 1)) * (W - padLeft - padRight);
    const y = yOf(pt.prompt_tokens);
    return { x, y, pt };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    coords.length > 0
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${H - padY} L${coords[0].x.toFixed(1)},${H - padY} Z`
      : "";
  const ceilingY = yOf(windowSize);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-[64px] overflow-visible"
      data-testid="session-sparkline"
    >
      {/* Y-axis min/max labels */}
      <text
        x={padLeft - 6}
        y={padY + 3}
        textAnchor="end"
        className="fill-muted-foreground text-[9px] tabular-nums font-mono"
      >
        {fmtTokens(Math.round(showCeiling ? effectiveMax : yMax))}
      </text>
      <text
        x={padLeft - 6}
        y={H - padY + 2}
        textAnchor="end"
        className="fill-muted-foreground text-[9px] tabular-nums font-mono"
      >
        {fmtTokens(Math.round(yMin))}
      </text>

      {/* Window ceiling line only when maxTokens >= 60% of windowSize */}
      {showCeiling && (
        <line
          data-testid="sparkline-ceiling-line"
          x1={padLeft}
          x2={W - padRight}
          y1={ceilingY}
          y2={ceilingY}
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeDasharray="3 3"
        />
      )}
      {/* Area fill */}
      <path d={areaPath} fill="#6366f1" fillOpacity="0.12" />
      {/* Growth line */}
      <path d={linePath} fill="none" stroke="#6366f1" strokeWidth="1.8" strokeLinejoin="round" />
      {/* Clickable turn dots */}
      {coords.map(({ x, y, pt }, idx) => {
        const isActive = pt.request_id === activeRequestId;
        const dotColor =
          pt.health === "near_full" ? "#ef4444" : pt.health === "filling" ? "#f59e0b" : "#6366f1";
        return (
          <g
            key={pt.request_id}
            className="cursor-pointer"
            onClick={() => onSelect(pt.request_id)}
          >
            <circle cx={x} cy={y} r={isActive ? 8 : 6} fill="transparent" />
            <circle
              data-testid={`sparkline-dot-${pt.request_id}`}
              cx={x}
              cy={y}
              r={isActive ? 4.5 : 3}
              fill={isActive ? "#ffffff" : dotColor}
              stroke={dotColor}
              strokeWidth={isActive ? 2.2 : 1.2}
            >
              <title>
                {`#${idx + 1} · ${fmtTokens(pt.prompt_tokens)} / ${fmtTokens(pt.context_window)} (${fmtPct(pt.fill_ratio)})`}
              </title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}
