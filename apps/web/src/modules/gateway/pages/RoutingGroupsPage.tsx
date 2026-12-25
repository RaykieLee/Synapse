import { useState } from "react";
import { Plus, Trash2, ArrowRight, Pencil, Copy, Check, ArrowUp, ArrowDown, Power, PowerOff } from "lucide-react";
import { api, type Provider, type RouteGroup, type RouteGroupMember } from "@/modules/gateway/api/gateway";
import { useI18n } from "@/modules/gateway/lib/i18n";
import { VendorIcon } from "@/modules/gateway/components/VendorIcon";
import { RelaySquadStage } from "@/modules/gateway/components/RelaySquadStage";
import { PageHeader } from "@/modules/gateway/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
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

interface RoutingGroupsPageProps {
  groups: RouteGroup[];
  providers: Provider[];
  onRefresh: () => Promise<void>;
}

export function RoutingGroupsPage({ groups, providers, onRefresh }: RoutingGroupsPageProps) {
  const { locale, t } = useI18n();
  const zh = locale === "zh";
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<RouteGroup | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [strategy, setStrategy] = useState<"priority" | "weighted" | "round_robin">("priority");
  const [semanticPii, setSemanticPii] = useState(false);
  const [members, setMembers] = useState<RouteGroupMember[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const strategyLabel = (s: string) => {
    if (s === "priority") return t("strategyPriority");
    if (s === "weighted") return t("strategyWeighted");
    if (s === "round_robin") return t("strategyRoundRobin");
    return s;
  };

  function openCreate() {
    setEditing(null);
    setName("");
    setSlug("");
    setDescription("");
    setStrategy("priority");
    setSemanticPii(false);
    const firstP = providers[0];
    setMembers(
      firstP
        ? [{ provider_id: firstP.id, model_id: firstP.models[0] || "gpt-6-luna", weight: 100, position: 0, enabled: true }]
        : []
    );
    setFormError(null);
    setDialogOpen(true);
  }

  function openEdit(g: RouteGroup) {
    setEditing(g);
    setName(g.name);
    setSlug(g.slug);
    setDescription(g.description);
    setStrategy(g.strategy);
    setSemanticPii(Boolean(g.semantic_pii_enabled));
    setMembers(
      g.members.map((m, idx) => ({
        provider_id: m.provider_id,
        model_id: m.model_id,
        weight: m.weight,
        position: idx,
        enabled: m.enabled,
      }))
    );
    setFormError(null);
    setDialogOpen(true);
  }

  function addMemberRow() {
    const p = providers[0];
    if (!p) return;
    setMembers((prev) => [
      ...prev,
      { provider_id: p.id, model_id: p.models[0] || "gpt-6-luna", weight: 100, position: prev.length, enabled: true },
    ]);
  }

  function updateMember(idx: number, patch: Partial<RouteGroupMember>) {
    setMembers((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  }

  function moveMember(idx: number, delta: number) {
    setMembers((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy.map((m, i) => ({ ...m, position: i }));
    });
  }

  function removeMember(idx: number) {
    setMembers((prev) => prev.filter((_, i) => i !== idx).map((m, i) => ({ ...m, position: i })));
  }

  async function handleSave() {
    setSaving(true);
    setFormError(null);
    try {
      const payloadMembers = members.map((m, idx) => ({
        provider_id: m.provider_id,
        model_id: m.model_id,
        weight: m.weight,
        position: idx,
        enabled: m.enabled,
      }));
      if (editing) {
        await api.updateGroup(editing.id, {
          name,
          description,
          strategy,
          semantic_pii_enabled: semanticPii,
          members: payloadMembers,
        });
      } else {
        await api.createGroup({
          name,
          slug: slug.toLowerCase().replace(/[^a-z0-9_-]/g, "-"),
          description,
          strategy,
          enabled: true,
          semantic_pii_enabled: semanticPii,
          members: payloadMembers,
        });
      }
      setDialogOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save route group");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(g: RouteGroup, checked: boolean) {
    await api.updateGroup(g.id, { enabled: checked });
    await onRefresh();
  }

  async function handleDelete(g: RouteGroup) {
    if (!confirm(t("deleteGroupConfirm", { name: g.name }))) return;
    await api.deleteGroup(g.id);
    await onRefresh();
  }

  function copySlug(s: string) {
    navigator.clipboard.writeText(s);
    setCopiedSlug(s);
    setTimeout(() => setCopiedSlug(null), 1500);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("groupsTitle")}
        description={t("groupsDesc")}
        actions={
          <Button size="sm" onClick={openCreate} disabled={providers.length === 0}>
            <Plus className="h-3.5 w-3.5" />
            {t("newGroup")}
          </Button>
        }
      />

      <div className="space-y-2.5">
        {groups.map((g) => (
          <Card key={g.id} className="group/row p-4">
            <div className="flex flex-col gap-3 @xl/gateway:flex-row @xl/gateway:items-start @xl/gateway:justify-between">
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: g.enabled ? "var(--status-green)" : "var(--muted-foreground)" }}
                  />
                  <span className="text-sm font-semibold wrap-anywhere">{g.name}</span>
                  <button
                    type="button"
                    onClick={() => copySlug(g.slug)}
                    className="inline-flex max-w-full items-center gap-1 rounded bg-secondary px-2 py-0.5 text-start font-mono text-xs text-foreground/85 transition-colors hover:bg-secondary/70"
                    title={t("copyModelSlug")}
                  >
                    <span className="wrap-anywhere">{g.slug}</span>
                    {copiedSlug === g.slug ? <Check className="h-3 w-3 text-[var(--status-green)]" /> : <Copy className="h-3 w-3 opacity-60" />}
                  </button>
                  <Badge variant="outline">{strategyLabel(g.strategy)}</Badge>
                  {g.semantic_pii_enabled && <Badge variant="warning">{t("semanticPiiBadge")}</Badge>}
                </div>

                {g.description && <p className="text-[12.5px] text-muted-foreground">{g.description}</p>}

                {/* Visual ordered candidate chain */}
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {g.members.map((m, idx) => {
                    const prov = providers.find((p) => p.id === m.provider_id);
                    return (
                      <div key={`${m.provider_id}-${m.model_id}-${idx}`} className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                        <div
                          className={`inline-flex min-w-0 flex-wrap items-center gap-1.5 rounded-lg border border-border bg-secondary/50 px-2 py-1 text-xs ${
                            !m.enabled ? "opacity-50 line-through" : ""
                          }`}
                        >
                          <span className="text-[10.5px] font-semibold text-muted-foreground tabular-nums">
                            #{idx + 1}
                          </span>
                          <VendorIcon vendor={prov?.vendor} slug={prov?.slug || m.provider_slug} modelId={m.model_id} size={14} />
                          <span className="font-medium wrap-anywhere">{m.provider_slug || m.provider_name}</span>
                          <span className="text-muted-foreground">/</span>
                          <span className="font-mono text-xs wrap-anywhere">{m.model_id}</span>
                          {g.strategy === "weighted" && (
                            <span className="ml-1 rounded bg-card px-1 text-[10.5px] text-muted-foreground tabular-nums">
                              w:{m.weight}
                            </span>
                          )}
                        </div>
                        {idx < g.members.length - 1 && (
                          <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/70 shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-end">
                <ListRowActions>
                  <ListRowActionMenu label={t("groupStatus", { name: g.name })}>
                    {!g.enabled && (
                      <DropdownMenuItem onClick={() => handleToggle(g, true)}>
                        <Power className="size-4" aria-hidden="true" />
                        {zh ? "启用" : "Enable"}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onClick={() => openEdit(g)}>
                      <Pencil className="size-4" aria-hidden="true" />
                      {zh ? "编辑" : "Edit"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {g.enabled && (
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                          if (!confirm(zh ? `确定停用路由组“${g.name}”吗？` : `Disable route group "${g.name}"?`)) return;
                          void handleToggle(g, false);
                        }}
                      >
                        <PowerOff className="size-4" aria-hidden="true" />
                        {zh ? "停用" : "Disable"}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem variant="destructive" onClick={() => handleDelete(g)}>
                      <Trash2 className="size-4" aria-hidden="true" />
                      {zh ? "删除" : "Delete"}
                    </DropdownMenuItem>
                  </ListRowActionMenu>
                </ListRowActions>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="@container/route-editor sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editing ? t("editGroup", { name: editing.name }) : t("newGroup")}</DialogTitle>
            <DialogDescription>
              {t("groupDialogDescPrefix")} <code className="font-mono">model</code> {t("groupDialogDescSuffix")}
            </DialogDescription>
          </DialogHeader>

          {/* Q-Version Chibi Relay Squad Stage */}
          <RelaySquadStage strategy={strategy} members={members} providers={providers} />

          <div className="grid gap-3 @md/route-editor:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("groupName")}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Coding Default" />
            </div>
            <div className="space-y-1.5">
              <Label>{t("groupSlug")}</Label>
              <Input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                disabled={Boolean(editing)}
                placeholder="coding-default"
                className="font-mono"
              />
            </div>
          </div>

          <div className="grid gap-3 @md/route-editor:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("routingStrategy")}</Label>
              <Select value={strategy} onValueChange={(v) => setStrategy(v as typeof strategy)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="priority">{t("strategyPriorityDesc")}</SelectItem>
                  <SelectItem value="weighted">{t("strategyWeightedDesc")}</SelectItem>
                  <SelectItem value="round_robin">{t("strategyRoundRobin")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("description")}</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("optionalNote")} />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/35 px-3 py-2">
            <div className="space-y-0.5">
              <div className="text-[12.5px] font-medium">{t("semanticPiiGroupLabel")}</div>
              <div className="text-[11.5px] text-muted-foreground">{t("semanticPiiGroupHint")}</div>
            </div>
            <Switch checked={semanticPii} onCheckedChange={setSemanticPii} />
          </div>

          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>{t("upstreamCandidates", { n: members.length })}</Label>
              <Button type="button" variant="outline" size="sm" onClick={addMemberRow}>
                <Plus className="h-3.5 w-3.5" /> {t("addCandidate")}
              </Button>
            </div>

            <div className="space-y-2">
              {members.map((m, idx) => {
                const prov = providers.find((p) => p.id === m.provider_id);
                return (
                  <div
                    key={idx}
                    className={`group/row grid grid-cols-2 items-center gap-2 rounded-lg border border-border bg-secondary/35 px-2 py-2 ${
                      strategy === "weighted"
                        ? "@xl/route-editor:grid-cols-[auto_minmax(0,1.25fr)_minmax(0,1fr)_4.5rem_auto]"
                        : "@xl/route-editor:grid-cols-[auto_minmax(0,1.25fr)_minmax(0,1fr)_auto]"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground tabular-nums">
                      <span>{idx + 1}</span>
                      <VendorIcon vendor={prov?.vendor} slug={prov?.slug} modelId={m.model_id} size={16} />
                    </div>
                    <Select
                      value={String(m.provider_id)}
                      onValueChange={(val) => {
                        const pid = val;
                        const nextP = providers.find((p) => p.id === pid);
                        updateMember(idx, {
                          provider_id: pid,
                          model_id: nextP?.models[0] || m.model_id,
                        });
                      }}
                    >
                      <SelectTrigger
                        aria-label={t("candidateProvider", { n: idx + 1 })}
                        className="col-span-2 h-8 w-full min-w-0 @xl/route-editor:col-span-1"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {providers.map((p) => (
                          <SelectItem key={p.id} value={String(p.id)}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Input
                      aria-label={t("candidateModel", { n: idx + 1 })}
                      value={m.model_id}
                      onChange={(e) => updateMember(idx, { model_id: e.target.value })}
                      placeholder={prov?.models[0] || "model-id"}
                      className={strategy === "weighted"
                        ? "h-8 w-full font-mono text-sm"
                        : "col-span-2 h-8 w-full font-mono text-sm @xl/route-editor:col-span-1"}
                    />

                    {strategy === "weighted" && (
                      <Input
                        aria-label={t("candidateWeight", { n: idx + 1 })}
                        type="number"
                        min={1}
                        max={1000}
                        value={m.weight}
                        onChange={(e) => updateMember(idx, { weight: Number(e.target.value) || 100 })}
                        className="w-full h-8 font-mono tabular-nums text-[12.5px]"
                      />
                    )}

                    <ListRowActions className="col-start-2 row-start-1 @xl/route-editor:col-start-auto @xl/route-editor:row-auto">
                      <ListRowActionMenu label={t("removeCandidate", { n: idx + 1 })}>
                        <DropdownMenuItem
                          disabled={idx === 0}
                          onClick={() => moveMember(idx, -1)}
                        >
                          <ArrowUp className="size-4" aria-hidden="true" />
                          {t("moveCandidateUp", { n: idx + 1 })}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={idx === members.length - 1}
                          onClick={() => moveMember(idx, 1)}
                        >
                          <ArrowDown className="size-4" aria-hidden="true" />
                          {t("moveCandidateDown", { n: idx + 1 })}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => {
                            if (!confirm(zh ? `确定从路由组移除候选 ${idx + 1} 吗？` : `Remove candidate ${idx + 1} from this route group?`)) return;
                            removeMember(idx);
                          }}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                          {t("removeCandidate", { n: idx + 1 })}
                        </DropdownMenuItem>
                      </ListRowActionMenu>
                    </ListRowActions>
                  </div>
                );
              })}
            </div>
          </div>

          {formError && <p className="text-[12.5px] text-destructive">{formError}</p>}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={handleSave} disabled={saving || !name || !slug || members.length === 0}>
              {saving ? t("saving") : editing ? t("saveChanges") : t("createGroup")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
