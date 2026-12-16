import { Bot, ArrowUpRight } from "lucide-react";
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
  selected?: boolean;
  onSelect?: () => void;
  onInspectLatest?: () => void;
}

export function AgentEvaluationCard({
  evaluation: a,
  selected = false,
  onSelect,
  onInspectLatest,
}: AgentEvaluationCardProps) {
  const { locale } = useI18n();
  const zh = locale === "zh";
  const g = gradeStyle(a.grade, locale);

  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.max(0, Math.min(100, a.score)) / 100);

  const visibleParts = PART_ORDER.filter((k) => (a.shares?.[k] || 0) > 0.002);
  const legendParts = PART_ORDER.filter((k) => (a.shares?.[k] || 0) >= 0.01);

  return (
    <Card
      className={`p-4 space-y-3.5 transition-all ${
        onSelect ? "cursor-pointer" : ""
      } ${
        selected
          ? "border-foreground/50 ring-1 ring-foreground/20 bg-secondary/20"
          : "hover:border-foreground/25"
      }`}
      onClick={onSelect}
    >
      {/* Header: Agent identity + Score ring */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-secondary flex items-center justify-center shrink-0">
            <Bot className="h-4 w-4 text-foreground" />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold tracking-tight truncate">
              {a.agent}
            </div>
            <div className="text-[12px] text-muted-foreground tabular-nums">
              {zh
                ? `${a.requests} 个请求 · ${a.sessions} 个会话`
                : `${a.requests} ${a.requests === 1 ? "request" : "requests"} · ${a.sessions} ${a.sessions === 1 ? "session" : "sessions"}`}
            </div>
          </div>
        </div>

        <div className="flex flex-col items-center shrink-0">
          <div className="relative h-14 w-14 flex items-center justify-center">
            <svg viewBox="0 0 64 64" className="h-14 w-14 -rotate-90">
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
            <span className="absolute text-[16px] font-bold tabular-nums">
              {a.score}
            </span>
          </div>
          <span className={`text-[11px] font-medium -mt-0.5 ${g.text}`}>
            {g.label}
          </span>
        </div>
      </div>

      {/* 4-Dimension Score Bars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2">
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
              className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-[11.5px]"
              title={zh ? meta.noteZh : meta.noteEn}
            >
              <span className="text-muted-foreground whitespace-nowrap">
                {zh ? meta.zh : meta.en}
              </span>
              <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                <div
                  className={`h-full rounded-full ${barColor} transition-all duration-300`}
                  style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }}
                />
              </div>
              <span className="text-[11px] text-muted-foreground tabular-nums font-mono">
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
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${cls.chip}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${cls.dot}`} />
                {label}
              </span>
            );
          })}
        </div>
      )}

      {/* 6 Core Facts */}
      <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 pt-1 border-t border-border/60">
        <div title={zh ? "请求提示词的中位数" : "Median request prompt"}>
          <div className="text-[11px] text-muted-foreground">
            {zh ? "典型提示词" : "Typical prompt"}
          </div>
          <div className="text-[14px] font-semibold tabular-nums mt-0.5">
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
          <div className="text-[14px] font-semibold tabular-nums mt-0.5">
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
          <div className="text-[14px] font-semibold tabular-nums mt-0.5">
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
          <div className="text-[14px] font-semibold tabular-nums mt-0.5">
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
          <div className="text-[14px] font-semibold tabular-nums mt-0.5">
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
          <div className="text-[14px] font-semibold tabular-nums mt-0.5">
            {a.window > 0 ? fmtTokens(a.window) : "—"}
          </div>
        </div>
      </div>

      {/* Prompt Composition Stacked Bar */}
      {visibleParts.length > 0 && (
        <div className="space-y-1.5 pt-1 border-t border-border/60">
          <div className="text-[11px] text-muted-foreground">
            {zh ? "提示词构成" : "What its prompts hold"}
          </div>
          <div className="h-2.5 w-full rounded-full bg-secondary overflow-hidden flex gap-[1px]">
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
                  className="h-2 w-2 rounded-xs shrink-0"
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

      {/* Footer: Top 3 Models + Latest Request */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {a.models.map((m) => {
            const shortName = m.includes("/") ? m.split("/").pop() || m : m;
            return (
              <code
                key={m}
                title={m}
                className="rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-mono text-muted-foreground truncate max-w-[160px]"
              >
                {shortName}
              </code>
            );
          })}
        </div>
        {a.latest_request_id && onInspectLatest && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onInspectLatest();
            }}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground hover:text-foreground shrink-0 transition-colors"
          >
            {zh ? "最新请求" : "Latest request"}
            <ArrowUpRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </Card>
  );
}
