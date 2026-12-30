/** Les déclarations de TVA déposées par la comptabilité de la société, et ce qui s'en dit. */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { DeclarationDeTva, TvaADeclarer } from "@malica/socle/ports/repositories";
import { moisDecale } from "@malica/socle/exercice";
import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import { deMois, jourEtMois } from "@/lib/lisible";
import { sensDuSolde } from "@/lib/sens-du-solde";
import type { TvaDuMois } from "@malica/socle/engines/tva/declaree";
import { office } from "@/verticals/malica-office/composition";

/** « octobre » : le mois qui contient ce jour (`AAAA-MM-JJ`). */
const nomDuMois = (jour: string, locale: string) =>
  new Intl.DateTimeFormat(langueDesNombres(locale), { month: "long", timeZone: "UTC" }).format(
    new Date(`${jour}T00:00:00Z`),
  );

export function useDeclarationsDeTva(tenantId: string, lisible = true) {
  return useQuery<DeclarationDeTva[]>({
    queryKey: ["declarations-de-tva", tenantId],
    queryFn: () => office().office.declarationsDeTva(tenantId),
    enabled: lisible,
  });
}

/** Le calcul d'un mois sur les seules pièces cochées, tel que le serveur le rend. */
export function useTvaADeclarer(tenantId: string, periode: string | null) {
  return useQuery<TvaADeclarer>({
    queryKey: ["tva-a-declarer", tenantId, periode],
    queryFn: () => office().office.tvaADeclarer(tenantId, periode!),
    enabled: periode !== null,
  });
}

/** Le mot du solde (estimé ou déclaré), et les deux lignes d'une déclaration déposée. */
export function useMotsDeLaTva(): (m: Pick<TvaDuMois, "solde" | "declaration">) => {
  sens: string;
  lignes: string[];
} {
  const { t, locale } = useI18n();
  const jour = (iso: string) => jourEtMois(iso, locale);
  return ({ solde, declaration: d }) => {
    const sens = sensDuSolde(solde);
    return {
      sens: t(
        sens === "inconnu"
          ? "pme.tva.soldeInconnu"
          : sens === "nul"
            ? "pme.tva.soldeNul"
            : sens === "du"
              ? d
                ? "pme.tva.declaree"
                : "pme.tva.estimee"
              : d
                ? "pme.tva.creditDeclare"
                : "pme.tva.creditEstime",
      ),
      lignes: d
        ? [
            t(d.version > 1 ? "pme.tva.rectifieeLe" : "pme.tva.declareeLe", {
              date: jour(d.deposeeLe),
            }),
            ...(sens === "du" ? [t("pme.tva.payerAvant", { date: jour(d.echeance) })] : []),
            ...(sens === "credit"
              ? [
                  t("pme.tva.reporteSur", {
                    mois: nomDuMois(`${moisDecale(d.periode, -1)}-01`, locale),
                  }),
                ]
              : []),
          ]
        : [],
    };
  };
}

/** La déclaration où la comptabilité a pris la TVA d'une pièce ; nul : dans aucune. */
export function useTvaPrise(pieceId: string): { mot: string; le: string | null } | null {
  const { t, locale } = useI18n();
  const { data } = useQuery({
    queryKey: ["tva-de-la-piece", pieceId],
    queryFn: () => office().office.tvaDeLaPiece(pieceId),
  });
  const mois = data?.figee ?? data?.pris;
  return mois
    ? {
        mot: t("pme.piece.ou.tva", { deMois: deMois(nomDuMois(`${mois}-01`, locale), locale) }),
        le: data?.prisLe ?? null,
      }
    : null;
}
