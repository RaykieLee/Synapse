import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  GitBranch,
  Layers,
  ListFilter,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  api,
  type ContextSession,
  type GatewayRequestLog,
  type Provider,
  type UsageContextData,
  type UsageRequestsPage,
  type UsageTracesResponse,
} from "@/modules/gateway/api/gateway";
import { useI18n } from "@/modules/gateway/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/modules/gateway/components/PageHeader";
import { VendorIcon } from "@/modules/gateway/components/VendorIcon";
import { AgentEvaluationCard } from "@/modules/gateway/components/AgentEvaluationCard";
import {
  ContextMapCard,
  PART_META,
  PART_ORDER,
  fmtPct,
  fmtTokens,
} from "@/modules/gateway/components/ContextMapCard";
import { TraceWaterfallPanel } from "@/modules/gateway/components/TraceWaterfallPanel";

interface UsagePageProps {
  providers: Provider[];
  onRefreshGlobal: () => Promise<void>;
}

type UsageTab = "requests" | "traces" | "context";
type PeriodKey = "24h" | "7d" | "30d" | "all";
type StatusFilter = "all" | "succeeded" | "failed" | "retried" | "blocked";

export function UsagePage({ providers, onRefreshGlobal }: UsagePageProps) {
  const { locale, formatRelativeTime } = useI18n();
  const [tab, setTab] = useState<UsageTab>("requests");
  const [period, setPeriod] = useState<PeriodKey>("7d");

  // Requests tab state
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [providerFilter, setProviderFilter] = useState("");
  const [apiKeyFilter, setApiKeyFilter] = useState("");
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [reqData, setReqData] = useState<UsageRequestsPage | null>(null);
  const [reqLoading, setReqLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Traces tab state
  const [traceSearch, setTraceSearch] = useState("");
  const [debouncedTraceSearch, setDebouncedTraceSearch] = useState("");
  const [traceStatusFilter, setTraceStatusFilter] = useState<"all" | "ok" | "error">("all");
  const [tracesData, setTracesData] = useState<UsageTracesResponse | null>(null);
  const [tracesLoading, setTracesLoading] = useState(false);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);

  // Context tab state
  const [ctxSearch, setCtxSearch] = useState("");
  const [debouncedCtxSearch, setDebouncedCtxSearch] = useState("");
  const [ctxData, setCtxData] = useState<UsageContextData | null>(null);
  const [ctxLoading, setCtxLoading] = useState(false);
  const [selectedAgentFilter, setSelectedAgentFilter] = useState<string | null>(null);
  const [expandedAgent, setExpandedAgent] = useState<string | null>(null);
  const [selectedSessionKey, setSelectedSessionKey] = useState<string | null>(null);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const sessionDetailRef = useRef<HTMLDivElement | null>(null);

  // Debounce search inputs
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchText.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchText]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedCtxSearch(ctxSearch.trim()), 250);
    return () => clearTimeout(t);
  }, [ctxSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedTraceSearch(traceSearch.trim()), 250);
    return () => clearTimeout(t);
  }, [traceSearch]);

  // Provider slug -> vendor id lookup for LobeHub icons
  const vendorBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providers) {
      map.set(p.slug, p.vendor || p.slug);
    }
    return (slug: string | null) => {
      if (!slug) return "";
      return map.get(slug) || slug;
    };
  }, [providers]);

  const fetchRequests = useCallback(async () => {
    setReqLoading(true);
    try {
      const data = await api.queryRequests({
        period,
        status: statusFilter,
        provider: providerFilter,
        api_key: apiKeyFilter,
        search: debouncedSearch,
        page,
        page_size: pageSize,
      });
      setReqData(data);
    } finally {
      setReqLoading(false);
    }
  }, [period, statusFilter, providerFilter, apiKeyFilter, debouncedSearch, page]);

  const fetchContext = useCallback(async () => {
    setCtxLoading(true);
    try {
      const data = await api.getUsageContext({
        period,
        search: debouncedCtxSearch,
      });
      setCtxData(data);
    } finally {
      setCtxLoading(false);
    }
  }, [period, debouncedCtxSearch]);

  const fetchTraces = useCallback(async () => {
    setTracesLoading(true);
    try {
      const data = await api.getUsageTraces({
        period,
        search: debouncedTraceSearch,
        status: traceStatusFilter,
        limit: 50,
      });
      setTracesData(data);
    } finally {
      setTracesLoading(false);
    }
  }, [period, debouncedTraceSearch, traceStatusFilter]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      if (tab === "requests") {
        void fetchRequests();
      } else if (tab === "traces") {
        void fetchTraces();
      } else {
        void fetchContext();
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [tab, fetchRequests, fetchTraces, fetchContext]);

  async function handleRefresh() {
    await Promise.all([
      onRefreshGlobal(),
      tab === "requests"
        ? fetchRequests()
        : tab === "traces"
        ? fetchTraces()
        : fetchContext(),
    ]);
  }

  function handleInspectInContext(req: GatewayRequestLog) {
    const key = `${req.session_id || "default"}::${req.agent_name || req.api_key_name || "playground"}`;
    setSelectedSessionKey(key);
    setSelectedRequestId(req.id);
    setTab("context");
  }

  function handleViewTrace(traceId: string) {
    setSelectedTraceId(traceId);
    setSelectedSpanId(null);
    setTab("traces");
  }

  function handleInspectTraceInContext(
    sessionId: string,
    agentName: string,
    requestId: string | null
  ) {
    const key = `${sessionId || "default"}::${agentName || "playground"}`;
    setSelectedSessionKey(key);
    setSelectedRequestId(requestId);
    setTab("context");
  }

  const visibleSessions: ContextSession[] = useMemo(() => {
    if (!ctxData) return [];
    if (!selectedAgentFilter) return ctxData.sessions;
    return ctxData.sessions.filter((s) => s.agent_name === selectedAgentFilter);
  }, [ctxData, selectedAgentFilter]);

  // Pick active session in Context tab
  const activeSession: ContextSession | null = useMemo(() => {
    if (visibleSessions.length === 0) return null;
    if (selectedSessionKey) {
      const found = visibleSessions.find(
        (s) => `${s.session_id}::${s.agent_name}` === selectedSessionKey
      );
      if (found) return found;
    }
    return visibleSessions[0];
  }, [visibleSessions, selectedSessionKey]);

  async function handleExportCsv() {
    await api.exportUsageRequestsCsv({
      period,
      status: statusFilter,
      provider: providerFilter,
      api_key: apiKeyFilter,
      search: debouncedSearch,
    });
  }

  const summary = reqData?.summary;
  const totalPages = reqData ? Math.max(1, Math.ceil(reqData.total / reqData.page_size)) : 1;
  const successRate =
    summary && summary.total_requests > 0
      ? `${Math.round((summary.succeeded / summary.total_requests) * 100)}%`
      : "—";

  const periods: Array<{ key: PeriodKey; zh: string; en: string }> = [
    { key: "24h", zh: "24 小时", en: "24h" },
    { key: "7d", zh: "7 天", en: "7d" },
    { key: "30d", zh: "30 天", en: "30d" },
    { key: "all", zh: "全部", en: "All" },
  ];

  const statusOptions: Array<{ key: StatusFilter; zh: string; en: string }> = [
    { key: "all", zh: "全部状态", en: "All status" },
    { key: "succeeded", zh: "成功", en: "Succeeded" },
    { key: "failed", zh: "失败", en: "Failed" },
    { key: "retried", zh: "发生故障转移", en: "Retried / Failover" },
    { key: "blocked", zh: "脱敏拦截", en: "Blocked" },
  ];

  return (
    <div className="space-y-4">
      {/* Unified Header */}
      <PageHeader
        title={locale === "zh" ? "用量与上下文" : "Usage & Context"}
        description={
          locale === "zh"
            ? "按请求维度追踪路由、故障转移与吞吐速度，并可视化分析每个会话的上下文窗口占用。"
            : "Inspect routed requests, failovers, throughput, and per-session prompt context anatomy."
        }
        actions={
          <>
            <div className="inline-flex h-8 items-center rounded-md border border-border bg-secondary/40 p-0.5">
              {periods.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => {
                    setPeriod(p.key);
                    setPage(1);
                  }}
                  className={`h-7 rounded px-2.5 text-[12px] font-medium transition-colors ${
                    period === p.key
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {locale === "zh" ? p.zh : p.en}
                </button>
              ))}
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              disabled={reqLoading || tracesLoading || ctxLoading}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  reqLoading || tracesLoading || ctxLoading ? "animate-spin" : ""
                }`}
              />
              {locale === "zh" ? "刷新" : "Refresh"}
            </Button>
          </>
        }
      />

      {/* Sub-navigation Tabs: Requests | Traces | Context */}
      <div className="flex items-center justify-between gap-3 border-b border-border pb-2">
        <div className="inline-flex items-center gap-1 rounded-lg bg-secondary/50 p-1">
          <button
            type="button"
            onClick={() => setTab("requests")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
              tab === "requests"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            {locale === "zh" ? "请求" : "Requests"}
            {reqData ? (
              <span className="ml-0.5 text-[11px] tabular-nums text-muted-foreground">
                {reqData.total}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setTab("traces")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
              tab === "traces"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            {locale === "zh" ? "调用链路" : "Traces"}
            {tracesData ? (
              <span className="ml-0.5 text-[11px] tabular-nums text-muted-foreground">
                {tracesData.total_traces}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setTab("context")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
              tab === "context"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {locale === "zh" ? "上下文" : "Context"}
            {ctxData ? (
              <span className="ml-0.5 text-[11px] tabular-nums text-muted-foreground">
                {ctxData.total_sessions}
              </span>
            ) : null}
          </button>
        </div>

        {tab === "requests" && (
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-[12px] font-medium text-foreground hover:bg-secondary/60 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            {locale === "zh" ? "导出 CSV" : "Export CSV"}
          </button>
        )}
      </div>

      {/* ==================== TAB 1: REQUESTS ==================== */}
      {tab === "requests" ? (
        <div className="space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-4 rounded-2xl bg-muted/20 p-3 sm:grid-cols-3 sm:p-4 lg:grid-cols-6">
            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "请求总数" : "Requests"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {summary?.total_requests ?? 0}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {locale === "zh"
                  ? `故障转移 ${summary?.retried ?? 0} 次`
                  : `${summary?.retried ?? 0} failovers`}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "成功率" : "Success Rate"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {successRate}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {locale === "zh"
                  ? `失败 ${summary?.failed ?? 0} · 拦截 ${summary?.blocked ?? 0}`
                  : `${summary?.failed ?? 0} failed · ${summary?.blocked ?? 0} blocked`}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "总 Tokens" : "Total Tokens"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {fmtTokens(summary?.total_tokens ?? 0)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {fmtTokens(summary?.prompt_tokens ?? 0)} in / {fmtTokens(summary?.completion_tokens ?? 0)} out
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-amber-500" />
                {locale === "zh" ? "缓存命中" : "Cache Hit"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {summary?.cache_hit_rate != null ? fmtPct(summary.cache_hit_rate) : "—"}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {fmtTokens(summary?.cache_read_tokens ?? 0)}{" "}
                {locale === "zh" ? "命中" : "cached"}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "隐私脱敏" : "Items Masked"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {summary?.total_redactions ?? 0}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {locale === "zh" ? "已自动还原响应" : "auto-restored"}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "平均延迟 / 速度" : "Latency / Speed"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {summary?.avg_latency_ms ?? 0}ms
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {summary?.avg_ttft_ms != null ? `TTFT ${summary.avg_ttft_ms}ms` : "TTFT —"}
                {summary?.avg_tps != null ? ` · ${summary.avg_tps} tok/s` : ""}
              </div>
            </div>
          </div>

          {/* Volume & Token Trend Bar Chart */}
          {reqData && reqData.series.length > 0 && (
            <Card className="p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-foreground">
                  {locale === "zh"
                    ? `请求与 Token 趋势（按${reqData.bucket_unit === "hour" ? "小时" : "天"}聚合）`
                    : `Call & Token Trend (by ${reqData.bucket_unit})`}
                </span>
                <span className="text-[11.5px] text-muted-foreground tabular-nums">
                  {reqData.series.length}{" "}
                  {locale === "zh"
                    ? reqData.bucket_unit === "hour"
                      ? "个时段"
                      : "天"
                    : reqData.bucket_unit === "hour"
                    ? "hours"
                    : "days"}
                </span>
              </div>
              <div className="flex items-end gap-1.5 h-[68px] pt-2">
                {(() => {
                  const maxTok = Math.max(...reqData.series.map((s) => s.total_tokens || s.requests), 1);
                  return reqData.series.map((pt) => {
                    const val = pt.total_tokens || pt.requests;
                    const pctH = Math.max(8, Math.round((val / maxTok) * 100));
                    return (
                      <div
                        key={pt.bucket}
                        className="flex-1 min-w-[10px] h-full flex flex-col items-center justify-end group"
                        title={`${pt.bucket}\n${locale === "zh" ? "请求" : "Requests"}: ${pt.requests} (${locale === "zh" ? "失败" : "Failed"}: ${pt.failed})\nTokens: ${pt.total_tokens.toLocaleString()}`}
                      >
                        <div
                          className="w-full max-w-[34px] rounded-t-[4px] bg-primary/75 group-hover:bg-primary transition-colors relative overflow-hidden"
                          style={{ height: `${pctH}%` }}
                        >
                          {pt.failed > 0 && (
                            <div
                              className="absolute bottom-0 inset-x-0 bg-[var(--status-red)]"
                              style={{ height: `${Math.min(100, Math.round((pt.failed / Math.max(1, pt.requests)) * 100))}%` }}
                            />
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-muted-foreground font-mono">
                <span>{reqData.series[0]?.bucket}</span>
                <span>{reqData.series[reqData.series.length - 1]?.bucket}</span>
              </div>
            </Card>
          )}

          {/* Multi-dimensional Filter Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px] max-w-[340px]">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={
                  locale === "zh"
                    ? "搜索请求 ID、模型、会话 ID、错误..."
                    : "Search request ID, model, session, error..."
                }
                className="pl-8 h-8 text-[12.5px]"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <ListFilter className="h-3.5 w-3.5 text-muted-foreground shrink-0" />

              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v as StatusFilter);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-[136px] h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((o) => (
                    <SelectItem key={o.key} value={o.key}>
                      {locale === "zh" ? o.zh : o.en}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={providerFilter || "__all__"}
                onValueChange={(v) => {
                  setProviderFilter(v === "__all__" ? "" : v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-[144px] h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">
                    {locale === "zh" ? "全部供应商" : "All providers"}
                  </SelectItem>
                  {(reqData?.filters.providers || []).map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={apiKeyFilter || "__all__"}
                onValueChange={(v) => {
                  setApiKeyFilter(v === "__all__" ? "" : v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-[144px] h-8 text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">
                    {locale === "zh" ? "全部调用 Key" : "All API keys"}
                  </SelectItem>
                  {(reqData?.filters.api_keys || []).map((k) => (
                    <SelectItem key={k} value={k}>
                      {k}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {(statusFilter !== "all" || providerFilter || apiKeyFilter || searchText) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-[12px]"
                  onClick={() => {
                    setStatusFilter("all");
                    setProviderFilter("");
                    setApiKeyFilter("");
                    setSearchText("");
                    setPage(1);
                  }}
                >
                  {locale === "zh" ? "重置筛选" : "Reset"}
                </Button>
              )}
            </div>
          </div>

          {/* Request Ledger Table */}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-secondary/40 text-[11.5px] font-medium text-muted-foreground">
                    <th className="py-2.5 pl-3 pr-2 w-8"></th>
                    <th className="py-2.5 px-2">{locale === "zh" ? "时间" : "Time"}</th>
                    <th className="py-2.5 px-2">{locale === "zh" ? "路由与模型" : "Route & Model"}</th>
                    <th className="py-2.5 px-2">{locale === "zh" ? "调用方 / 会话" : "Caller / Session"}</th>
                    <th className="py-2.5 px-2">{locale === "zh" ? "状态" : "Status"}</th>
                    <th className="py-2.5 px-2 text-right">{locale === "zh" ? "尝试" : "Tries"}</th>
                    <th className="py-2.5 px-2 text-right">{locale === "zh" ? "脱敏" : "Mask"}</th>
                    <th className="py-2.5 px-2 text-right">{locale === "zh" ? "Tokens / 缓存" : "Tokens / Cache"}</th>
                    <th className="py-2.5 pl-2 pr-4 text-right">{locale === "zh" ? "延迟 / 速度" : "Latency / Speed"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-[12.5px]">
                  {!reqData || reqData.items.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-muted-foreground">
                        {reqLoading
                          ? locale === "zh"
                            ? "加载中..."
                            : "Loading..."
                          : locale === "zh"
                          ? "当前筛选条件下暂无请求记录。可前往「网关」页面的在线调试发送测试请求。"
                          : "No requests match the current filter. Try sending a request from Gateway Playground."}
                      </td>
                    </tr>
                  ) : (
                    reqData.items.map((r) => {
                      const isOpen = expandedId === r.id;
                      const win = r.context_window || r.prompt_breakdown?.window || 0;
                      const fillRatio = win > 0 ? (r.prompt_tokens || r.prompt_breakdown?.tokens || 0) / win : 0;

                      return (
                        <Fragment key={r.id}>
                          <tr
                            onClick={() => setExpandedId(isOpen ? null : r.id)}
                            className="cursor-pointer hover:bg-secondary/35 transition-colors"
                          >
                            <td className="py-2.5 pl-3 pr-2 text-muted-foreground">
                              {isOpen ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-muted-foreground whitespace-nowrap text-[12px]">
                              {formatRelativeTime(r.created_at)}
                            </td>
                            <td className="py-2.5 px-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {r.final_provider_slug && (
                                  <VendorIcon vendor={vendorBySlug(r.final_provider_slug)} size={15} />
                                )}
                                <code className="font-mono text-[12px] font-medium">
                                  {r.requested_model}
                                </code>
                                {r.final_provider_slug && (
                                  <span className="text-[11.5px] text-muted-foreground font-mono">
                                    → {r.final_provider_slug}/{r.final_model}
                                  </span>
                                )}
                                {r.stream && (
                                  <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                    SSE
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[12px] font-medium">
                                  {r.agent_name || r.api_key_name}
                                </span>
                                {r.session_id && r.session_id !== "default" && (
                                  <code className="text-[10.5px] font-mono text-muted-foreground bg-secondary px-1.5 py-0.5 rounded truncate max-w-[110px]">
                                    {r.session_id}
                                  </code>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-2">
                              <Badge
                                variant={
                                  r.status === "succeeded"
                                    ? "success"
                                    : r.status === "blocked"
                                    ? "warning"
                                    : "danger"
                                }
                              >
                                {r.status} · {r.http_status}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              <span
                                className={
                                  r.attempts.length > 1
                                    ? "font-semibold text-[var(--status-amber)]"
                                    : ""
                                }
                              >
                                {r.attempts.length}
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {r.redaction_count > 0 ? (
                                <span className="inline-flex items-center gap-1 text-[var(--status-green)] font-medium">
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  {r.redaction_count}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums font-mono text-[12px]">
                              <div>{fmtTokens(r.total_tokens)}</div>
                              {r.cache_read_tokens > 0 && (
                                <div className="text-[10.5px] text-emerald-600 dark:text-emerald-400">
                                  ⚡ {fmtTokens(r.cache_read_tokens)} cached
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 pl-2 pr-4 text-right tabular-nums text-muted-foreground text-[12px]">
                              <div>{r.latency_ms}ms</div>
                              {r.tps ? (
                                <div className="text-[10.5px]">{r.tps} tok/s</div>
                              ) : r.ttft_ms != null ? (
                                <div className="text-[10.5px]">TTFT {r.ttft_ms}ms</div>
                              ) : null}
                            </td>
                          </tr>

                          {isOpen && (
                            <tr className="bg-secondary/20">
                              <td colSpan={9} className="px-5 py-3.5">
                                <div className="space-y-3">
                                  {/* Metadata + Jump to Context */}
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                                    <div className="flex items-center gap-2 flex-wrap font-mono">
                                      <span>ID: {r.id}</span>
                                      <span>·</span>
                                      <span>Session: {r.session_id}</span>
                                      <span>·</span>
                                      <span>
                                        In {r.prompt_tokens} / Out {r.completion_tokens}
                                        {r.cache_read_tokens > 0
                                          ? ` / Cache ${r.cache_read_tokens}`
                                          : ""}
                                      </span>
                                      {r.ttft_ms != null && <span>· TTFT {r.ttft_ms}ms</span>}
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        className="h-7 text-[11.5px]"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleViewTrace(r.trace_id || r.id);
                                        }}
                                      >
                                        <GitBranch className="h-3 w-3" />
                                        {locale === "zh" ? "查看链路" : "View Trace"}
                                      </Button>
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        className="h-7 text-[11.5px]"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleInspectInContext(r);
                                        }}
                                      >
                                        <Layers className="h-3 w-3" />
                                        {locale === "zh" ? "在上下文中查看" : "Inspect in Context"}
                                        <ArrowUpRight className="h-3 w-3" />
                                      </Button>
                                    </div>
                                  </div>

                                  {/* Inline 7-part context mini-bar */}
                                  {r.prompt_breakdown && r.prompt_breakdown.parts.length > 0 && (
                                    <div className="rounded-lg border border-border bg-card p-2.5 space-y-1.5">
                                      <div className="flex items-center justify-between text-[11.5px]">
                                        <span className="font-medium text-foreground">
                                          {locale === "zh" ? "提示词上下文构成" : "Prompt context breakdown"}
                                        </span>
                                        <span className="text-muted-foreground tabular-nums font-mono">
                                          {fmtTokens(r.prompt_breakdown.tokens)} /{" "}
                                          {fmtTokens(r.prompt_breakdown.window)} ({fmtPct(fillRatio)})
                                        </span>
                                      </div>
                                      <div className="h-2.5 w-full rounded-full bg-secondary overflow-hidden flex">
                                        {PART_ORDER.map((kind) => {
                                          const p = r.prompt_breakdown?.parts.find((x) => x.kind === kind);
                                          if (!p || p.tokens <= 0) return null;
                                          const wPct =
                                            (p.tokens / Math.max(1, r.prompt_breakdown?.tokens || 1)) * 100;
                                          return (
                                            <div
                                              key={kind}
                                              style={{
                                                width: `${wPct}%`,
                                                backgroundColor: PART_META[kind].color,
                                              }}
                                              title={`${locale === "zh" ? PART_META[kind].zh : PART_META[kind].en}: ${fmtTokens(p.tokens)}`}
                                            />
                                          );
                                        })}
                                      </div>
                                      <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                                        {r.prompt_breakdown.parts.map((p) => (
                                          <span key={p.kind} className="inline-flex items-center gap-1">
                                            <span
                                              className="h-2 w-2 rounded-full"
                                              style={{ backgroundColor: PART_META[p.kind].color }}
                                            />
                                            {locale === "zh" ? PART_META[p.kind].zh : PART_META[p.kind].en}:{" "}
                                            <strong className="text-foreground font-mono">
                                              {fmtTokens(p.tokens)}
                                            </strong>
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {r.error_message && (
                                    <div className="rounded bg-[var(--status-red-soft)] px-2.5 py-1.5 text-[12px] text-[var(--status-red)]">
                                      {r.error_message}
                                    </div>
                                  )}

                                  {/* Failover Attempt Waterfall */}
                                  <div className="space-y-1">
                                    {r.attempts.map((a) => (
                                      <div
                                        key={a.id}
                                        className="flex items-center justify-between rounded-md border border-border bg-card px-3 py-1.5 text-[12px]"
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          {a.status === "succeeded" ? (
                                            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-green)] shrink-0" />
                                          ) : (
                                            <XCircle className="h-3.5 w-3.5 text-[var(--status-red)] shrink-0" />
                                          )}
                                          <span className="text-muted-foreground tabular-nums">
                                            #{a.attempt_index}
                                          </span>
                                          <span className="font-medium truncate">{a.provider_name}</span>
                                          <code className="font-mono text-[11.5px] text-muted-foreground">
                                            {a.provider_slug}/{a.model_id}
                                          </code>
                                          {a.error_message && (
                                            <span className="text-[11.5px] text-[var(--status-red)] truncate max-w-[340px]">
                                              — {a.error_message}
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-3 tabular-nums text-muted-foreground shrink-0">
                                          <span>HTTP {a.http_status}</span>
                                          <span>{a.latency_ms}ms</span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            {reqData && reqData.total > 0 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-[12px] text-muted-foreground">
                <span className="tabular-nums">
                  {locale === "zh"
                    ? `共 ${reqData.total} 条请求 · 第 ${page} / ${totalPages} 页`
                    : `${reqData.total} requests · Page ${page} of ${totalPages}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    {locale === "zh" ? "上一页" : "Prev"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    {locale === "zh" ? "下一页" : "Next"}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      ) : tab === "traces" ? (
        /* ==================== TAB 2: TRACES ==================== */
        <TraceWaterfallPanel
          data={tracesData}
          loading={tracesLoading}
          search={traceSearch}
          onSearchChange={setTraceSearch}
          statusFilter={traceStatusFilter}
          onStatusFilterChange={setTraceStatusFilter}
          selectedTraceId={selectedTraceId}
          onSelectTrace={setSelectedTraceId}
          selectedSpanId={selectedSpanId}
          onSelectSpan={(sid) => setSelectedSpanId(sid || null)}
          onInspectInContext={handleInspectTraceInContext}
          vendorLookup={vendorBySlug}
        />
      ) : (
        /* ==================== TAB 3: CONTEXT ==================== */
        <div className="space-y-4">
          {/* Context Health KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "活跃会话数" : "Active Sessions"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {ctxData?.total_sessions ?? 0}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "上下文健康度分布" : "Context Health"}
              </div>
              <div className="flex items-center gap-2 mt-1 text-[12.5px] font-medium tabular-nums">
                <span className="text-[var(--status-green)]">
                  ● {ctxData?.healthy_sessions ?? 0}
                </span>
                <span className="text-[var(--status-amber)]">
                  ● {ctxData?.filling_sessions ?? 0}
                </span>
                <span className="text-[var(--status-red)]">
                  ● {ctxData?.near_full_sessions ?? 0}
                </span>
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "平均窗口占用" : "Avg Window Fill"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {ctxData ? fmtPct(ctxData.avg_fill_ratio) : "0%"}
              </div>
            </Card>
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">
                {locale === "zh" ? "整体缓存命中率" : "Overall Cache Hit"}
              </div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">
                {ctxData?.overall_cache_hit_rate != null
                  ? fmtPct(ctxData.overall_cache_hit_rate)
                  : "—"}
              </div>
            </Card>
          </div>

          {/* Through Gateway: Agent Evaluation Cards */}
          {ctxData?.agents && ctxData.agents.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[12.5px] font-semibold uppercase tracking-wide text-foreground">
                    {locale === "zh" ? "经过网关的 Agent 评估" : "Through Gateway · Agent Evaluation"}
                  </div>
                  <p className="text-[12px] text-muted-foreground mt-0.5">
                    {locale === "zh"
                      ? "每个 Agent 的提示词里装了什么，由 Synapse 网关读取；评分和标签根据所选时间范围内的请求算出。"
                      : "What each agent's prompts hold, as Synapse Gateway read them; scores and tags are computed over the selected range."}
                  </p>
                </div>
                {selectedAgentFilter && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11.5px]"
                    onClick={() => setSelectedAgentFilter(null)}
                  >
                    {locale === "zh"
                      ? `已筛选: ${selectedAgentFilter} · 显示全部`
                      : `Filtered: ${selectedAgentFilter} · Show all`}
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-1 items-start gap-3.5 grid-flow-dense md:grid-cols-2 xl:grid-cols-3">
                {ctxData.agents.map((ag) => {
                  const isExpanded = expandedAgent === ag.agent;
                  return (
                    <AgentEvaluationCard
                      key={ag.agent}
                      evaluation={ag}
                      expanded={isExpanded}
                      onToggleExpand={() =>
                        setExpandedAgent((cur) => (cur === ag.agent ? null : ag.agent))
                      }
                      className={isExpanded ? "col-span-full" : undefined}
                      selected={selectedAgentFilter === ag.agent}
                      onSelect={() =>
                        setSelectedAgentFilter((cur) => (cur === ag.agent ? null : ag.agent))
                      }
                      onInspectLatest={() => {
                        setSelectedAgentFilter(ag.agent);
                        const sessId = ag.latest_session_id || "default";
                        setSelectedSessionKey(`${sessId}::${ag.agent}`);
                        if (ag.latest_request_id) {
                          setSelectedRequestId(ag.latest_request_id);
                        }
                        sessionDetailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Search Sessions */}
          <div ref={sessionDetailRef} className="relative max-w-[320px]">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={ctxSearch}
              onChange={(e) => setCtxSearch(e.target.value)}
              placeholder={
                locale === "zh" ? "按会话 ID、Agent、模型搜索..." : "Search session, agent, model..."
              }
              className="pl-8 h-8 text-[12.5px]"
            />
          </div>

          {!ctxData || visibleSessions.length === 0 ? (
            <Card className="p-10 text-center text-[13px] text-muted-foreground">
              {ctxLoading
                ? locale === "zh"
                  ? "正在分析会话上下文..."
                  : "Analyzing session context..."
                : locale === "zh"
                ? "当前时间范围内暂无会话上下文数据。通过网关发送带 X-Session-Id 的请求后，这里将展示色块图、400 格视图与增长曲线。"
                : "No session context data in this period yet. Send requests through the gateway to visualize context maps and turn growth."}
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left Session List */}
              <div className="lg:col-span-4 space-y-2 max-h-[680px] overflow-y-auto pr-0.5">
                {visibleSessions.map((s) => {
                  const key = `${s.session_id}::${s.agent_name}`;
                  const isSelected =
                    activeSession &&
                    `${activeSession.session_id}::${activeSession.agent_name}` === key;
                  const fillBarColor =
                    s.health === "near_full"
                      ? "bg-[var(--status-red)]"
                      : s.health === "filling"
                      ? "bg-[var(--status-amber)]"
                      : "bg-indigo-500";

                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setSelectedSessionKey(key);
                        setSelectedRequestId(s.latest_request_id);
                      }}
                      className={`w-full text-left rounded-xl p-3 transition-colors space-y-2 ${
                        isSelected
                          ? "bg-muted/70"
                          : "bg-muted/20 hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <VendorIcon
                            vendor={vendorBySlug(s.latest_provider_slug) || "openai"}
                            size={16}
                          />
                          <span className="text-[13px] font-semibold truncate">{s.agent_name}</span>
                        </div>
                        <Badge
                          variant={
                            s.health === "near_full"
                              ? "danger"
                              : s.health === "filling"
                              ? "warning"
                              : "success"
                          }
                          className="text-[10.5px] shrink-0"
                        >
                          {fmtPct(s.fill_ratio)}
                        </Badge>
                      </div>

                      <div className="flex items-center justify-between text-[11.5px] text-muted-foreground gap-2">
                        <code className="font-mono truncate">{s.session_id}</code>
                        <span className="shrink-0 tabular-nums">
                          {s.request_count} {locale === "zh" ? "次" : "req"}
                          {s.compacts && s.compacts > 0
                            ? locale === "zh"
                              ? ` · 压缩 ${s.compacts} 次`
                              : ` · ${s.compacts} compact`
                            : ""}
                        </span>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
                        <div
                          className={`h-full rounded-full ${fillBarColor}`}
                          style={{ width: `${Math.min(100, Math.max(3, Math.round(s.fill_ratio * 100)))}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                        <span className="font-mono truncate max-w-[160px]">{s.latest_model}</span>
                        <span>
                          {fmtTokens(s.latest_prompt_tokens)} / {fmtTokens(s.context_window)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right Context Map Card */}
              <div className="lg:col-span-8">
                {activeSession && (
                  <ContextMapCard
                    session={activeSession}
                    selectedRequestId={selectedRequestId}
                    onSelectRequest={(rid) => setSelectedRequestId(rid)}
                    onInspectTrace={handleViewTrace}
                    vendorLookup={vendorBySlug}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
