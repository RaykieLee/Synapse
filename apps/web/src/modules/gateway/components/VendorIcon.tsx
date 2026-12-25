import { Cpu } from "lucide-react";
import { getVendorPreset, inferVendorId } from "@/modules/gateway/lib/vendors";
import { cn } from "@/lib/utils";

// Eagerly inline all local LobeHub SVGs directly into the JS bundle (0 HTTP requests, instant render!)
const rawVendorSvgs = import.meta.glob("../assets/vendor-icons/*.svg", {
  query: "?raw",
  eager: true,
  import: "default",
}) as Record<string, string>;

const svgByFilename: Record<string, string> = {};
for (const [path, raw] of Object.entries(rawVendorSvgs)) {
  const filename = path.split("/").pop();
  if (filename) {
    svgByFilename[filename] = raw;
  }
}

interface VendorIconProps {
  vendor?: string;
  slug?: string;
  modelId?: string;
  size?: number;
  className?: string;
}

export function VendorIcon({ vendor, slug, modelId, size = 18, className }: VendorIconProps) {
  const vid = inferVendorId(vendor, slug, modelId);
  const preset = getVendorPreset(vid);
  const filename = preset?.icon ? preset.icon.split("/").pop() : undefined;
  const svgMarkup = filename ? svgByFilename[filename] : undefined;

  if (!svgMarkup) {
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center rounded-md bg-secondary text-muted-foreground shrink-0",
          className
        )}
        style={{ width: size, height: size }}
      >
        <Cpu style={{ width: size * 0.68, height: size * 0.68 }} />
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center justify-center shrink-0 leading-none select-none text-foreground [&>svg]:h-full [&>svg]:w-full",
        className
      )}
      style={{ width: size, height: size, fontSize: size }}
      aria-label={preset?.label || vid}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}
