import { ArrowRight, Repeat, Scale, Zap } from "lucide-react";
import { type Provider, type RouteGroupMember } from "@/modules/gateway/api/gateway";
import { resolveChibiAvatar } from "@/modules/gateway/lib/vendors";
import { useI18n } from "@/modules/gateway/lib/i18n";
import { VendorIcon } from "@/modules/gateway/components/VendorIcon";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface RelaySquadStageProps {
  strategy: "priority" | "weighted" | "round_robin";
  members: RouteGroupMember[];
  providers: Provider[];
}

export function RelaySquadStage({ strategy, members, providers }: RelaySquadStageProps) {
  const { locale, t } = useI18n();

  if (members.length === 0) {
    return null;
  }

  // Pre-compute each member's live status so we can identify the true active runner
  const states = members.map((m) => {
    const prov = providers.find((p) => p.id === m.provider_id);
    const isSimError = Boolean(prov?.extra_config?.simulate_error);
    const isCooldown = Boolean(prov?.in_cooldown) || isSimError;
    const isDisabled = !m.enabled || (prov ? !prov.enabled : false);
    const isResting = isDisabled || isCooldown;
    return { prov, isCooldown, isDisabled, isResting };
  });

  const activeCount = states.filter((s) => !s.isResting).length;
  const cooldownCount = states.filter((s) => s.isCooldown && !s.isDisabled).length;
  const disabledCount = states.filter((s) => s.isDisabled).length;
  const firstActiveIdx = states.findIndex((s) => !s.isResting);
  const totalWeight = members.reduce(
    (acc, m, i) => acc + (!states[i].isResting ? Math.max(1, m.weight) : 0),
    0
  );

  return (
    <div className="min-w-0 rounded-2xl border border-border bg-gradient-to-b from-secondary/35 via-secondary/20 to-secondary/35 p-4 space-y-3">
      {/* Stage Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold tracking-tight">
            {locale === "zh" ? "路由接力小队" : "Relay Squad"}
          </span>
          <Badge variant="outline" className="text-[10.5px] bg-card/80">
            {strategy === "priority"
              ? t("strategyPriority")
              : strategy === "weighted"
              ? t("strategyWeighted")
              : t("strategyRoundRobin")}
          </Badge>
        </div>

        {/* Live Squad Status Summary */}
        <div className="flex items-center gap-2.5 text-[11.5px] text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-green)]" />
            {locale === "zh" ? `${activeCount} 在岗` : `${activeCount} active`}
          </span>
          {cooldownCount > 0 && (
            <span className="inline-flex items-center gap-1.5 text-[var(--status-amber)] font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-amber)]" />
              {locale === "zh" ? `${cooldownCount} 冷却` : `${cooldownCount} cooldown`}
            </span>
          )}
          {disabledCount > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/50" />
              {locale === "zh" ? `${disabledCount} 停用` : `${disabledCount} off`}
            </span>
          )}
        </div>
      </div>

      {/* Relay Track & Character Cards */}
      <div
        className={cn(
          "flex items-stretch gap-1.5 overflow-x-auto pb-1",
          members.length <= 4 && "justify-between"
        )}
      >
        {members.map((m, idx) => {
          const { prov, isCooldown, isDisabled, isResting } = states[idx];
          const isActiveRunner =
            strategy === "priority" && !isResting && idx === firstActiveIdx;
          const isFallbackTakeover = isActiveRunner && idx > 0;

          const { primarySrc, fallbackSrc } = resolveChibiAvatar(
            m.model_id,
            prov?.vendor,
            prov?.slug,
            isResting
          );

          const roleLabel = isDisabled
            ? locale === "zh"
              ? "已停用"
              : "Disabled"
            : isCooldown
            ? locale === "zh"
              ? "冷却回血中"
              : "Cooldown"
            : strategy === "weighted"
            ? `${totalWeight > 0 ? Math.round((Math.max(1, m.weight) / totalWeight) * 100) : 0}% ${locale === "zh" ? "权重" : "Weight"}`
            : strategy === "round_robin"
            ? `#${idx + 1} ${locale === "zh" ? "轮询" : "Turn"}`
            : isFallbackTakeover
            ? locale === "zh"
              ? `#${idx + 1} 顶班主力`
              : `#${idx + 1} Active Lead`
            : isActiveRunner
            ? locale === "zh"
              ? "#1 主力冲刺"
              : "#1 Primary"
            : idx === 1
            ? locale === "zh"
              ? "#2 接力备选"
              : "#2 Backup"
            : `#${idx + 1} ${locale === "zh" ? "兜底" : "Fallback"}`;

          const roleVariant = isDisabled
            ? "secondary"
            : isCooldown
            ? "warning"
            : isActiveRunner
            ? "success"
            : "outline";

          const nextIsFailover = idx < members.length - 1 && isResting && !states[idx + 1]?.isResting;

          return (
            <div
              key={`${m.provider_id}-${m.model_id}-${idx}`}
              className={cn(
                "flex items-center gap-1.5",
                members.length <= 4 ? "flex-1 min-w-0" : "shrink-0"
              )}
            >
              <div
                className={cn(
                  "relative flex-1 min-w-[152px] rounded-2xl border px-3 pt-2.5 pb-3 flex flex-col items-center text-center transition-all duration-200",
                  isActiveRunner &&
                    "bg-card border-[var(--status-green)]/45 shadow-[0_6px_20px_-10px_rgba(16,185,129,0.45)] ring-1 ring-[var(--status-green)]/15",
                  !isActiveRunner &&
                    !isCooldown &&
                    !isDisabled &&
                    "bg-card/90 border-border/80 hover:border-border",
                  isCooldown &&
                    !isDisabled &&
                    "bg-[var(--status-amber-soft)]/45 border-dashed border-[var(--status-amber)]/50",
                  isDisabled && "bg-card/50 border-border/60 opacity-55 grayscale"
                )}
              >
                {/* Top Row: Role Pill + Vendor Icon Badge */}
                <div className="w-full flex items-center justify-between gap-1 mb-1">
                  <Badge variant={roleVariant} className="text-[10.5px] px-2 py-0.5 font-medium gap-1">
                    {isActiveRunner && <Zap className="h-2.5 w-2.5 fill-current" />}
                    {roleLabel}
                  </Badge>
                  <div
                    className="h-6 w-6 rounded-full bg-card border border-border/80 shadow-xs flex items-center justify-center shrink-0"
                    title={prov?.name || m.provider_slug}
                  >
                    <VendorIcon vendor={prov?.vendor} slug={prov?.slug} modelId={m.model_id} size={14} />
                  </div>
                </div>

                {/* Open Stage Character Illustration (no inner box border!) */}
                <div className="relative h-[116px] w-[116px] flex items-center justify-center my-0.5">
                  {/* Subtle stage ground glow under shoes */}
                  <div
                    className={cn(
                      "absolute bottom-1.5 h-3 w-20 rounded-full blur-[4px] transition-opacity",
                      isActiveRunner
                        ? "bg-emerald-500/20"
                        : isCooldown
                        ? "bg-amber-500/18"
                        : "bg-foreground/10"
                    )}
                  />
                  <img
                    src={primarySrc}
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallbackUsed) {
                        img.dataset.fallbackUsed = "1";
                        img.src = fallbackSrc;
                      }
                    }}
                    alt={m.model_id}
                    className={cn(
                      "relative h-full w-full object-contain transition-transform duration-300 dark:rounded-xl",
                      "mix-blend-multiply dark:mix-blend-normal",
                      isActiveRunner && "scale-[1.06]"
                    )}
                  />
                </div>

                {/* Model & Provider Caption */}
                <div className="mt-1.5 w-full min-w-0 space-y-0.5">
                  <div
                    className="font-mono text-[12px] font-semibold tracking-tight truncate text-foreground"
                    title={m.model_id}
                  >
                    {m.model_id}
                  </div>
                  <div
                    className="text-[11px] text-muted-foreground truncate"
                    title={prov?.name || m.provider_slug}
                  >
                    {prov?.name || m.provider_slug}
                  </div>
                </div>
              </div>

              {/* Relay Connector Track between members */}
              {idx < members.length - 1 && (
                <div className="flex items-center shrink-0 px-0.5">
                  <div
                    className={cn(
                      "h-6 w-6 rounded-full border flex items-center justify-center transition-colors",
                      nextIsFailover
                        ? "border-[var(--status-amber)]/50 bg-[var(--status-amber-soft)] text-[var(--status-amber)]"
                        : "border-border bg-card/90 text-muted-foreground"
                    )}
                    title={
                      nextIsFailover
                        ? locale === "zh"
                          ? "上游冷却中，自动故障转移交棒"
                          : "Auto-failover handoff"
                        : undefined
                    }
                  >
                    {strategy === "round_robin" ? (
                      <Repeat className="h-3 w-3" />
                    ) : strategy === "weighted" ? (
                      <Scale className="h-3 w-3" />
                    ) : (
                      <ArrowRight className="h-3.5 w-3.5" />
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
