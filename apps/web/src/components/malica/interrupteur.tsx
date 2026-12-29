/** Un interrupteur de réglage : encre quand il est actif, papier sur son curseur. */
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
        actif ? "border-foreground bg-foreground" : "border-muted-foreground bg-card",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-[3px] h-[12px] w-[12px] rounded-full transition-[inset-inline-start]",
          actif ? "bg-background" : "bg-muted-foreground",
        )}
        style={{ insetInlineStart: actif ? "20px" : "3px" }}
      />
    </button>
  );
}
