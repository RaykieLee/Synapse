import { useState } from "react";
import { Plus, Trash2, Shield, ShieldAlert, FlaskConical, Database, Cpu, Eraser, Power, PowerOff } from "lucide-react";
import { api, type RedactionConfig, type RedactionRule, type RedactionTestResult } from "@/modules/gateway/api/gateway";
import { useI18n } from "@/modules/gateway/lib/i18n";
import { PageHeader } from "@/modules/gateway/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import {
  ListRowActionMenu,
  ListRowActions,
} from "@/components/list-row-actions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface MaskingPageProps {
  config: RedactionConfig | null;
  rules: RedactionRule[];
  onRefresh: () => Promise<void>;
}

const VALIDATOR_LABELS: Record<string, string> = {
  chinese_id: "GB11643",
  luhn: "Luhn",
  secret_value: "Entropy",
  not_placeholder_var: "No-Var",
};

export function MaskingPage({ config, rules, onRefresh }: MaskingPageProps) {
  const { locale, t } = useI18n();
  const zh = locale === "zh";
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<"secret" | "personal" | "network" | "crypto" | "custom">("custom");
  const [pattern, setPattern] = useState("");
  const [prefix, setPrefix] = useState("CUSTOM");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [catFilter, setCatFilter] = useState<string>("all");

  // Tier-2 external URL input
  const [prevSemanticUrl, setPrevSemanticUrl] = useState(config?.semantic_pii_url || "");
  const [semanticUrl, setSemanticUrl] = useState(config?.semantic_pii_url || "");
  const [savingUrl, setSavingUrl] = useState(false);

  const nextSemanticUrl = config?.semantic_pii_url || "";
  if (nextSemanticUrl !== prevSemanticUrl) {
    setPrevSemanticUrl(nextSemanticUrl);
    setSemanticUrl(nextSemanticUrl);
  }

  // Live sandbox
  const [sampleText, setSampleText] = useState(
    "客户姓名：张三，邮箱 alice.chen@company.com，手机 13912345678，身份证 11010519491231002X，数据库 postgres://admin:S3cr3tPass@10.0.12.8:5432/prod，密码：hunter2026，住址：北京市朝阳区建国路88号。"
  );
  const [sandboxSemantic, setSandboxSemantic] = useState(true);
  const [testResult, setTestResult] = useState<RedactionTestResult | null>(null);
  const [testing, setTesting] = useState(false);

  async function toggleConfig(patch: Partial<RedactionConfig>) {
    await api.updateMaskingConfig(patch);
    await onRefresh();
  }

  async function saveSemanticUrl() {
    setSavingUrl(true);
    try {
      await api.updateMaskingConfig({ semantic_pii_url: semanticUrl });
      await onRefresh();
    } finally {
      setSavingUrl(false);
    }
  }

  async function handleClearCache() {
    await api.clearMaskingCache();
    await onRefresh();
  }

  async function handleToggleRule(rule: RedactionRule, enabled: boolean) {
    await api.updateMaskingRule(rule.id, { enabled });
    await onRefresh();
  }

  async function handleDeleteRule(rule: RedactionRule) {
    if (!confirm(t("deleteRuleConfirm", { name: rule.name }))) return;
    await api.deleteMaskingRule(rule.id);
    await onRefresh();
  }

  async function handleCreateRule() {
    setSaving(true);
    setFormError(null);
    try {
      await api.createMaskingRule({
        name,
        category,
        pattern,
        placeholder_prefix: prefix,
        description,
      });
      setDialogOpen(false);
      setName("");
      setPattern("");
      setPrefix("CUSTOM");
      setDescription("");
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Invalid rule");
    } finally {
      setSaving(false);
    }
  }

  async function runSandboxTest() {
    setTesting(true);
    try {
      const res = await api.testMasking(sampleText, sandboxSemantic);
      setTestResult(res);
      await onRefresh();
    } finally {
      setTesting(false);
    }
  }

  const totalScans = (config?.cache_hits ?? 0) + (config?.cache_misses ?? 0);
  const hitRate = totalScans > 0 ? `${Math.round(((config?.cache_hits ?? 0) / totalScans) * 100)}%` : "—";

  const filteredRules = rules.filter((r) => {
    if (catFilter === "all") return true;
    if (catFilter === "personal") return ["personal", "email", "phone"].includes(r.category);
    if (catFilter === "network") return ["network", "ip"].includes(r.category);
    return r.category === catFilter;
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("maskingTitle")}
        description={t("maskingDesc")}
        actions={
          <Button size="sm" onClick={() => setDialogOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            {t("addRule")}
          </Button>
        }
      />

      {/* Master controls */}
      {config && (
        <Card className="p-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
            <div className="flex items-center justify-between gap-3 md:border-r md:border-border md:pr-4">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
                  <Shield className="h-4 w-4 text-[var(--status-green)]" />
                  {t("privacyMasking")}
                </div>
                <p className="text-[12px] text-muted-foreground">{t("privacyMaskingDesc")}</p>
              </div>
              <Switch checked={config.enabled} onCheckedChange={(v) => toggleConfig({ enabled: v })} />
            </div>

            <div className="flex items-center justify-between gap-3 md:border-r md:border-border md:pr-4">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
                  <ShieldAlert className="h-4 w-4 text-[var(--status-amber)]" />
                  {t("failClosedMode")}
                </div>
                <p className="text-[12px] text-muted-foreground">{t("failClosedDesc")}</p>
              </div>
              <Switch checked={config.fail_closed} onCheckedChange={(v) => toggleConfig({ fail_closed: v })} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-[13.5px] font-semibold tabular-nums">
                  {t("activeVaultEntries", { n: config.active_mappings })}
                </div>
                <p className="text-[12px] text-muted-foreground tabular-nums">
                  {t("vaultSubtitle", { ttl: config.ttl_seconds })}
                </p>
              </div>
              <Badge variant={config.enabled ? "success" : "secondary"}>
                {config.enabled ? t("protecting") : t("paused")}
              </Badge>
            </div>
          </div>
        </Card>
      )}

      {/* Multi-Turn Scan Cache + Tier-2 Semantic PII Config */}
      {config && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <Card className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-muted-foreground" />
                <span className="text-[13px] font-semibold">{t("scanCacheTitle")}</span>
              </div>
              <Button variant="outline" size="sm" onClick={handleClearCache}>
                <Eraser className="h-3.5 w-3.5" />
                {t("clearCache")}
              </Button>
            </div>
            <p className="text-[12px] text-muted-foreground">{t("scanCacheDesc")}</p>
            <div className="grid grid-cols-4 gap-2 pt-1">
              <div className="rounded-lg bg-secondary/50 px-2.5 py-1.5">
                <div className="text-[10.5px] text-muted-foreground">{t("cacheHits")}</div>
                <div className="text-[15px] font-semibold tabular-nums text-[var(--status-green)]">
                  {config.cache_hits}
                </div>
              </div>
              <div className="rounded-lg bg-secondary/50 px-2.5 py-1.5">
                <div className="text-[10.5px] text-muted-foreground">{t("cacheMisses")}</div>
                <div className="text-[15px] font-semibold tabular-nums">{config.cache_misses}</div>
              </div>
              <div className="rounded-lg bg-secondary/50 px-2.5 py-1.5">
                <div className="text-[10.5px] text-muted-foreground">{t("cacheHitRate")}</div>
                <div className="text-[15px] font-semibold tabular-nums">{hitRate}</div>
              </div>
              <div className="rounded-lg bg-secondary/50 px-2.5 py-1.5">
                <div className="text-[10.5px] text-muted-foreground">{t("rulesVersion")}</div>
                <div className="text-[12px] font-mono font-medium truncate mt-0.5">{config.rules_version || "—"}</div>
              </div>
            </div>
          </Card>

          <Card className="p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-muted-foreground" />
              <span className="text-[13px] font-semibold">{t("tier2Title")}</span>
            </div>
            <p className="text-[12px] text-muted-foreground">{t("tier2Desc")}</p>
            <div className="flex items-center gap-2 pt-1">
              <Input
                value={semanticUrl}
                onChange={(e) => setSemanticUrl(e.target.value)}
                placeholder={t("tier2UrlPlaceholder")}
                className="font-mono text-[12px]"
              />
              <Button variant="outline" size="sm" onClick={saveSemanticUrl} disabled={savingUrl}>
                {savingUrl ? t("saving") : t("saveUrl")}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Live Sandbox */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-muted-foreground" />
            <span className="text-[13.5px] font-semibold">{t("sandboxTitle")}</span>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground cursor-pointer">
              <Switch checked={sandboxSemantic} onCheckedChange={setSandboxSemantic} />
              {t("sandboxSemanticToggle")}
            </label>
            <Button size="sm" onClick={runSandboxTest} disabled={testing}>
              {testing ? t("testingBtn") : t("testMasking")}
            </Button>
          </div>
        </div>

        <Textarea
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          rows={2}
          className="font-mono text-[12.5px]"
        />

        {testResult && (
          <div className="space-y-2.5 pt-1">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-muted-foreground">{t("sentUpstreamTitle")}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={testResult.cache_hit ? "success" : "secondary"}>
                      {testResult.cache_hit ? t("cacheHitBadge") : t("cacheMissBadge")}
                    </Badge>
                    <Badge variant="success">{t("replacedCount", { n: testResult.redaction_count })}</Badge>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5 font-mono text-[12px] break-all">
                  {testResult.redacted}
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-muted-foreground">{t("returnedClientTitle")}</span>
                  <Badge variant="outline">{t("exactMatch")}</Badge>
                </div>
                <div className="rounded-lg border border-border bg-secondary/45 p-2.5 font-mono text-[12px] break-all">
                  {testResult.restored}
                </div>
              </div>
            </div>

            {testResult.matches.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {testResult.matches.map((m, idx) => (
                  <div
                    key={idx}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/40 px-2 py-0.5 text-[11.5px]"
                  >
                    <Badge variant={m.layer === "tier2_semantic" ? "warning" : "outline"} className="text-[10px] px-1.5 py-0">
                      {m.layer === "tier2_semantic" ? t("tier2Badge") : t("tier1Badge")}
                    </Badge>
                    <span className="text-muted-foreground">{m.rule_name}</span>
                    <code className="font-mono text-[11px]">{m.placeholder}</code>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Rules list with category filters */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap px-0.5">
          <h2 className="text-[13px] font-semibold text-muted-foreground">
            {t("detectionRules", { n: filteredRules.length })}
          </h2>
          <div className="flex items-center gap-1 flex-wrap">
            {[
              { id: "all", label: t("catAll") },
              { id: "secret", label: t("catSecret") },
              { id: "personal", label: t("catPersonal") },
              { id: "network", label: t("catNetwork") },
              { id: "crypto", label: t("catCrypto") },
              { id: "custom", label: t("catCustom") },
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCatFilter(c.id)}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  catFilter === c.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary/70 text-muted-foreground hover:text-foreground"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRules.map((r) => (
          <Card key={r.id} className="group/row p-3.5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[13.5px] font-semibold">{r.name}</span>
                  <Badge variant="outline">{r.category}</Badge>
                  <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    __SYNAPSE_{r.placeholder_prefix}_&lt;hmac&gt;__
                  </code>
                  {r.validator && (
                    <Badge variant="success" className="text-[10.5px]">
                      {VALIDATOR_LABELS[r.validator] || r.validator}
                    </Badge>
                  )}
                  {r.is_builtin && <Badge variant="secondary">{t("builtinBadge")}</Badge>}
                </div>
                {r.description && <p className="text-[12px] text-muted-foreground">{r.description}</p>}
                <code className="block truncate rounded bg-secondary/50 px-2 py-1 font-mono text-[11.5px] text-foreground/80">
                  {r.pattern}
                </code>
              </div>

              <div className="flex shrink-0 items-center justify-end">
                <ListRowActions>
                  <ListRowActionMenu label={zh ? `规则操作：${r.name}` : `Rule actions: ${r.name}`}>
                    {!r.enabled && (
                      <DropdownMenuItem onClick={() => handleToggleRule(r, true)}>
                        <Power className="size-4" aria-hidden="true" />
                        {zh ? "启用" : "Enable"}
                      </DropdownMenuItem>
                    )}
                    {(r.enabled || !r.is_builtin) && <DropdownMenuSeparator />}
                    {r.enabled && (
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                          if (!confirm(zh ? `确定停用规则“${r.name}”吗？` : `Disable rule "${r.name}"?`)) return;
                          void handleToggleRule(r, false);
                        }}
                      >
                        <PowerOff className="size-4" aria-hidden="true" />
                        {zh ? "停用" : "Disable"}
                      </DropdownMenuItem>
                    )}
                    {!r.is_builtin && (
                      <DropdownMenuItem variant="destructive" onClick={() => handleDeleteRule(r)}>
                        <Trash2 className="size-4" aria-hidden="true" />
                        {zh ? "删除" : "Delete"}
                      </DropdownMenuItem>
                    )}
                  </ListRowActionMenu>
                </ListRowActions>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Add custom rule dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("addRuleTitle")}</DialogTitle>
            <DialogDescription>{t("addRuleDesc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>{t("ruleNameLabel")}</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Internal Order ID" />
              </div>
              <div className="space-y-1.5">
                <Label>{t("categoryLabel")}</Label>
                <Select value={category} onValueChange={(v) => setCategory(v as typeof category)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="custom">{t("catCustom")}</SelectItem>
                    <SelectItem value="secret">{t("catSecret")}</SelectItem>
                    <SelectItem value="personal">{t("catPersonal")}</SelectItem>
                    <SelectItem value="network">{t("catNetwork")}</SelectItem>
                    <SelectItem value="crypto">{t("catCrypto")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1.5">
                <Label>{t("regexPatternLabel")}</Label>
                <Input
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  placeholder="ORD-[0-9]{6,10}"
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t("placeholderPrefixLabel")}</Label>
                <Input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="ORDER_ID" className="font-mono" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>{t("description")}</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("optionalDesc")} />
            </div>
            {formError && <p className="text-[12.5px] text-destructive">{formError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={handleCreateRule} disabled={saving || !name || !pattern}>
              {saving ? t("saving") : t("addRule")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
