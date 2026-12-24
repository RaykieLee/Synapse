import { useState } from "react";
import {
  Plus,
  Trash2,
  Copy,
  Check,
  Send,
  ShieldCheck,
  ArrowRight,
  KeyRound,
  Terminal,
  CheckCircle2,
  XCircle,
  Sparkles,
  Power,
  PowerOff,
} from "lucide-react";
import { api, type ApiKeyItem, type PlaygroundResult, type RouteGroup } from "@/modules/gateway/api/gateway";
import { useI18n } from "@/modules/gateway/lib/i18n";
import { PageHeader } from "@/modules/gateway/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import {
  listActionCellClass,
  listActionHeaderClass,
  ListRowActionMenu,
  ListRowActions,
} from "@/components/list-row-actions";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface GatewayPageProps {
  apiKeys: ApiKeyItem[];
  groups: RouteGroup[];
  dataPlaneUrl?: string;
  workspaces?: Array<{ id: string; name: string }>;
  onRefresh: () => Promise<void>;
}

export function GatewayPage({
  apiKeys,
  groups,
  dataPlaneUrl,
  workspaces = [],
  onRefresh,
}: GatewayPageProps) {
  const { locale, t, formatRelativeTime } = useI18n();
  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>("__tenant__");
  const [rateLimitRpm, setRateLimitRpm] = useState(60);
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Playground state
  const [pgModel, setPgModel] = useState(groups[0]?.slug || "failover-demo");
  const [pgMessage, setPgMessage] = useState(
    "请把部署报告发给 alice.wang@acme.io，并在周五前轮换密钥 sk-live-demo9876543210abcdef。"
  );
  const [pgSession, setPgSession] = useState("playground-sess-1");
  const [pgLoading, setPgLoading] = useState(false);
  const [pgResult, setPgResult] = useState<PlaygroundResult | null>(null);
  const [pgError, setPgError] = useState<string | null>(null);

  const gatewayBaseUrl = dataPlaneUrl || `${window.location.origin}/v1`;
  const workspaceNameMap = new Map(workspaces.map((ws) => [ws.id, ws.name]));

  function copyText(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  function toggleGroupSelection(slug: string) {
    setSelectedGroups((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]));
  }

  async function handleCreateKey() {
    setSaving(true);
    try {
      const res = await api.createKey({
        name: keyName.trim(),
        workspace_id: selectedWorkspaceId === "__tenant__" ? null : selectedWorkspaceId,
        allowed_groups: selectedGroups,
        rate_limit_rpm: Number(rateLimitRpm) || 60,
      });
      setCreatedRawKey(res.raw_key ?? null);
      setKeyName("");
      setSelectedWorkspaceId("__tenant__");
      setSelectedGroups([]);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleKey(k: ApiKeyItem, checked: boolean) {
    await api.updateKey(k.id, { enabled: checked });
    await onRefresh();
  }

  async function handleDeleteKey(k: ApiKeyItem) {
    if (!confirm(t("revokeKeyConfirm", { name: k.name }))) return;
    await api.deleteKey(k.id);
    await onRefresh();
  }

  async function runPlayground() {
    setPgLoading(true);
    setPgError(null);
    try {
      const res = await api.playgroundChat({
        model: pgModel,
        message: pgMessage,
        session_id: pgSession,
      });
      setPgResult(res);
      await onRefresh();
    } catch (err) {
      setPgError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setPgLoading(false);
    }
  }

  const curlSnippet = `curl ${gatewayBaseUrl}/chat/completions \\
  -H "Authorization: Bearer <SYNAPSE_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -H "X-Session-Id: dev-session-1" \\
  -d '{
    "model": "failover-demo",
    "messages": [{"role": "user", "content": "Email alice@acme.io with sk-test-1234567890abcdef"}]
  }'`;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("gatewayTitle")}
        description={t("gatewayDesc")}
        actions={
          <Button
            size="sm"
            onClick={() => {
              setCreatedRawKey(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            {t("newApiKey")}
          </Button>
        }
      />

      <Tabs defaultValue="playground">
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          <TabsTrigger value="playground" className="h-8">{t("tabPlayground")}</TabsTrigger>
          <TabsTrigger value="keys" className="h-8">{t("tabApiKeys", { n: apiKeys.length })}</TabsTrigger>
          <TabsTrigger value="connect" className="h-8">{t("tabClientSetup")}</TabsTrigger>
        </TabsList>

        {/* Live Playground */}
        <TabsContent value="playground" className="space-y-3">
          <Card className="p-4 space-y-3.5">
            <div className="grid items-end gap-3 @lg/gateway:grid-cols-2 @3xl/gateway:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
              <div className="space-y-1.5 min-w-0">
                <Label htmlFor="gateway-playground-model" className="text-xs text-muted-foreground">{t("targetModelLabel")}</Label>
                <Select value={pgModel} onValueChange={setPgModel}>
                  <SelectTrigger id="gateway-playground-model" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {groups.map((g) => (
                      <SelectItem key={g.slug} value={g.slug}>
                        {g.slug} ({g.strategy})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 min-w-0">
                <Label htmlFor="gateway-playground-session" className="text-xs text-muted-foreground">{t("sessionIdLabel")}</Label>
                <Input
                  id="gateway-playground-session"
                  value={pgSession}
                  onChange={(e) => setPgSession(e.target.value)}
                  className="w-full font-mono"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-auto min-h-8 justify-self-start whitespace-normal"
                disabled={!groups.some((group) => group.slug === "failover-demo")}
                onClick={() => {
                  setPgModel("failover-demo");
                  setPgMessage(
                    locale === "zh"
                      ? "请联系 ops@acme.io，检查服务器 10.0.14.22 上的密钥 sk-proj-998877665544332211（联系电话 13800138000）。"
                      : "Please email ops@acme.io and check key sk-proj-998877665544332211 on server 10.0.14.22 (phone 13800138000)."
                  );
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {t("loadFailoverDemo")}
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="gateway-playground-prompt">{t("promptLabel")}</Label>
              <Textarea
                id="gateway-playground-prompt"
                value={pgMessage}
                onChange={(e) => setPgMessage(e.target.value)}
                rows={3}
                placeholder={t("promptPlaceholder")}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] text-muted-foreground">{t("pipelineHint")}</span>
              <Button onClick={runPlayground} disabled={pgLoading || !pgMessage.trim()}>
                <Send className="h-3.5 w-3.5" />
                {pgLoading ? t("sending") : t("sendRequest")}
              </Button>
            </div>

            {pgError && (
              <div className="rounded-lg bg-[var(--status-red-soft)] px-3 py-2 text-[12.5px] text-[var(--status-red)]">
                {pgError}
              </div>
            )}
          </Card>

          {pgResult && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Restored Assistant Response */}
              <Card className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold">{t("clientResponseTitle")}</span>
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge variant="success" className="max-w-full whitespace-normal wrap-anywhere">
                      {pgResult.provider_slug}/{pgResult.model_id}
                    </Badge>
                    <Badge variant="outline" className="tabular-nums">
                      {pgResult.latency_ms}ms
                    </Badge>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                  {pgResult.response.choices?.[0]?.message?.content || "(empty)"}
                </div>

                {/* Route Trace */}
                <div className="pt-1 space-y-1.5">
                  <span className="text-[12px] font-medium text-muted-foreground">
                    {t("routeAttemptTrace", {
                      n: pgResult.attempts.length,
                      s: pgResult.attempts.length > 1 ? "s" : "",
                    })}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {pgResult.attempts.map((a, idx) => (
                      <div key={a.attempt_index} className="inline-flex items-center gap-1.5">
                        <div
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] ${
                            a.status === "succeeded"
                              ? "border-[var(--status-green)]/30 bg-[var(--status-green-soft)] text-[var(--status-green)]"
                              : "border-[var(--status-red)]/30 bg-[var(--status-red-soft)] text-[var(--status-red)]"
                          }`}
                        >
                          {a.status === "succeeded" ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span className="font-mono text-[11.5px]">
                            {a.provider_slug}/{a.model_id}
                          </span>
                          <span className="font-semibold tabular-nums">HTTP {a.http_status}</span>
                          <span className="opacity-75 tabular-nums">{a.latency_ms}ms</span>
                        </div>
                        {idx < pgResult.attempts.length - 1 && (
                          <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </Card>

              {/* Upstream Redacted Payload */}
              <Card className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold inline-flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-[var(--status-green)]" />
                    {t("sentUpstreamTitle")}
                  </span>
                  <Badge variant={pgResult.redaction_count > 0 ? "success" : "secondary"}>
                    {t("itemsMasked", {
                      n: pgResult.redaction_count,
                      s: pgResult.redaction_count === 1 ? "" : "s",
                    })}
                  </Badge>
                </div>
                <div className="rounded-lg border border-border bg-secondary/40 p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all">
                  {pgResult.redacted_messages.find((m) => m.role === "user")?.content || ""}
                </div>
                {pgResult.redaction_matches.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[12px] font-medium text-muted-foreground">{t("protectedSpans")}</span>
                    <div className="space-y-1">
                      {pgResult.redaction_matches.map((m, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between rounded-md bg-secondary/50 px-2.5 py-1 text-[11.5px]"
                        >
                          <span className="text-muted-foreground">{m.rule_name}</span>
                          <span className="font-mono">
                            <span className="text-muted-foreground">{m.original_preview}</span>
                            <span className="mx-1.5 opacity-50">→</span>
                            <span className="font-medium text-foreground">{m.placeholder}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            </div>
          )}
        </TabsContent>

        {/* API Keys */}
        <TabsContent value="keys">
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border bg-secondary/40 text-xs font-medium text-muted-foreground">
                    <th className="py-2.5 pl-4 pr-2">{locale === "zh" ? "名称" : "Name"}</th>
                    <th className="py-2.5 px-2">{locale === "zh" ? "Key 前缀" : "Key Prefix"}</th>
                    <th className="py-2.5 px-2">{locale === "zh" ? "允许路由组" : "Allowed Groups"}</th>
                    <th className="py-2.5 px-2 text-right">{locale === "zh" ? "限流" : "Rate Limit"}</th>
                    <th className="py-2.5 px-2 text-right">{locale === "zh" ? "调用 / Tokens" : "Calls / Tokens"}</th>
                    <th className="py-2.5 px-2 text-right">{locale === "zh" ? "最近使用" : "Last Used"}</th>
                    <th className={`sticky end-0 bg-card ps-2 py-2.5 @3xl/gateway:static ${listActionHeaderClass}`}>{locale === "zh" ? "操作" : "Actions"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-[12.5px]">
                  {apiKeys.map((k) => (
                    <tr key={k.id} className="group/row hover:bg-secondary/25 transition-colors">
                      <td className="py-2.5 pl-4 pr-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: k.enabled ? "var(--status-green)" : "var(--muted-foreground)" }}
                          />
                          <span className="font-semibold text-foreground">{k.name}</span>
                          <Badge variant={k.workspace_id ? "outline" : "secondary"} className="text-[10.5px]">
                            {k.workspace_id
                              ? (workspaceNameMap.get(k.workspace_id) || `${locale === "zh" ? "空间" : "WS"}:${k.workspace_id.slice(0, 6)}`)
                              : (locale === "zh" ? "租户共享" : "Tenant-wide")}
                          </Badge>
                        </div>
                      </td>
                      <td className="py-2.5 px-2">
                        <code className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 font-mono text-[11.5px] text-muted-foreground">
                          <KeyRound className="h-3 w-3" />
                          {k.key_prefix}••••••••
                        </code>
                      </td>
                      <td className="py-2.5 px-2">
                        <div className="flex items-center gap-1 flex-wrap">
                          {k.allowed_groups.length === 0 ? (
                            <Badge variant="secondary" className="text-[11px]">{t("allGroups")}</Badge>
                          ) : (
                            k.allowed_groups.map((g) => (
                              <Badge key={g} variant="outline" className="font-mono text-[11px]">
                                {g}
                              </Badge>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums font-mono text-[12px]">
                        {k.rate_limit_rpm} RPM
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-[12px] text-muted-foreground">
                        {k.total_requests} / {k.total_tokens.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[12px] text-muted-foreground whitespace-nowrap">
                        {formatRelativeTime(k.last_used_at)}
                      </td>
                      <td className={`sticky end-0 bg-card ps-2 py-2.5 @3xl/gateway:static ${listActionCellClass}`}>
                        <ListRowActions>
                          <ListRowActionMenu label={t("keyStatus", { name: k.name })}>
                            {!k.enabled && (
                              <DropdownMenuItem onClick={() => handleToggleKey(k, true)}>
                                <Power className="size-4" aria-hidden="true" />
                                {locale === "zh" ? "启用" : "Enable"}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            {k.enabled && (
                              <DropdownMenuItem
                                variant="destructive"
                                onClick={() => {
                                  if (!confirm(locale === "zh" ? `确定停用 API Key ${k.name}？` : `Disable API key ${k.name}?`)) return;
                                  void handleToggleKey(k, false);
                                }}
                              >
                                <PowerOff className="size-4" aria-hidden="true" />
                                {locale === "zh" ? "停用" : "Disable"}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem variant="destructive" onClick={() => handleDeleteKey(k)}>
                              <Trash2 className="size-4" aria-hidden="true" />
                              {t("revokeKey", { name: k.name })}
                            </DropdownMenuItem>
                          </ListRowActionMenu>
                        </ListRowActions>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </TabsContent>

        {/* Client Setup */}
        <TabsContent value="connect" className="space-y-3">
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-muted-foreground" />
                <span className="text-[13.5px] font-semibold">{t("endpointTitle")}</span>
              </div>
              <Button variant="outline" size="sm" onClick={() => copyText("base", gatewayBaseUrl)}>
                {copiedId === "base" ? <Check className="h-3.5 w-3.5 text-[var(--status-green)]" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "base" ? t("copied") : t("copyUrl")}
              </Button>
            </div>
            <code className="block rounded-lg border border-border bg-secondary/50 px-3 py-2 font-mono text-xs wrap-anywhere">
              {gatewayBaseUrl}
            </code>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[12.5px] font-medium text-muted-foreground">{t("quickTestCurl")}</span>
              <Button variant="ghost" size="sm" onClick={() => copyText("curl", curlSnippet)}>
                {copiedId === "curl" ? <Check className="h-3.5 w-3.5 text-[var(--status-green)]" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "curl" ? t("copied") : t("copy")}
              </Button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-border bg-secondary/50 p-3 font-mono text-[12px] leading-relaxed">
              {curlSnippet}
            </pre>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Create Key Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{createdRawKey ? t("apiKeyCreatedTitle") : t("createKeyTitle")}</DialogTitle>
            <DialogDescription>{createdRawKey ? t("apiKeyCreatedDesc") : t("createKeyDesc")}</DialogDescription>
          </DialogHeader>

          {createdRawKey ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Input value={createdRawKey} readOnly className="font-mono text-[12.5px]" />
                <Button variant="outline" onClick={() => copyText("rawkey", createdRawKey)}>
                  {copiedId === "rawkey" ? <Check className="h-4 w-4 text-[var(--status-green)]" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <DialogFooter>
                <Button onClick={() => setCreateOpen(false)}>{t("done")}</Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>{t("keyNameLabel")}</Label>
                <Input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="Claude Code / Laptop" />
              </div>
              <div className="space-y-1.5">
                <Label>{locale === "zh" ? "作用域归属（租户共享 / 绑定空间）" : "Scope (Tenant-wide / Workspace)"}</Label>
                <Select value={selectedWorkspaceId} onValueChange={setSelectedWorkspaceId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__tenant__">
                      {locale === "zh" ? "当前租户共享（不限定空间）" : "Tenant-wide (shared across workspaces)"}
                    </SelectItem>
                    {workspaces.map((ws) => (
                      <SelectItem key={ws.id} value={ws.id}>
                        {ws.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t("rateLimitLabel")}</Label>
                <Input
                  type="number"
                  min={1}
                  value={rateLimitRpm}
                  onChange={(e) => setRateLimitRpm(Number(e.target.value))}
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t("allowedGroupsLabel")}</Label>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {groups.map((g) => {
                    const active = selectedGroups.includes(g.slug);
                    return (
                      <button
                        key={g.slug}
                        type="button"
                        onClick={() => toggleGroupSelection(g.slug)}
                        className={`rounded-md border px-2.5 py-1 font-mono text-[12px] transition-colors ${
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-secondary/50 text-foreground hover:bg-secondary"
                        }`}
                      >
                        {g.slug}
                      </button>
                    );
                  })}
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateOpen(false)}>
                  {t("cancel")}
                </Button>
                <Button onClick={handleCreateKey} disabled={saving || !keyName.trim()}>
                  {saving ? t("creatingBtn") : t("createKeyBtn")}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
