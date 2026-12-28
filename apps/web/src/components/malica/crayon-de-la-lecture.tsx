/**
 * LE CRAYON D'UNE PIÈCE TYPÉE, partagé par l'écran de la société et la revue de la comptabilité
 * (maquettes validées par le dirigeant le 24 décembre 2026).
 *
 * Chaque champ de l'en-tête et chaque ligne se corrigent tant que la pièce n'est pas engagée. La
 * correction s'inscrit à côté de la lecture (`capture.corrigerLaLecture`) ; un relevé corrigé se
 * rejuge par le Socle, et l'écran redit s'il ferme. Un solde s'envoie avec son sens : sans lui, un
 * relevé que le lecteur n'a pas lu ne se fermerait jamais.
 */
import type { RangeeDeLaVue, ValeurDeLaVue, VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import {
  FeuilleDeLaLecture,
  type CaseACorriger,
  type SensDeLaLigne,
} from "@/components/malica/feuille-de-la-lecture";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

type Correction = { champ: string; rang: number | null; valeur: string | null };

interface Crayon {
  titre: string;
  cases: CaseACorriger[];
  sens: { lu: SensDeLaLigne | null } | null;
  /** Le sens est celui d'un solde (créditeur, débiteur), pas d'une ligne. */
  duSolde: boolean;
  corrections: (
    valeurs: Readonly<Record<string, string | null>>,
    sens: SensDeLaLigne | null,
  ) => Correction[];
}

/**
 * La saisie d'un champ ; `null` : il ne se tape pas (une case cochée, un code du référentiel). La
 * société ne corrige que montants, dates et textes (adresses comprises) ; la revue, tout ce qui s'écrit.
 */
function genreDuChamp(x: ValeurDeLaVue, enRevue: boolean): CaseACorriger["genre"] | null {
  if (x.type === "montant" || x.type === "date" || x.type === "texte") return x.type;
  // Une adresse est un texte libre : un mot mal lu s'y corrige comme dans un nom.
  if (x.type === "adresse") return "texte";
  if (!enRevue) return null;
  if (x.type === "booleen" || (x.type === "liste" && x.domaine)) return null;
  return "texte";
}

/** Le sens tel que la pièce le dit (« C », « débiteur »…), pour la feuille. */
const sensLu = (sens: string | null): SensDeLaLigne | null =>
  sens === null ? null : /^\s*d/iu.test(sens) ? "debit" : /^\s*c/iu.test(sens) ? "credit" : null;

export function useCrayonDeLaLecture({
  pieceId,
  corrigible,
  devise,
  decimales,
  ou,
  enRevue = false,
}: {
  pieceId: string;
  /** La pièce n'est pas engagée : elle se corrige encore. */
  corrigible: boolean;
  devise: string;
  /** Les décimales de la devise ; `null` tant qu'on ne les a pas : aucun crayon. */
  decimales: number | null;
  /** L'écran, pour le journal des erreurs. */
  ou: string;
  /** La revue de la comptabilité corrige aussi une devise, un numéro, une période. */
  enRevue?: boolean;
}): {
  /** Le crayon d'un champ de l'en-tête ; `null` quand il ne se corrige pas d'ici. */
  duChamp: (x: ValeurDeLaVue, libelle: string) => (() => void) | null;
  /** Le crayon d'une ligne : libellé, date, montant et sens, envoyés ensemble. */
  deLaLigne: (r: RangeeDeLaVue, titre: string) => (() => void) | null;
  /** Une ligne que le lecteur n'a pas vue, au rang suivant. */
  ligneDePlus: (vue: VueDeLaLecture, titre: string) => (() => void) | null;
  feuille: ReactNode;
} {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [crayon, setCrayon] = useState<Crayon | null>(null);
  const [faitLe, setFaitLe] = useState(0);
  const [erreur, setErreur] = useState<string | null>(null);
  const actif = corrigible && decimales !== null;

  const corriger = useMutation({
    mutationFn: (corrections: Correction[]) =>
      office().capture.corrigerLaLecture(pieceId, corrections),
    onSuccess: async () => {
      setErreur(null);
      setFaitLe(Date.now());
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["vue-de-la-lecture", pieceId] }),
        qc.invalidateQueries({ queryKey: ["releve-lu", pieceId] }),
        qc.invalidateQueries({ queryKey: ["piece-audit", pieceId] }),
        qc.invalidateQueries({ queryKey: ["cab-queue"] }),
      ]);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, ou, t("common.error"))),
  });

  const ouvrir = (c: Crayon) => {
    setErreur(null);
    setFaitLe(0);
    setCrayon(c);
  };

  const duChamp = (x: ValeurDeLaVue, libelle: string) => {
    const genre = genreDuChamp(x, enRevue);
    if (!actif || !x.champ || x.masquee || genre === null) return null;
    const champ = x.champ;
    const champDuSens = x.sensChamp ?? null;
    return () =>
      ouvrir({
        titre: t("pme.crayon.titre", { champ: libelle }),
        cases: [{ cle: champ, libelle, genre, lu: x.valeur, initiale: x.valeur ?? "" }],
        sens: champDuSens ? { lu: sensLu(x.sens) } : null,
        duSolde: true,
        corrections: (v, sens) => [
          { champ, rang: null, valeur: v[champ] ?? null },
          ...(champDuSens ? [{ champ: champDuSens, rang: null, valeur: sens }] : []),
        ],
      });
  };

  const deLaLigne = (r: RangeeDeLaVue, titre: string) => {
    if (!actif) return null;
    const de = (role: string) => r.valeurs.find((x) => x.role === role);
    const debit = de("debit");
    const credit = de("credit");
    if (!debit?.champ || !credit?.champ) return null;
    const cases: CaseACorriger[] = [];
    for (const role of ["libelle", "date"]) {
      const x = de(role);
      const genre = x ? genreDuChamp(x, enRevue) : null;
      if (x?.champ && genre)
        cases.push({
          cle: x.champ,
          libelle: t(`pme.vue.role.${role}` as MessageKey),
          genre,
          lu: x.valeur,
          initiale: x.valeur ?? "",
        });
    }
    const montantLu = debit.valeur ?? credit.valeur;
    cases.push({
      cle: "montant",
      libelle: t("pme.crayon.montant"),
      genre: "montant",
      lu: montantLu,
      initiale: montantLu ?? "",
    });
    const [cDebit, cCredit] = [debit.champ, credit.champ];
    return () =>
      ouvrir({
        titre: t("pme.crayon.titre", { champ: titre }),
        cases,
        sens: { lu: debit.valeur !== null ? "debit" : credit.valeur !== null ? "credit" : null },
        duSolde: false,
        corrections: (v, sens) => [
          ...cases
            .filter((c) => c.cle !== "montant")
            .map((c) => ({ champ: c.cle, rang: r.rang, valeur: v[c.cle] ?? null })),
          { champ: cDebit, rang: r.rang, valeur: sens === "debit" ? (v["montant"] ?? null) : null },
          {
            champ: cCredit,
            rang: r.rang,
            valeur: sens === "credit" ? (v["montant"] ?? null) : null,
          },
        ],
      });
  };

  const ligneDePlus = (vue: VueDeLaLecture, titre: string) =>
    vue.rangeeVide
      ? deLaLigne(
          {
            rang: vue.rangees.reduce((max, r) => Math.max(max, r.rang), 0) + 1,
            statut: "lu",
            valeurs: vue.rangeeVide,
          },
          titre,
        )
      : null;

  return {
    duChamp,
    deLaLigne,
    ligneDePlus,
    feuille:
      crayon && decimales !== null ? (
        <FeuilleDeLaLecture
          titre={crayon.titre}
          cases={crayon.cases}
          sens={crayon.sens}
          motsDuSens={
            crayon.duSolde
              ? {
                  titre: t("pme.crayon.solde.sens"),
                  debit: t("pme.crayon.solde.debiteur"),
                  credit: t("pme.crayon.solde.crediteur"),
                }
              : null
          }
          devise={devise}
          decimales={decimales}
          enCours={corriger.isPending}
          faitLe={faitLe}
          erreur={erreur}
          onEnregistrer={(valeurs, sens) => corriger.mutate(crayon.corrections(valeurs, sens))}
          onFermer={() => setCrayon(null)}
          onTermine={() => setCrayon(null)}
        />
      ) : null,
  };
}
