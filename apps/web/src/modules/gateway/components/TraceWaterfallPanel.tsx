import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Bot,
  Clock,
  Layers,
  MessageSquare,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import type {
  TraceSpanItem,
  UsageTraceSummary,
  UsageTracesResponse,
} from "@/modules/gateway/api/gateway";
import { useI18n } from "@/modules/gateway/lib/i18n";
import { fmtTokens } from "@/modules/gateway/components/ContextMapCard";
import { VendorIcon } from "@/modules/gateway/components/VendorIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export interface FlattenedTraceSpan {
  span: TraceSpanItem;
  depth: number;
  hasChildren: boolean;
}

export function buildSpanTree(spans: TraceSpanItem[]): FlattenedTraceSpan[] {
  if (!spans.length) return [];

  const byId = new Map<string, TraceSpanItem>();
  for (const s of spans) {
    byId.set(s.span_id, s);
  }

  const childrenMap = new Map<string, TraceSpanItem[]>();
  const roots: TraceSpanItem[] = [];

  for (const s of spans) {
    const pid = s.parent_span_id;
    if (!pid || pid === s.span_id || !byId.has(pid)) {
      roots.push(s);
      continue;
    }
    const list = childrenMap.get(pid);
    if (list) {
      list.push(s);
    } else {
      childrenMap.set(pid, [s]);
    }
  }

  const sortSpans = (a: TraceSpanItem, b: TraceSpanItem) => {
    if (a.start_time_ms !== b.start_time_ms) return a.start_time_ms - b.start_time_ms;
    if (a.end_time_ms !== b.end_time_ms) return a.end_time_ms - b.end_time_ms;
    return a.span_id.localeCompare(b.span_id);
  };

  roots.sort(sortSpans);
  for (const list of childrenMap.values()) {
    list.sort(sortSpans);
  }

  const result: FlattenedTraceSpan[] = [];
  const visited = new Set<string>();

  const visit = (span: TraceSpanItem, depth: number) => {
    if (visited.has(span.span_id)) return;
    visited.add(span.span_id);
    const children = childrenMap.get(span.span_id) ?? [];
    result.push({ span, depth, hasChildren: children.length > 0 });
    for (const child of children) {
      visit(child, depth + 1);
    }
  };

  for (const root of roots) {
    visit(root, 0);
  }

  // Safety pass in case any spans were locked in a cycle
  for (const s of spans) {
    if (!visited.has(s.span_id)) {
      visit(s, 0);
    }
  }

  return result;
}

function formatJsonPretty(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function attrString(attrs: Record<string, unknown> | undefined, key: string): string | null {
  const v = attrs?.[key];
  if (typeof v === "string" && v.length > 0) return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return null;
}

function getOperationMeta(op: string): {
  label: string;
  badgeClass: string;
  barClass: string;
} {
  switch (op) {
    case "invoke_agent":
      return {
        label: "Agent",
        badgeClass: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
        barClass: "bg-indigo-500",
      };
    case "chat":
    case "gateway_request":
      return {
        label: "LLM",
        badgeClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
        barClass: "bg-sky-500",
      };
    case "execute_tool":
      return {
        label: "Tool",
        badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
        barClass: "bg-emerald-500",
      };
    case "attempt":
      return {
        label: "Retry",
        badgeClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
        barClass: "bg-amber-500",
      };
    default:
      return {
        label: op || "Span",
        badgeClass: "bg-secondary text-secondary-foreground border-border",
        barClass: "bg-slate-500",
      };
  }
}

export interface TraceWaterfallPanelProps {
  data: UsageTracesResponse | null;
  loading?: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  statusFilter: "all" | "ok" | "error";
  onStatusFilterChange: (value: "all" | "ok" | "error") => void;
  selectedTraceId?: string | null;
  onSelectTrace?: (traceId: string) => void;
  selectedSpanId?: string | null;
  onSelectSpan?: (spanId: string) => void;
  onInspectInContext?: (sessionId: string, agentName: string, requestId: string | null) => void;
  vendorLookup?: (providerSlug: string | null) => string;
}

export function TraceWaterfallPanel({
  data,
  loading = false,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  selectedTraceId,
  onSelectTrace,
  selectedSpanId,
  onSelectSpan,
  onInspectInContext,
  vendorLookup,
}: TraceWaterfallPanelProps) {
  const { locale, formatRelativeTime } = useI18n();
  const [internalTraceId, setInternalTraceId] = useState<string | null>(null);
  const [internalSpanId, setInternalSpanId] = useState<string | null>(null);

  const traces = useMemo(() => data?.traces ?? [], [data]);
  const effectiveTraceId = selectedTraceId !== undefined ? selectedTraceId : internalTraceId;

  const activeTrace: UsageTraceSummary | null = useMemo(() => {
    if (!traces.length) return null;
    if (effectiveTraceId) {
      const found = traces.find((t) => t.trace_id === effectiveTraceId);
      if (found) return found;
    }
    return traces[0];
  }, [traces, effectiveTraceId]);

  const flattenedSpans = useMemo(
    () => (activeTrace ? buildSpanTree(activeTrace.spans) : []),
    [activeTrace]
  );

  const effectiveSpanId = selectedSpanId !== undefined ? selectedSpanId : internalSpanId;
  const activeSpan: TraceSpanItem | null = useMemo(() => {
    if (!flattenedSpans.length) return null;
    if (effectiveSpanId) {
      const found = flattenedSpans.find((item) => item.span.span_id === effectiveSpanId);
      if (found) return found.span;
    }
    return flattenedSpans[0].span;
  }, [flattenedSpans, effectiveSpanId]);

  const timingBounds = useMemo(() => {
    if (!activeTrace || !activeTrace.spans.length) {
      return { traceStart: 0, traceDuration: 1 };
    }
    let minStart = Infinity;
    let maxEnd = -Infinity;
    for (const s of activeTrace.spans) {
      minStart = Math.min(minStart, s.start_time_ms);
      maxEnd = Math.max(maxEnd, s.end_time_ms, s.start_time_ms + s.duration_ms);
    }
    if (!Number.isFinite(minStart) || !Number.isFinite(maxEnd)) {
      return { traceStart: 0, traceDuration: Math.max(activeTrace.duration_ms, 1) };
    }
    return {
      traceStart: minStart,
      traceDuration: Math.max(maxEnd - minStart, activeTrace.duration_ms, 1),
    };
  }, [activeTrace]);

  function handleSelectTrace(traceId: string) {
    if (onSelectTrace) {
      onSelectTrace(traceId);
    } else {
      setInternalTraceId(traceId);
    }
    if (onSelectSpan) {
      onSelectSpan("");
    } else {
      setInternalSpanId(null);
    }
  }

  function handleSelectSpan(spanId: string) {
    if (onSelectSpan) {
      onSelectSpan(spanId);
    } else {
      setInternalSpanId(spanId);
    }
  }

  const statusButtons: Array<{ key: "all" | "ok" | "error"; zh: string; en: string }> = [
    { key: "all", zh: "全部", en: "All" },
    { key: "ok", zh: "正常", en: "OK" },
    { key: "error", zh: "异常", en: "Error" },
  ];

  const firstVendor = useMemo(() => {
    if (!activeTrace) return "openai";
    const spanWithProvider = activeTrace.spans.find((s) => s.provider_slug);
    const slug = spanWithProvider?.provider_slug ?? null;
    if (vendorLookup) return vendorLookup(slug) || slug || "openai";
    return slug || "openai";
  }, [activeTrace, vendorLookup]);

  return (
    <div className="space-y-4">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-muted/20 p-3 sm:grid-cols-3 sm:p-4 lg:grid-cols-6">
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">
            {locale === "zh" ? "总链路数" : "Total Traces"}
          </div>
          <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
            {data?.total_traces ?? 0}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">
            {locale === "zh" ? "总 Span 数" : "Total Spans"}
          </div>
          <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
            {data?.total_spans ?? 0}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">
            {locale === "zh" ? "LLM 调用次" : "LLM Calls"}
          </div>
          <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
            {data?.total_llm_calls ?? 0}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">
            {locale === "zh" ? "工具调用次" : "Tool Calls"}
          </div>
          <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
            {data?.total_tool_calls ?? 0}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">
            {locale === "zh" ? "异常链路" : "Error Traces"}
          </div>
          <div
            className={`text-[19px] font-semibold tracking-tight tabular-nums mt-0.5 ${
              (data?.error_traces ?? 0) > 0 ? "text-[var(--status-red)]" : ""
            }`}
          >
            {data?.error_traces ?? 0}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">
            {locale === "zh" ? "平均耗时" : "Avg Duration"}
          </div>
          <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
            {data?.avg_duration_ms ?? 0}ms
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-[360px]">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={
              locale === "zh"
                ? "搜索 Trace ID、Agent、会话 ID、工具名、预览..."
                : "Search trace ID, agent, session, tool, preview..."
            }
            className="pl-8 h-8 text-[12.5px]"
          />
        </div>

        <div className="inline-flex items-center rounded-md border border-border bg-secondary/40 p-0.5">
          {statusButtons.map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => onStatusFilterChange(btn.key)}
              className={`h-7 rounded px-2.5 text-[12px] font-medium transition-colors ${
                statusFilter === btn.key
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {locale === "zh" ? btn.zh : btn.en}
            </button>
          ))}
        </div>
      </div>

      {/* Empty State */}
      {!data || traces.length === 0 ? (
        <Card className="p-10 text-center text-[13px] text-muted-foreground">
          {loading
            ? locale === "zh"
              ? "正在加载调用链路..."
              : "Loading traces..."
            : locale === "zh"
            ? "当前时间范围内暂无调用链路记录。"
            : "No traces found in the selected time range."}
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Trace List */}
          <div className="lg:col-span-4 space-y-2 max-h-[760px] overflow-y-auto pr-0.5">
            {traces.map((trace) => {
              const isSelected = activeTrace?.trace_id === trace.trace_id;
              const isError = trace.status === "error";
              const traceProvider =
                trace.spans.find((s) => s.provider_slug)?.provider_slug ?? null;
              const vendor = vendorLookup
                ? vendorLookup(traceProvider) || traceProvider || "openai"
                : traceProvider || "openai";

              return (
                <button
                  key={trace.trace_id}
                  type="button"
                  onClick={() => handleSelectTrace(trace.trace_id)}
                  className={`w-full text-left rounded-xl border p-3 transition-colors space-y-2 ${
                    isSelected
                      ? "border-primary/50 bg-muted/70"
                      : "border-transparent bg-muted/20 hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <VendorIcon vendor={vendor} size={16} />
                      <span className="text-[13px] font-semibold truncate">
                        {trace.agent_name || "default"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isError ? "bg-[var(--status-red)]" : "bg-[var(--status-green)]"
                        }`}
                      />
                      <Badge variant={isError ? "danger" : "success"} className="text-[10px]">
                        {isError ? (locale === "zh" ? "异常" : "error") : "ok"}
                      </Badge>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <code className="font-mono bg-secondary px-1.5 py-0.5 rounded truncate max-w-[140px]">
                        {trace.session_id}
                      </code>
                      {trace.synthetic && (
                        <Badge variant="outline" className="text-[9.5px] px-1 py-0">
                          {locale === "zh" ? "合成" : "synthetic"}
                        </Badge>
                      )}
                    </div>
                    <span className="tabular-nums shrink-0 inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatRelativeTime(trace.started_at)}
                    </span>
                  </div>

                  {(trace.user_preview || trace.output_preview) && (
                    <p className="text-[11.5px] text-foreground/80 line-clamp-2 break-words">
                      {trace.user_preview || trace.output_preview}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                    <span>
                      LLM {trace.llm_calls} · Tool {trace.tool_calls}
                    </span>
                    <span className="font-mono">
                      {trace.duration_ms}ms · {fmtTokens(trace.total_tokens)} tok
                    </span>
                  </div>

                  {trace.tool_names.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {trace.tool_names.slice(0, 3).map((toolName) => (
                        <Badge
                          key={toolName}
                          variant="outline"
                          className="text-[10px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 px-1.5 py-0"
                        >
                          <Wrench className="h-2.5 w-2.5" />
                          {toolName}
                        </Badge>
                      ))}
                      {trace.tool_names.length > 3 && (
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                          +{trace.tool_names.length - 3}
                        </Badge>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right: Waterfall + Selected Span Inspector */}
          <div className="lg:col-span-8 space-y-4 min-w-0">
            {activeTrace && (
              <>
                {/* Trace Summary Header */}
                <Card className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <VendorIcon vendor={firstVendor} size={20} />
                      <span className="text-[14px] font-semibold truncate">
                        {activeTrace.agent_name}
                      </span>
                      <code className="text-[11px] font-mono text-muted-foreground bg-secondary px-1.5 py-0.5 rounded break-all">
                        {activeTrace.trace_id}
                      </code>
                      <Badge
                        variant={activeTrace.status === "error" ? "danger" : "success"}
                        className="text-[10.5px]"
                      >
                        {activeTrace.status}
                      </Badge>
                      {activeTrace.synthetic && (
                        <Badge variant="outline" className="text-[10.5px]">
                          {locale === "zh" ? "网关合成链路" : "Synthesized trace"}
                        </Badge>
                      )}
                    </div>
                    <div className="text-[12px] font-mono tabular-nums text-muted-foreground">
                      {activeTrace.duration_ms}ms · {fmtTokens(activeTrace.total_tokens)} tokens
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                    <span className="font-mono">Session: {activeTrace.session_id}</span>
                    {activeTrace.reply_id && (
                      <>
                        <span>·</span>
                        <span className="font-mono">Reply: {activeTrace.reply_id}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>
                      {activeTrace.span_count} spans · LLM {activeTrace.llm_calls} · Tool{" "}
                      {activeTrace.tool_calls}
                    </span>
                    {activeTrace.models.length > 0 && (
                      <>
                        <span>·</span>
                        <span className="font-mono">{activeTrace.models.join(", ")}</span>
                      </>
                    )}
                  </div>
                </Card>

                {/* Span Waterfall */}
                <Card className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[12px] border-b border-border pb-2">
                    <span className="font-medium text-foreground">
                      {locale === "zh" ? "Span 调用瀑布图" : "Span Waterfall"}
                    </span>
                    <div className="hidden sm:flex items-center justify-between w-[42%] text-[10.5px] font-mono text-muted-foreground tabular-nums">
                      <span>0ms</span>
                      <span>{Math.round(timingBounds.traceDuration / 2)}ms</span>
                      <span>{timingBounds.traceDuration}ms</span>
                    </div>
                  </div>

                  <div className="space-y-1" data-testid="span-waterfall">
                    {flattenedSpans.map(({ span, depth }) => {
                      const opMeta = getOperationMeta(span.operation);
                      const isSelected = activeSpan?.span_id === span.span_id;
                      const isError = span.status === "error";
                      const rawDuration = Math.max(
                        span.duration_ms,
                        span.end_time_ms - span.start_time_ms,
                        0
                      );
                      const leftPct = Math.max(
                        0,
                        Math.min(
                          98,
                          ((span.start_time_ms - timingBounds.traceStart) /
                            timingBounds.traceDuration) *
                            100
                        )
                      );
                      const widthPct = Math.max(
                        2,
                        Math.min(100 - leftPct, (rawDuration / timingBounds.traceDuration) * 100)
                      );
                      const displayName =
                        span.name || span.model || span.operation;
                      const totalTok = span.prompt_tokens + span.completion_tokens;

                      return (
                        <button
                          key={span.span_id}
                          type="button"
                          onClick={() => handleSelectSpan(span.span_id)}
                          data-span-id={span.span_id}
                          data-depth={depth}
                          className={`w-full flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                            isSelected
                              ? "bg-primary/10 ring-1 ring-primary/30"
                              : "hover:bg-secondary/45"
                          }`}
                        >
                          {/* Tree Label */}
                          <div
                            className="flex items-center gap-1.5 min-w-0 sm:w-[50%]"
                            style={{ paddingLeft: `${depth * 16}px` }}
                          >
                            {depth > 0 && (
                              <span
                                className="inline-block w-2 h-2 border-l border-b border-border shrink-0 -mt-1"
                                aria-hidden="true"
                              />
                            )}
                            <Badge
                              variant="outline"
                              className={`text-[10px] px-1.5 py-0 shrink-0 ${opMeta.badgeClass}`}
                            >
                              {opMeta.label}
                            </Badge>
                            <span className="text-[12px] font-medium truncate">
                              {displayName}
                            </span>
                            {isError && (
                              <AlertCircle className="h-3.5 w-3.5 text-[var(--status-red)] shrink-0" />
                            )}
                          </div>

                          {/* Gantt Bar + Duration/Tokens */}
                          <div className="flex items-center gap-2 sm:w-[50%] min-w-0">
                            <div className="relative flex-1 h-4 rounded bg-secondary/60 overflow-hidden">
                              <div
                                className={`absolute top-0.5 bottom-0.5 rounded-sm ${
                                  isError ? "bg-red-500" : opMeta.barClass
                                }`}
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${widthPct}%`,
                                }}
                                title={`${displayName}: ${span.duration_ms}ms`}
                              />
                            </div>
                            <div className="w-[104px] shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                              <span className={isError ? "text-[var(--status-red)] font-medium" : "text-foreground"}>
                                {span.duration_ms}ms
                              </span>
                              {totalTok > 0 && (
                                <span className="block text-[10px] text-muted-foreground">
                                  {fmtTokens(totalTok)} tok
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </Card>

                {/* Selected Span Inspector */}
                {activeSpan && (
                  <SpanInspector
                    span={activeSpan}
                    trace={activeTrace}
                    locale={locale}
                    onInspectInContext={onInspectInContext}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function SpanInspector({
  span,
  trace,
  locale,
  onInspectInContext,
}: {
  span: TraceSpanItem;
  trace: UsageTraceSummary;
  locale: "zh" | "en";
  onInspectInContext?: (sessionId: string, agentName: string, requestId: string | null) => void;
}) {
  const opMeta = getOperationMeta(span.operation);
  const isError = span.status === "error";
  const errorMsg = attrString(span.attributes, "error_message");
  const errorType = attrString(span.attributes, "error_type");
  const httpStatus = attrString(span.attributes, "http_status");

  return (
    <Card className="p-4 space-y-3" data-testid="span-inspector">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <Badge variant="outline" className={`text-[10.5px] ${opMeta.badgeClass}`}>
            {opMeta.label}
          </Badge>
          <span className="text-[13.5px] font-semibold truncate">
            {span.name || span.model || span.operation}
          </span>
          <Badge variant={isError ? "danger" : "success"} className="text-[10px]">
            {span.status}
          </Badge>
          <span className="text-[11.5px] font-mono text-muted-foreground tabular-nums">
            {span.duration_ms}ms
          </span>
        </div>

        {(span.operation === "chat" || span.operation === "gateway_request") &&
          onInspectInContext && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[11.5px]"
              onClick={() =>
                onInspectInContext(
                  trace.session_id,
                  trace.agent_name,
                  span.gateway_request_id || trace.latest_request_id
                )
              }
            >
              <Layers className="h-3 w-3" />
              {locale === "zh" ? "在上下文中查看" : "Inspect in Context"}
              <ArrowUpRight className="h-3 w-3" />
            </Button>
          )}
      </div>

      {/* chat / gateway_request */}
      {(span.operation === "chat" || span.operation === "gateway_request") && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-mono text-muted-foreground tabular-nums">
            {span.provider_slug || span.model ? (
              <span className="text-foreground">
                {span.provider_slug ? `${span.provider_slug}/` : ""}
                {span.model || "—"}
              </span>
            ) : null}
            <span>
              In {fmtTokens(span.prompt_tokens)} / Out {fmtTokens(span.completion_tokens)}
            </span>
            {span.cache_read_tokens > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <Sparkles className="h-3 w-3" />
                Cache {fmtTokens(span.cache_read_tokens)}
              </span>
            )}
            {span.ttft_ms != null && <span>TTFT {span.ttft_ms}ms</span>}
            {span.tps != null && <span>{span.tps} tok/s</span>}
            {span.redaction_count > 0 && (
              <span className="inline-flex items-center gap-1 text-[var(--status-green)]">
                <ShieldCheck className="h-3 w-3" />
                {locale === "zh"
                  ? `脱敏 ${span.redaction_count}`
                  : `${span.redaction_count} masked`}
              </span>
            )}
            {span.gateway_request_id && (
              <span className="text-muted-foreground">Req: {span.gateway_request_id}</span>
            )}
          </div>

          {errorMsg && (
            <div className="rounded bg-[var(--status-red-soft)] px-2.5 py-1.5 text-[12px] text-[var(--status-red)]">
              {errorMsg}
            </div>
          )}

          {span.turn_summary ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Input Delta */}
              <div className="rounded-lg border border-border bg-secondary/15 p-2.5 space-y-1.5">
                <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                  <MessageSquare className="h-3 w-3" />
                  {locale === "zh" ? "输入增量" : "Input delta"}
                </div>
                {span.turn_summary.input_delta.length === 0 ? (
                  <div className="text-[11.5px] text-muted-foreground">
                    {locale === "zh" ? "无新增输入消息" : "No new input messages"}
                  </div>
                ) : (
                  span.turn_summary.input_delta.map((item, idx) => (
                    <div
                      key={`${item.role}-${item.tool_call_id || idx}`}
                      className="rounded border border-border bg-card p-2 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge
                            variant={item.role === "tool" ? "success" : "secondary"}
                            className="text-[10px] font-mono uppercase"
                          >
                            {item.role}
                          </Badge>
                          {item.name && <span className="font-mono">{item.name}</span>}
                        </div>
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {fmtTokens(item.tokens)} tok
                        </span>
                      </div>
                      <p className="text-[11.5px] whitespace-pre-wrap break-words leading-relaxed">
                        {item.preview || "—"}
                      </p>
                    </div>
                  ))
                )}
              </div>

              {/* Output + Reasoning + Tool Calls */}
              <div className="rounded-lg border border-border bg-secondary/15 p-2.5 space-y-2">
                <div className="text-[11px] font-medium text-muted-foreground flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Bot className="h-3 w-3" />
                    {locale === "zh" ? "模型输出" : "Model output"}
                  </span>
                  {span.turn_summary.finish_reason && (
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {span.turn_summary.finish_reason}
                    </Badge>
                  )}
                </div>

                {span.turn_summary.output_preview ? (
                  <div className="rounded border border-border bg-card p-2 text-[11.5px] whitespace-pre-wrap break-words leading-relaxed">
                    {span.turn_summary.output_preview}
                  </div>
                ) : (
                  <div className="text-[11.5px] text-muted-foreground">
                    {locale === "zh" ? "无文本输出" : "No text output"}
                  </div>
                )}

                {span.turn_summary.reasoning_preview && (
                  <details className="rounded border border-border bg-card px-2 py-1.5 text-[11.5px]">
                    <summary className="cursor-pointer font-medium text-muted-foreground">
                      {locale === "zh" ? "思考过程（Reasoning）" : "Reasoning"}
                    </summary>
                    <pre className="mt-1.5 whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground">
                      {span.turn_summary.reasoning_preview}
                    </pre>
                  </details>
                )}

                {span.turn_summary.tool_calls.length > 0 && (
                  <div className="space-y-1.5">
                    {span.turn_summary.tool_calls.map((tc, idx) => (
                      <div
                        key={`${tc.id || tc.name}-${idx}`}
                        className="rounded border border-emerald-500/30 bg-emerald-500/5 p-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                            <Wrench className="h-3 w-3" />
                            {tc.name}
                          </span>
                          {tc.id && <span className="text-muted-foreground">{tc.id}</span>}
                        </div>
                        <pre className="rounded bg-card border border-border p-1.5 whitespace-pre-wrap break-all font-mono text-[10.5px] overflow-x-auto">
                          {formatJsonPretty(tc.arguments_preview || "{}")}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="text-[12px] text-muted-foreground">
              {locale === "zh"
                ? "此 Span 暂无输入/输出摘要记录。"
                : "No turn summary recorded for this span."}
            </div>
          )}
        </div>
      )}

      {/* execute_tool */}
      {span.operation === "execute_tool" && (
        <div className="space-y-2.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-mono text-muted-foreground">
            <span>
              {locale === "zh" ? "工具：" : "Tool: "}
              <strong className="text-foreground">
                {attrString(span.attributes, "tool_name") || span.name}
              </strong>
            </span>
            {attrString(span.attributes, "tool_call_id") && (
              <span>Call ID: {attrString(span.attributes, "tool_call_id")}</span>
            )}
            <span>
              {locale === "zh" ? "耗时：" : "Duration: "}
              {span.duration_ms}ms
            </span>
          </div>

          {errorMsg && (
            <div className="rounded bg-[var(--status-red-soft)] px-2.5 py-1.5 text-[12px] text-[var(--status-red)]">
              {errorMsg}
            </div>
          )}

          {attrString(span.attributes, "arguments_preview") && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">
                {locale === "zh" ? "调用参数" : "Arguments"}
              </div>
              <pre className="rounded-lg border border-border bg-secondary/20 p-2.5 font-mono text-[11px] whitespace-pre-wrap break-all overflow-x-auto">
                {formatJsonPretty(span.attributes.arguments_preview)}
              </pre>
            </div>
          )}

          {attrString(span.attributes, "result_preview") && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">
                {locale === "zh" ? "返回结果" : "Result preview"}
              </div>
              <pre className="rounded-lg border border-border bg-secondary/20 p-2.5 font-mono text-[11px] whitespace-pre-wrap break-words overflow-x-auto">
                {formatJsonPretty(span.attributes.result_preview)}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* invoke_agent */}
      {span.operation === "invoke_agent" && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[12px]">
          <div className="rounded-lg border border-border bg-secondary/20 p-2.5">
            <div className="text-[10.5px] text-muted-foreground">Agent</div>
            <div className="font-medium truncate mt-0.5">{trace.agent_name || span.name}</div>
          </div>
          <div className="rounded-lg border border-border bg-secondary/20 p-2.5">
            <div className="text-[10.5px] text-muted-foreground">Reply ID</div>
            <div className="font-mono text-[11px] truncate mt-0.5">
              {trace.reply_id || "—"}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-secondary/20 p-2.5">
            <div className="text-[10.5px] text-muted-foreground">
              {locale === "zh" ? "耗时" : "Duration"}
            </div>
            <div className="font-mono tabular-nums mt-0.5">{span.duration_ms}ms</div>
          </div>
          <div className="rounded-lg border border-border bg-secondary/20 p-2.5">
            <div className="text-[10.5px] text-muted-foreground">
              {locale === "zh" ? "Span / LLM / Tool" : "Spans / LLM / Tool"}
            </div>
            <div className="font-mono tabular-nums mt-0.5">
              {trace.span_count} / {trace.llm_calls} / {trace.tool_calls}
            </div>
          </div>
        </div>
      )}

      {/* attempt */}
      {span.operation === "attempt" && (
        <div className="space-y-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11.5px] text-muted-foreground">
            <span className="text-foreground">
              {span.provider_slug ? `${span.provider_slug}/` : ""}
              {span.model || span.name}
            </span>
            {httpStatus && <span>HTTP {httpStatus}</span>}
            <span>{span.duration_ms}ms</span>
            {errorType && <Badge variant="warning">{errorType}</Badge>}
          </div>
          {errorMsg && (
            <div className="rounded bg-[var(--status-red-soft)] px-2.5 py-1.5 text-[12px] text-[var(--status-red)]">
              {errorMsg}
            </div>
          )}
        </div>
      )}

      {/* Fallback for any custom operation */}
      {span.operation !== "chat" &&
        span.operation !== "gateway_request" &&
        span.operation !== "execute_tool" &&
        span.operation !== "invoke_agent" &&
        span.operation !== "attempt" && (
          <pre className="rounded-lg border border-border bg-secondary/20 p-2.5 font-mono text-[11px] whitespace-pre-wrap break-all overflow-x-auto">
            {formatJsonPretty(span.attributes)}
          </pre>
        )}
    </Card>
  );
}
