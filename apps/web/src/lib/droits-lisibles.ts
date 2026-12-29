/**
 * Le libellé et l'aide de chaque droit réglable (`ref.droits.reglable`), pour les pages Rôles et
 * Équipe. Un droit que l'écran ne connaît pas encore garde son code : il reste visible.
 */
import type { MessageKey } from "@/i18n";
import type { Droit } from "@malica/socle/ports/repositories";

const LIBELLES: Partial<Record<Droit, { nom: MessageKey; aide: MessageKey }>> = {
  "dossier.tenir": { nom: "cab.droit.dossier.tenir", aide: "cab.droit.dossier.tenir.aide" },
  "cabinet.indicateurs": {
    nom: "cab.droit.cabinet.indicateurs",
    aide: "cab.droit.cabinet.indicateurs.aide",
  },
  "cabinet.parametrer": {
    nom: "cab.droit.cabinet.parametrer",
    aide: "cab.droit.cabinet.parametrer.aide",
  },
  "honoraires.facturer": {
    nom: "cab.droit.honoraires.facturer",
    aide: "cab.droit.honoraires.facturer.aide",
  },
  "honoraires.encaisser": {
    nom: "cab.droit.honoraires.encaisser",
    aide: "cab.droit.honoraires.encaisser.aide",
  },
};

export function nomDuDroit(d: Droit, t: (k: MessageKey) => string): string {
  const l = LIBELLES[d];
  return l ? t(l.nom) : d;
}

export function aideDuDroit(d: Droit, t: (k: MessageKey) => string): string {
  const l = LIBELLES[d];
  return l ? t(l.aide) : "";
}
