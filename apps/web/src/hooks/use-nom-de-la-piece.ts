/**
 * Le nom d'une pièce dans une liste : ce qu'elle déclare quand la comptabilité l'a déposée
 * (« Déclaration mensuelle · janvier 2027 », 27 décembre 2026), son émetteur lu, sinon le nom de
 * son type, sinon « Émetteur non lu ». Jamais « Pièce non lue » au-dessus d'une étiquette « Lue »
 * (24 décembre 2026, le dirigeant) : l'émetteur manquant n'est pas un état de la lecture. Une
 * seule règle pour tous les écrans de la société (le dossier, la fin de lecture, « À lire », les
 * pièces du cabinet).
 */
import { useCallback } from "react";

import { useDossiers } from "@/hooks/use-dossiers";
import { useI18n } from "@/i18n";
import { titreDeLaGrille } from "@/lib/ecran-de-la-famille";
import { typeDeLaPiece } from "@/lib/lecture";
import { nomDeLaPeriode } from "@/lib/lisible";
import type { DeclarationDeLaPiece } from "@malica/socle/ports/repositories";

/** Une période fiscale, dans la langue de la personne. */
export function useNomDeLaPeriode(): (periode: string) => string {
  const { t, locale } = useI18n();
  return useCallback(
    (periode) =>
      nomDeLaPeriode(periode, locale, (n, annee) => t("periode.trimestre", { n, annee })),
    [t, locale],
  );
}

/** Le formulaire et sa période ; `null` pour une pièce qui ne déclare rien. */
export function useNomDeLaDeclaration(): (
  p:
    | {
        readonly declaration?: DeclarationDeLaPiece | null | undefined;
        readonly typeDeDocument?: string | null;
      }
    | null
    | undefined,
) => string | null {
  const { t } = useI18n();
  const { types } = useDossiers();
  const nomDePeriode = useNomDeLaPeriode();
  return useCallback(
    (p) => {
      if (!p?.declaration) return null;
      const { grille, periode } = p.declaration;
      const nom = grille
        ? t(titreDeLaGrille(grille))
        : types.find((x) => x.code === p.typeDeDocument)?.libelle;
      return [nom, nomDePeriode(periode)].filter(Boolean).join(" · ");
    },
    [t, types, nomDePeriode],
  );
}

export function useNomDeLaPiece(): (p: {
  readonly declaration?: DeclarationDeLaPiece | null;
  readonly emetteur: string | null;
  readonly typeDeDocument?: string | null;
  readonly typeLuDocument?: string | null;
}) => string {
  const { t } = useI18n();
  const { types } = useDossiers();
  const nomDeLaDeclaration = useNomDeLaDeclaration();
  return useCallback(
    (p) =>
      nomDeLaDeclaration(p) ??
      p.emetteur ??
      types.find((x) => x.code === typeDeLaPiece(p))?.libelle ??
      t("pme.capture.pieceNonLue"),
    [t, types, nomDeLaDeclaration],
  );
}
