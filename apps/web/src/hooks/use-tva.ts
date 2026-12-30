/**
 * Le hook de la TVA du mois — assembler les extraits, les taux et la déclaration.
 *
 * Utilisé par l'écran TVA de la PME et par ses voisins (accueil, rail des dossiers).
 * Le chiffre vient du moteur du Socle, jamais de l'écran : ce hook charge les extraits
 * du mois, les taux gouvernés et les lignes de déclaration en vigueur, puis invoque le
 * moteur. Avec un cabinet mandaté, la TVA du mois est celle des pièces transmises ce
 * mois-là ; sans cabinet, celle des pièces comptabilisées. Tant que les décimales du
 * pack (R4) ou une des sources manquent, il ne rend rien plutôt qu'un chiffre faux.
 */
import { finDuMois } from "@malica/socle/exercice";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { usePme } from "@/components/malica/pme-context";
import { useI18n } from "@/i18n";
import { moisLocal } from "@/lib/lisible";
import { useLectureDesDecimales } from "./use-decimales";
import { usePackDuPays } from "./use-pack-du-pays";
import { extraitsDeLaTvaDuMois } from "@/lib/extraits-de-la-tva-du-mois";
import { office } from "@/verticals/malica-office/composition";
import { tvaDesExtraits } from "@malica/socle/engines/tva/des-extraits";
import { useDeclarationTva } from "./use-declaration-tva";
import type { LectureSuivie } from "@/components/malica/lecture-en-echec";
import type { TvaV1 } from "@malica/socle/contracts/tva.v1";

export function monthBounds(period: string): { from: string; to: string } {
  // Le dernier jour du mois vient du Socle : il y était déjà, calculé de la
  // même façon et couvert par ses propres épreuves, et six fichiers
  // l'importaient pendant que celui-ci le recalculait.
  return { from: `${period}-01`, to: finDuMois(period) };
}

/** Le mois en cours, à l'heure du lecteur : à minuit à Tunis, le 1er est déjà le mois suivant. */
export function currentPeriod(): string {
  return moisLocal(new Date());
}

/**
 * Le chiffre vient du Socle, jamais de l'écran : ce hook ne fait qu'assembler
 * les extraits comptabilisés et les taux gouvernés, puis invoque le moteur.
 */
export function useTvaPeriod(period: string): {
  tva: TvaV1 | null;
  count: number;
  /** Sans comptabilité, au moins une pièce compte sur sa seule lecture. */
  estimation: boolean;
  isPending: boolean;
  /** Tout ce que le calcul attend : à montrer quand une lecture échoue. */
  lectures: readonly LectureSuivie[];
} {
  const pme = usePme();
  const { locale } = useI18n();
  // Les décimales viennent du pack (R4) : sans elles, aucun montant n'est
  // écrivable, et mieux vaut ne rien rendre qu'un chiffre à la mauvaise
  // échelle.
  const params = useLectureDesDecimales();
  const decimales = params.data?.moneyDecimals ?? null;
  const pack = usePackDuPays();
  const { from, to } = monthBounds(period);

  // La TVA du mois est celle des pièces TRANSMISES ce mois-là : le cabinet
  // ne déclare que ce qu'il a reçu, et une pièce gardée au coffre n'entre
  // dans aucune déclaration. Décision du commanditaire du 10 octobre 2026.
  //
  // SANS comptabilité mandatée (20 octobre 2026, recette) : rien n'est
  // jamais transmis, et la TVA restait à zéro malgré des factures confirmées
  // et comptabilisées. Le dirigeant qui tient lui-même ses comptes déclare ce
  // qu'il a comptabilisé : ce sont alors les pièces comptabilisées du mois.
  const extracts = useQuery({
    queryKey: [
      pme.aUnCabinet ? "extraits-transmis" : "extraits-comptabilises",
      pme.tenantId,
      from,
      to,
    ],
    // Sans comptabilité, les pièces qui tiennent comptent aussi, en estimation, comme aux
    // charges (`extraits-de-la-tva-du-mois.ts`, 24 novembre 2026).
    queryFn: () => extraitsDeLaTvaDuMois(pme.tenantId, pme.aUnCabinet, from, to),
  });

  const rates = useQuery({
    // La langue entre dans la cle : les libelles des taux sont traduits, et
    // un cache commun aurait servi l arabe a un ecran francais.
    queryKey: ["tax-rates", "traitements", pme.packId, locale],
    queryFn: () => office().referential.taxRates(pme.packId!, pme.jurisdiction, locale, true),
    enabled: !!pme.packId,
  });

  // Les lignes de la déclaration en vigueur à la fin du mois.
  const declaration = useDeclarationTva(pme.packId, pme.tenantId, to);

  const tva = useMemo<TvaV1 | null>(() => {
    if (!extracts.data || !rates.data || !declaration.data || decimales === null) return null;
    return tvaDesExtraits({
      period,
      currency: { code: pme.currency, decimals: decimales },
      taux: rates.data,
      declaration: declaration.data,
      rows: extracts.data.lignes,
    });
  }, [extracts.data, rates.data, declaration.data, decimales, period, pme.currency]);

  return {
    tva,
    count: extracts.data?.lignes.length ?? 0,
    estimation: extracts.data?.estimation ?? false,
    // Sans le pack, taux et lignes ne partent pas : son échec met fin à l'attente.
    isPending:
      !pack.isError && [extracts, rates, declaration, params].some((lecture) => lecture.isPending),
    lectures: [pack, extracts, rates, declaration, params],
  };
}
