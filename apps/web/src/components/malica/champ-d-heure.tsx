/**
 * Un champ d'heure, toujours lu sur 24 heures.
 *
 * Le champ natif suit la langue du navigateur, pas celle de l'application : « 07:00 AM » dans un
 * écran français. Même dessin que `champ-de-date.tsx` : l'heure se montre écrite, le sélecteur
 * natif reste dessous, transparent, et c'est lui qu'on touche. En saisie, il redevient visible.
 */
import { cn } from "@/lib/utils";

export function ChampDHeure({
  valeur,
  etiquette,
  obligatoire = false,
  onChange,
  className,
}: {
  /** L'heure, `HH:MM` ; vide : rien n'est choisi. */
  valeur: string;
  /** Le nom du champ, là où aucune étiquette visible ne l'entoure. */
  etiquette?: string;
  obligatoire?: boolean;
  onChange: (heure: string) => void;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative flex min-h-[38px] items-center justify-between gap-2 rounded-[8px] doigt:min-h-[44px]",
        "focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-foreground",
        className,
      )}
    >
      <span className="num" dir="ltr" aria-hidden>
        {valeur}
      </span>
      <svg
        viewBox="0 0 24 24"
        className="h-4 w-4 flex-none fill-none stroke-current stroke-[1.75]"
        aria-hidden
      >
        <circle cx="12" cy="12" r="8" />
        <path d="M12 7.5V12l3 2" />
      </svg>
      <input
        type="time"
        required={obligatoire}
        aria-label={etiquette}
        value={valeur}
        onChange={(e) => onChange(e.target.value)}
        className="num absolute inset-0 h-full w-full cursor-pointer bg-background px-3 opacity-0 focus-visible:opacity-100"
      />
    </span>
  );
}
