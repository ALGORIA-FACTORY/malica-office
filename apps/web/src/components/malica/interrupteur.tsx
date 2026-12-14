/** Un interrupteur de réglage : encre quand il est actif, l'accent rare sur son curseur. */
import { cn } from "@/lib/utils";

export function Interrupteur({
  actif,
  label,
  onChange,
}: {
  actif: boolean;
  label: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={actif}
      aria-label={label}
      onClick={() => onChange(!actif)}
      className={cn(
        "relative h-[20px] w-[36px] border transition-colors",
        actif ? "border-foreground bg-foreground" : "border-border bg-card",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-[3px] h-[12px] w-[12px] transition-[inset-inline-start]",
          actif ? "bg-marigold" : "bg-border",
        )}
        style={{ insetInlineStart: actif ? "20px" : "3px" }}
      />
    </button>
  );
}
