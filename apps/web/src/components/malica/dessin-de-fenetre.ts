/**
 * La peau des saisies dans une fenêtre de côté de l'espace comptabilité : une étiquette, un
 * champ, un bouton principal et un second. Une seule source, pour que dépôt, formats d'import,
 * identité et profil se ressemblent.
 */
export const ETIQUETTE =
  "block text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground";
export const CHAMP = "mt-1.5 w-full border border-border bg-background px-3 py-2 text-[13px]";
export const BOUTON_PRINCIPAL =
  "min-h-[40px] border border-foreground bg-foreground px-4 text-[12px] font-semibold text-background hover:bg-background hover:text-foreground disabled:opacity-40";
export const BOUTON_SECOND =
  "min-h-[40px] border border-border px-4 text-[12px] font-semibold hover:border-foreground disabled:opacity-40";
/** Un choix parmi quelques-uns (langue, apparence, cadence) : un segment, l'actif à l'encre. */
export const SEGMENTS = "inline-flex flex-wrap overflow-hidden rounded-[8px] border border-border";
export const SEGMENT = "min-h-[36px] px-4 text-[12.5px]";
export const SEGMENT_ACTIF = "bg-foreground text-background";
export const SEGMENT_REPOS = "hover:bg-accent";
