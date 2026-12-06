import { type ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
}

/**
 * Unified top page header used across all 6 console pages so titles, subtitles,
 * and right-aligned action buttons share an identical height & baseline with zero jump.
 */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
      <div className="min-w-0 flex-1">
        <h1 className="text-[18.5px] font-semibold tracking-tight leading-snug text-foreground">
          {title}
        </h1>
        {description && (
          <p className="text-[12.5px] text-muted-foreground mt-0.5 leading-relaxed truncate">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}
