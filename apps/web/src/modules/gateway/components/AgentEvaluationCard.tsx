import { useState } from "react";
import { ArrowUpRight, Bot, ChevronDown, ChevronUp, ListFilter } from "lucide-react";
import {
  type AgentEvaluation,
  type AgentScoreDimension,
  type AgentTag,
} from "@/modules/gateway/api/gateway";
import { useI18n } from "@/modules/gateway/lib/i18n";
import {
  PART_META,
  PART_ORDER,
  fmtTokens,
} from "@/modules/gateway/components/ContextMapCard";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

function fmtHitPct(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return "0%";
  const p = ratio * 100;
  return `${p.toFixed(2).replace(/\.?0+$/, "")}%`;
}

function fmtWholePct(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return "0%";
  return `${Math.round(ratio * 100)}%`;
}

const SCORE_META: Record<
  AgentScoreDimension["key"],
  { zh: string; en: string; noteZh: string; noteEn: string }
> = {
  cache: {
    zh: "缓存",
    en: "Cache",
    noteZh: "服务商从缓存读取的提示词占比：90% 即满分",
    noteEn: "How much of its prompts the vendor read from cache: full marks at 90%",
  },
  lean: {
    zh: "起步轻",
    en: "Lean start",
    noteZh: "每个请求一开始就带着的内容（系统提示词、工具、技能、记忆）占窗口的比例：不超过 5% 即满分",
    noteEn: "System prompt, tools, skills & memory against the window: full marks at 5% or less",
  },
  pace: {
    zh: "增速",
    en: "Pace",
    noteZh: "每个请求比上一个多出的量（中位数）：不超过窗口的 1% 即满分",
    noteEn: "Median growth per request: full marks at 1% of the window or less",
  },
  reliable: {
    zh: "可靠性",
    en: "Reliability",
    noteZh: "未失败的请求比例（不含主动取消）：失败率达 20% 时为 0 分",
    noteEn: "Requests that did not fail (excluding canceled): zero at 20% failing",
  },
};

function describeTag(
  tag: AgentTag,
  locale: "zh" | "en"
): { label: string; tooltip: string } {
  const v = tag.value || 0;
  const zh = locale === "zh";
  switch (tag.key) {
    case "cache-friendly":
      return {
        label: zh ? "缓存友好" : "Cache-friendly",
        tooltip: zh
          ? `它的提示词有 ${fmtHitPct(v)} 是服务商从缓存读取的`
          : `${fmtHitPct(v)} of its prompts were read from cache`,
      };
    case "cache-misses":
      return {
        label: zh ? "缓存常未命中" : "Cache misses",
        tooltip: zh
          ? `只有 ${fmtHitPct(v)} 的提示词来自缓存：每个请求都要为大部分提示词重新付费`
          : `Only ${fmtHitPct(v)} of prompts hit cache`,
      };
    case "lean":
      return {
        label: zh ? "起步轻" : "Lean start",
        tooltip: zh
          ? `每个请求一开始就带着 ${fmtTokens(v)} 的系统提示词、工具和记忆`
          : `Every request starts with ${fmtTokens(v)} of system prompt, tools and memory`,
      };
    case "heavy-start":
      return {
        label: zh ? "起步重" : "Heavy start",
        tooltip: zh
          ? `对话开始前，每个请求就已带着 ${fmtTokens(v)} 的系统提示词、工具和记忆`
          : `Every request starts with ${fmtTokens(v)} before conversation begins`,
      };
    case "mcp-heavy":
      return {
        label: zh ? "MCP 偏重" : "MCP-heavy",
        tooltip: zh
          ? `MCP 服务器的工具定义在每个请求里占 ${fmtTokens(v)}`
          : `MCP tool definitions take ${fmtTokens(v)} of every request`,
      };
    case "tool-heavy":
      return {
        label: zh ? "工具调用多" : "Tool-heavy",
        tooltip: zh
          ? `工具结果占它提示词的 ${fmtWholePct(v)}`
          : `Tool results are ${fmtWholePct(v)} of its prompts`,
      };
    case "file-reader":
      return {
        label: zh ? "读文件多" : "Reads files",
        tooltip: zh
          ? `它读取的文件占提示词的 ${fmtWholePct(v)}`
          : `Read files are ${fmtWholePct(v)} of its prompts`,
      };
    case "memory-heavy":
      return {
        label: zh ? "记忆偏重" : "Memory-heavy",
        tooltip: zh
          ? `指令文件和记忆占它提示词的 ${fmtWholePct(v)}`
          : `Instruction files and memory are ${fmtWholePct(v)} of its prompts`,
      };
    case "fills-fast":
      return {
        label: zh ? "涨得快" : "Fills fast",
        tooltip: zh
          ? `每个请求比上一个多 ${fmtTokens(v)}（中位数）`
          : `Each request adds ${fmtTokens(v)} to the previous one (median)`,
      };
    case "near-full":
      return {
        label: zh ? "有会话接近满" : "A session near full",
        tooltip: zh
          ? `有会话用到了其模型窗口的 ${fmtWholePct(v)}`
          : `A session reached ${fmtWholePct(v)} of its model's window`,
      };
    case "compacts":
      return {
        label: zh ? "会压缩" : "Compacts",
        tooltip: zh
          ? `它的上下文被压缩了 ${Math.round(v)} 次`
          : `Its context was compacted ${Math.round(v)} times`,
      };
    case "steady":
      return {
        label: zh ? "稳定" : "Steady",
        tooltip: zh ? "失败的请求不到 1%" : "Fewer than 1% of its requests failed",
      };
    case "flaky":
      return {
        label: zh ? "不稳定" : "Flaky",
        tooltip: zh
          ? `${fmtWholePct(v)} 的请求失败了`
          : `${fmtWholePct(v)} of its requests failed`,
      };
    default:
      return { label: tag.key, tooltip: tag.key };
  }
}

function gradeStyle(grade: AgentEvaluation["grade"], locale: "zh" | "en") {
  const zh = locale === "zh";
  switch (grade) {
    case "excellent":
      return {
        label: zh ? "优秀" : "Excellent",
        stroke: "stroke-emerald-600 dark:stroke-emerald-400",
        text: "text-emerald-700 dark:text-emerald-400",
      };
    case "good":
      return {
        label: zh ? "良好" : "Good",
        stroke: "stroke-sky-600 dark:stroke-sky-400",
        text: "text-sky-700 dark:text-sky-400",
      };
    case "fair":
      return {
        label: zh ? "一般" : "Fair",
        stroke: "stroke-amber-500 dark:stroke-amber-400",
        text: "text-amber-600 dark:text-amber-400",
      };
    default:
      return {
        label: zh ? "待改进" : "Needs care",
        stroke: "stroke-rose-500 dark:stroke-rose-400",
        text: "text-rose-600 dark:text-rose-400",
      };
  }
}

function tagClasses(tone: AgentTag["tone"]): { chip: string; dot: string } {
  switch (tone) {
    case "good":
      return {
        chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20",
        dot: "bg-emerald-500",
      };
    case "warn":
      return {
        chip: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/25",
        dot: "bg-amber-500",
      };
    default:
      return {
        chip: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20",
        dot: "bg-indigo-500",
      };
  }
}

export interface AgentEvaluationCardProps {
  evaluation: AgentEvaluation;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onToggleExpand?: () => void;
  selected?: boolean;
  onSelect?: () => void;
  onInspectLatest?: () => void;
  className?: string;
}

export function AgentEvaluationCard({
  evaluation: a,
  expanded,
  defaultExpanded = false,
  onToggleExpand,
  selected = false,
  onSelect,
  onInspectLatest,
  className,
}: AgentEvaluationCardProps) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const g = gradeStyle(a.grade, locale);
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const isExpanded = expanded !== undefined ? expanded : internalExpanded;

  const handleToggle = () => {
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setInternalExpanded((prev) => !prev);
    }
  };

  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(100, a.score)) / 100);

  const visibleParts = PART_ORDER.filter((k) => (a.shares?.[k] || 0) > 0.002);
  const legendParts = PART_ORDER.filter((k) => (a.shares?.[k] || 0) >= 0.01);

  const ariaLabel = zh
    ? `${a.agent}，评分 ${a.score}（${g.label}），点击${isExpanded ? "收起详情" : "展开详情"}`
    : `${a.agent}, score ${a.score} (${g.label}), click to ${isExpanded ? "collapse" : "expand"} details`;

  return (
    <Card
      role="button"
      tabIndex={0}
      aria-expanded={isExpanded}
      aria-label={ariaLabel}
      className={cn(
        "cursor-pointer gap-0 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isExpanded ? "space-y-3.5 p-4" : "space-y-2.5 p-3.5",
        selected || isExpanded
          ? "border-foreground/45 bg-secondary/20 ring-1 ring-foreground/15"
          : "hover:border-foreground/25",
        className
      )}
      onClick={() => {
        if (typeof window !== "undefined" && window.getSelection()?.toString()) {
          return;
        }
        handleToggle();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleToggle();
        }
      }}
    >
      {/* Header: Agent identity + Score ring */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary">
            <Bot className="h-4 w-4 text-foreground" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[14.5px] font-semibold tracking-tight">
                {a.agent}
              </span>
              {selected && (
                <span className="shrink-0 rounded-full border border-foreground/20 bg-foreground/8 px-1.5 py-0.5 text-[10px] font-medium leading-none text-foreground">
                  {zh ? "已筛选" : "Filtered"}
                </span>
              )}
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
                  isExpanded && "rotate-180"
                )}
              />
            </div>
            <div className="truncate text-[11.5px] tabular-nums text-muted-foreground">
              {zh
                ? `${a.requests} 个请求 · ${a.sessions} 个会话`
                : `${a.requests} ${a.requests === 1 ? "request" : "requests"} · ${a.sessions} ${a.sessions === 1 ? "session" : "sessions"}`}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-center">
          <div
            className={cn(
              "relative flex items-center justify-center",
              isExpanded ? "h-14 w-14" : "h-11 w-11"
            )}
          >
            <svg
              viewBox="0 0 64 64"
              className={cn("-rotate-90", isExpanded ? "h-14 w-14" : "h-11 w-11")}
              aria-hidden="true"
            >
              <circle
                cx="32"
                cy="32"
                r={radius}
                fill="none"
                strokeWidth="4.5"
                className="stroke-secondary"
              />
              <circle
                cx="32"
                cy="32"
                r={radius}
                fill="none"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={circumference.toFixed(2)}
                strokeDashoffset={dashOffset.toFixed(2)}
                className={`${g.stroke} transition-all duration-500`}
              />
            </svg>
            <span
              className={cn(
                "absolute font-bold tabular-nums",
                isExpanded ? "text-[16px]" : "text-[13.5px]"
              )}
            >
              {a.score}
            </span>
          </div>
          <span className={cn("font-medium -mt-0.5 text-[10.5px]", g.text)}>
            {g.label}
          </span>
        </div>
      </div>

      {/* 4-Dimension Score Bars */}
      <div
        className={cn(
          "grid grid-cols-2",
          isExpanded ? "gap-x-5 gap-y-2" : "gap-x-3.5 gap-y-1.5"
        )}
      >
        {a.scores.map((s) => {
          const ratio = s.most > 0 ? s.points / s.most : 0;
          const barColor =
            ratio >= 0.8
              ? "bg-emerald-500"
              : ratio >= 0.5
              ? "bg-amber-500"
              : "bg-rose-500";
          const meta = SCORE_META[s.key];
          return (
            <div
              key={s.key}
              className={cn(
                "grid grid-cols-[auto_1fr_auto] items-center text-[11.5px]",
                isExpanded ? "gap-2" : "gap-1.5"
              )}
              title={zh ? meta.noteZh : meta.noteEn}
            >
              <span className="whitespace-nowrap text-muted-foreground">
                {zh ? meta.zh : meta.en}
              </span>
              <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                <div
                  className={`h-full rounded-full ${barColor} transition-all duration-300`}
                  style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }}
                />
              </div>
              <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                {s.points}/{s.most}
              </span>
            </div>
          );
        })}
      </div>

      {/* Diagnostic Tags */}
      {a.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {a.tags.map((tg) => {
            const { label, tooltip } = describeTag(tg, locale);
            const cls = tagClasses(tg.tone);
            return (
              <span
                key={tg.key}
                title={tooltip}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border font-medium",
                  isExpanded
                    ? "px-2.5 py-0.5 text-[11px]"
                    : "px-2 py-0.5 text-[10.5px]",
                  cls.chip
                )}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${cls.dot}`} />
                {label}
              </span>
            );
          })}
        </div>
      )}

      {/* Expanded Details */}
      {isExpanded && (
        <>
          {/* 6 Core Facts */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-border/60 pt-3 sm:grid-cols-3">
            <div title={zh ? "请求提示词的中位数" : "Median request prompt"}>
              <div className="text-[11px] text-muted-foreground">
                {zh ? "典型提示词" : "Typical prompt"}
              </div>
              <div className="mt-0.5 text-[14px] font-semibold tabular-nums">
                {fmtTokens(a.median_prompt)}
              </div>
            </div>
            <div
              title={
                zh
                  ? "90% 的请求提示词不超过这个大小（P90）"
                  : "90% of requests are this size or smaller (P90)"
              }
            >
              <div className="text-[11px] text-muted-foreground">
                {zh ? "最大" : "Largest"}
              </div>
              <div className="mt-0.5 text-[14px] font-semibold tabular-nums">
                {fmtTokens(a.p90_prompt)}
              </div>
            </div>
            <div
              title={
                zh
                  ? "系统提示词、工具、技能与记忆：每个请求在对话前携带的固定开销（中位数）"
                  : "System prompt, tools, skills & memory carried before conversation (median)"
              }
            >
              <div className="text-[11px] text-muted-foreground">
                {zh ? "起步" : "Starts with"}
              </div>
              <div className="mt-0.5 text-[14px] font-semibold tabular-nums">
                {fmtTokens(a.baseline)}
              </div>
            </div>
            <div
              title={
                zh
                  ? "同一会话中每个请求比上一个多出的量（中位数）"
                  : "Median token growth per request in a session"
              }
            >
              <div className="text-[11px] text-muted-foreground">
                {zh ? "每次增长" : "Grows by"}
              </div>
              <div className="mt-0.5 text-[14px] font-semibold tabular-nums">
                {a.growth > 0 ? `+${fmtTokens(a.growth)}` : "—"}
              </div>
            </div>
            <div
              title={
                zh
                  ? "提示词中服务商从缓存读取的比例"
                  : "Share of prompts read from vendor cache"
              }
            >
              <div className="text-[11px] text-muted-foreground">
                {zh ? "缓存命中" : "Cache hit"}
              </div>
              <div className="mt-0.5 text-[14px] font-semibold tabular-nums">
                {a.cache_hit_rate != null ? fmtHitPct(a.cache_hit_rate) : "—"}
              </div>
            </div>
            <div
              title={
                zh
                  ? "该 Agent 所用模型中最大的上下文窗口"
                  : "Largest context window among models used"
              }
            >
              <div className="text-[11px] text-muted-foreground">
                {zh ? "窗口大小" : "Window size"}
              </div>
              <div className="mt-0.5 text-[14px] font-semibold tabular-nums">
                {a.window > 0 ? fmtTokens(a.window) : "—"}
              </div>
            </div>
          </div>

          {/* Prompt Composition Stacked Bar */}
          {visibleParts.length > 0 && (
            <div className="space-y-1.5 border-t border-border/60 pt-2.5">
              <div className="text-[11px] text-muted-foreground">
                {zh ? "提示词构成" : "What its prompts hold"}
              </div>
              <div className="flex h-2.5 w-full gap-[1px] overflow-hidden rounded-full bg-secondary">
                {visibleParts.map((kind) => {
                  const share = a.shares[kind] || 0;
                  return (
                    <div
                      key={kind}
                      style={{
                        flexGrow: share,
                        backgroundColor: PART_META[kind].color,
                      }}
                      title={`${zh ? PART_META[kind].zh : PART_META[kind].en} · ${fmtWholePct(share)}`}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                {legendParts.map((kind) => (
                  <span key={kind} className="inline-flex items-center gap-1">
                    <span
                      className="h-2 w-2 shrink-0 rounded-xs"
                      style={{ backgroundColor: PART_META[kind].color }}
                    />
                    <span>
                      {zh ? PART_META[kind].zh : PART_META[kind].en}{" "}
                      {fmtWholePct(a.shares[kind] || 0)}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Footer: Top 3 Models + Filter / Latest Request / Collapse */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {a.models.map((m) => {
                const shortName = m.includes("/") ? m.split("/").pop() || m : m;
                return (
                  <code
                    key={m}
                    title={m}
                    className="max-w-[160px] truncate rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
                  >
                    {shortName}
                  </code>
                );
              })}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {onSelect && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect();
                  }}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] font-medium transition-colors",
                    selected
                      ? "border-foreground/40 bg-secondary text-foreground"
                      : "border-border text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  )}
                >
                  <ListFilter className="h-3 w-3" aria-hidden="true" />
                  {zh
                    ? selected
                      ? "取消筛选"
                      : "筛选会话"
                    : selected
                    ? "Clear filter"
                    : "Filter sessions"}
                </button>
              )}
              {a.latest_request_id && onInspectLatest && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspectLatest();
                  }}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {zh ? "最新请求" : "Latest request"}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggle();
                }}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                {zh ? "收起" : "Collapse"}
              </button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
