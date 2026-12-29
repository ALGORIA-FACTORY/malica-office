/**
 * L'avoir en devise d'une facture : le cours qu'il reprend, ce qu'il laisse à rendre, et ce qu'une
 * saisie à un autre cours laisserait à tort au compte du tiers.
 *
 * L'autre cours reste possible : la différence va alors au compte de perte ou de gain de change, et
 * le compte du tiers se solde dans les deux cas.
 */
import type { LigneSaisie } from "@malica/socle/ecriture-saisie";
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { estNul } from "@malica/socle/somme-decimale";
import { autreCoursDeLAvoir, garderLAutreCours } from "@malica/socle/use-cases/avoir-en-devise";

import { Aide } from "@/components/malica/aide";
import { useI18n } from "@/i18n";
import { LIGNE_VIDE } from "@/lib/ecriture-du-cabinet";
import { montant } from "@/lib/lisible";

export function AvoirEnDevise({
  proposition,
  lignes,
  decimales,
  modifiable,
  onReprendre,
  onLignes,
}: {
  proposition: PropositionDePiece | undefined;
  /** La saisie, telle que le serveur la recevrait. */
  lignes: readonly LigneSaisie[];
  decimales: number;
  /** L'écriture n'est pas encore inscrite. */
  modifiable: boolean;
  /** Revenir à l'écriture proposée. */
  onReprendre: () => void;
  onLignes: (lignes: LigneSaisie[]) => void;
}) {
  const { t, locale } = useI18n();
  const solde = proposition?.soldeEnDevise;
  const avoir = modifiable && proposition?.ok ? proposition.avoir?.enDevise : undefined;
  const attendu = avoir?.attendu ?? null;
  const sens = avoir?.sens ?? "facture_achat";
  const autre = attendu ? autreCoursDeLAvoir(lignes, sens, attendu, decimales) : null;
  // Garder l'autre cours ajoute l'écart au compte de change du côté qui manque.
  const gardees =
    attendu && autre ? garderLAutreCours(lignes, sens, attendu, decimales, LIGNE_VIDE) : null;
  const achat = sens === "facture_achat";
  return (
    <>
      {avoir ? (
        <p role="status" className="text-[12.5px] text-muted-foreground">
          {attendu
            ? t("cab.avoir.cours_de_la_facture", {
                devise: avoir.devise,
                cours: montant(avoir.coursDeLaFacture.taux, locale),
                vers: avoir.versDevise,
              })
            : null}
          {estNul(avoir.partRendue, decimales) ? null : (
            <span className="block">
              {t(achat ? "cab.avoir.a_recevoir" : "cab.avoir.a_rendre", {
                montant: montant(avoir.partRendue, locale),
                devise: avoir.devise,
              })}
            </span>
          )}
        </p>
      ) : null}
      {avoir && autre && gardees ? (
        <div role="alert" className="space-y-2.5 border border-signal-warn bg-card px-3.5 py-3">
          <p className="text-[13.5px]">
            {t(achat ? "cab.avoir.autre_cours.fournisseur" : "cab.avoir.autre_cours.client", {
              facture: montant(avoir.coursDeLaFacture.taux, locale),
              saisi: montant(autre.cours, locale),
              reste: montant(autre.reste, locale),
            })}
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={onReprendre}
              className="min-h-[48px] border border-foreground bg-foreground px-4 text-[14px] font-semibold text-background hover:bg-background hover:text-foreground"
            >
              {t("cab.avoir.autre_cours.reprendre", {
                cours: montant(avoir.coursDeLaFacture.taux, locale),
              })}
            </button>
            <button
              type="button"
              onClick={() => onLignes(gardees)}
              className="min-h-[48px] border border-border bg-card px-4 text-[14px] font-semibold hover:bg-accent"
            >
              {t("cab.avoir.autre_cours.garder", {
                cours: montant(autre.cours, locale),
                compte: gardees.at(-1)!.account_code,
              })}
            </button>
          </div>
        </div>
      ) : null}
      {solde ? (
        <p
          role="status"
          className="flex items-center border border-signal-warn bg-card px-3.5 py-2.5 text-[13px] text-signal-warn"
        >
          {t("cab.avoir.solde_en_devise", { devise: solde.devise })}
          <Aide
            titre={t("cab.avoir.solde_en_devise", { devise: solde.devise })}
            paragraphes={[
              {
                texte: t("cab.avoir.solde_en_devise.aide", {
                  montant: montant(solde.montant, locale),
                  vers: solde.versDevise,
                  compte: solde.compte,
                }),
              },
            ]}
          />
        </p>
      ) : null}
    </>
  );
}
