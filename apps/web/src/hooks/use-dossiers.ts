/**
 * Les sept dossiers et le rangement des types — chargés une fois, partagés
 * par la capture, l'accueil, la page Dossier, la bibliothèque et la fiche.
 *
 * La clé des types est celle que les écrans emploient déjà
 * (`types-document`) : une seule requête en cache, pas deux.
 */
import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import {
  dossierDeLaPiece,
  typeDeNote,
  typesASaisir,
  typesDeDepot,
  type Dossier,
} from "@/lib/dossiers";
import type { DocumentComptable } from "@malica/socle/ports/repositories";
import { office } from "@/verticals/malica-office/composition";

const UNE_HEURE = 60 * 60 * 1000;

export function useDossiers() {
  const { locale } = useI18n();
  const dossiers = useQuery({
    queryKey: ["dossiers", locale],
    queryFn: () => office().referential.dossiers(locale),
    staleTime: UNE_HEURE,
  });
  const types = useQuery({
    queryKey: ["types-document", locale],
    queryFn: () => office().referential.typesDeDocument(locale),
    staleTime: UNE_HEURE,
  });
  const grilles = useQuery({
    queryKey: ["grilles-au-crayon"],
    queryFn: () => office().referential.grillesAuCrayon(),
    staleTime: UNE_HEURE,
  });
  const liste: readonly Dossier[] = dossiers.data ?? [];
  return {
    dossiers: liste,
    types: types.data ?? [],
    /** Les grilles que le crayon propose sous leur type (un chèque, une vignette…). */
    grilles: grilles.data ?? [],
    pret: dossiers.isSuccess && types.isSuccess,
    /** Les deux lectures sans lesquelles rien ne se range : à montrer quand elles échouent. */
    lectures: [dossiers, types] as const,
    parCode: (code: string | null | undefined) => liste.find((d) => d.code === code) ?? null,
    /** Le dossier où se range une pièce sans type (« Je ne sais pas », rien de reconnu). */
    inconnu: liste.find((d) => d.recoitLInconnu) ?? null,
    /** Les types que le cabinet dépose dans le dossier d'un client. */
    typesDeDepot: typesDeDepot(liste, types.data ?? []),
    /** Les types d'une « Écriture libre » : la famille comptable, et les dossiers qui l'admettent. */
    typesASaisir: typesASaisir(liste, types.data ?? []),
    /** Le type de la note justificative que Malica établit ; `null` sans référentiel. */
    typeDeNote: typeDeNote(types.data ?? []),
  };
}

/** Le dossier du référentiel où se range une pièce ; sans type, celui qui reçoit l'inconnu. */
export function useDossierDeLaPiece(): (d: {
  type: string | null;
  kind?: DocumentComptable["kind"];
}) => string {
  const { types, inconnu } = useDossiers();
  return (d) =>
    dossierDeLaPiece(
      { typeDeDocument: d.type, kind: d.kind ?? null },
      types,
      inconnu?.code ?? null,
    ) ??
    inconnu?.code ??
    "";
}
