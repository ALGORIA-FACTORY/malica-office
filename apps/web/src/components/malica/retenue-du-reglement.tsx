/**
 * La retenue à la source d'un règlement, qualifiée par la comptabilité.
 *
 * Le même formulaire sur la pièce et sur une ligne du relevé : au-dessus d'un seuil du référentiel
 * il s'ouvre seul, en dessous la comptabilité peut l'ouvrir. Rien ne se retient sans elle ; le Socle
 * calcule, et refuse ce qui ne tombe pas juste.
 */
import { useEffect } from "react";

import { Aide } from "@/components/malica/aide";
import { useI18n } from "@/i18n";
import { montant, montantASaisir, montantEtDevise } from "@/lib/lisible";
import { D } from "@malica/socle/domain/decimal";
import type { PropositionDeReglement } from "@malica/socle/ports/repositories";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import {
  completerLaQualification,
  type QualificationDeRetenue,
} from "@malica/socle/use-cases/retenue-au-reglement";

export type ReglementPropose = Extract<PropositionDeReglement, { ok: true }>;

export interface SaisieDeRetenue {
  codes: string[];
  /** Rien tant que la personne n'a pas touché le champ : le montant proposé se montre. */
  base: string | null;
  tva: string;
  /** Rien tant que la personne n'a pas touché le champ : le montant proposé se montre. */
  assietteIR: string | null;
  convention: string;
  codeTva: string;
  justification: string;
  /**
   * Sous le seuil, rien n'est demandé ; le comptable peut quand même déclarer une retenue sans
   * seuil (honoraires, loyers, non-résidents).
   */
  declarer: boolean;
  /** La retenue reconnue a déjà rempli le formulaire : ce que la personne en a fait reste. */
  preremplie: boolean;
}

export const SAISIE_DE_RETENUE_VIDE: SaisieDeRetenue = {
  codes: [],
  base: null,
  tva: "",
  assietteIR: null,
  convention: "",
  codeTva: "",
  justification: "",
  declarer: false,
  preremplie: false,
};

export function RetenueDuReglement({
  r,
  base: baseInitiale,
  lue,
  saisie,
  onSaisie,
  qualification,
  onQualifier,
}: {
  r: ReglementPropose;
  /** La part de la facture que ce règlement éteint, sauf si la personne en écrit une autre. */
  base: string;
  /**
   * La retenue reconnue à un taux du référentiel, imprimée sur la facture ou égale à ce qui manque
   * à la ligne du relevé : le formulaire s'ouvre pré-rempli, une fois. Elle ne vaut qu'une fois
   * qualifiée par la comptabilité.
   */
  lue: { code: string; assiette: string; montant: string } | null;
  saisie: SaisieDeRetenue;
  onSaisie: (s: SaisieDeRetenue) => void;
  qualification: QualificationDeRetenue | undefined;
  onQualifier: (q: QualificationDeRetenue | undefined) => void;
}) {
  const { t, locale } = useI18n();
  const { codes, tva, assietteIR, convention, codeTva, justification } = saisie;
  const base = saisie.base ?? baseInitiale;
  const changer = (champs: Partial<SaisieDeRetenue>) => onSaisie({ ...saisie, ...champs });
  useEffect(() => {
    if (!lue || saisie.preremplie) return;
    onSaisie({
      ...saisie,
      codes: [lue.code],
      assietteIR: montantASaisir(lue.assiette, locale),
      declarer: true,
      preremplie: true,
    });
  }, [lue, saisie, onSaisie, locale]);

  const choisis = r.tauxDisponibles.filter((x) => codes.includes(x.code));
  const tvaDue = choisis.some((x) => x.base === "tva_due");
  // Le taux de TVA manque : rien ne se calcule, et le bouton attend.
  const tauxDeTvaManque = tvaDue && codeTva === "";
  const enPourcent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 });
  const deviseReglee = r.change?.devise ?? r.ecriture.devise;
  const lu = qualificationSaisie({
    codes,
    base,
    tva,
    assietteIR,
    convention: choisis.some((x) => x.conventionnable) ? convention : "",
    codeTva: tvaDue ? codeTva : "",
    attend: tauxDeTvaManque,
    justification,
    paye: r.paye,
    motifExige: r.retenue.cas === "a_confirmer",
  });

  // La base que le Socle propose avec la TVA due : le même calcul que le sien, montré avant.
  let baseProposee = base;
  if (tvaDue && !tauxDeTvaManque && lu.qualification) {
    try {
      const q = completerLaQualification(
        { ...lu.qualification, assietteIR: null },
        { taux: r.tauxDisponibles, tauxDeTva: r.tauxDeTva, decimales: decimalesDe(r.paye) },
      );
      baseProposee = q.assietteIR ?? baseProposee;
    } catch {
      // Une saisie en cours : le Socle dira ce qui manque.
    }
  }

  /** Le seuil d'une retenue choisie que cette facture seule n'atteint pas. */
  const sousLeSeuil = r.tauxDisponibles.find(
    (x) =>
      codes.includes(x.code) &&
      x.seuil != null &&
      r.ttc !== null &&
      // Le seuil est dans la devise des livres.
      Number(r.change?.detteTotale ?? r.ttc) < Number(x.seuil),
  )?.seuil;

  return (
    <>
      {!r.inscrite && (r.retenue.cas === "a_confirmer" || (saisie.declarer && !qualification)) ? (
        <fieldset className="my-3 min-w-0 space-y-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-[12px] font-medium">{t("cab.retenue.qualify")}</legend>
          {lue ? (
            <p className="text-[11.5px] text-muted-foreground">
              {t(r.retenueLue ? "cab.retenue.lueSurLaFacture" : "cab.retenue.lueSurLaLigne", {
                montant: montantEtDevise(montant(lue.montant, locale), deviseReglee),
              })}
            </p>
          ) : null}
          <select
            aria-label={t("cab.retenue.withholding")}
            className="w-full border border-border bg-background p-2 text-[12px]"
            value={
              codes.find((c) => r.tauxDisponibles.find((x) => x.code === c)?.famille !== "tva") ??
              ""
            }
            onChange={(e) =>
              changer({
                codes: [
                  ...codes.filter(
                    (c) => r.tauxDisponibles.find((x) => x.code === c)?.famille === "tva",
                  ),
                  ...(e.target.value ? [e.target.value] : []),
                ],
              })
            }
          >
            <option value="">{t("cab.retenue.noWithholding")}</option>
            {r.tauxDisponibles
              .filter((x) => x.famille !== "tva")
              .map((x) => (
                <option key={x.code} value={x.code}>
                  {`${x.libelle} · ${enPourcent.format(Number(x.taux))}`}
                </option>
              ))}
          </select>
          {r.tauxDisponibles
            .filter((x) => x.famille === "tva")
            .map((x) => (
              <label key={x.code} className="flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={codes.includes(x.code)}
                  onChange={(e) =>
                    changer({
                      codes: e.target.checked
                        ? [...codes, x.code]
                        : codes.filter((c) => c !== x.code),
                    })
                  }
                />
                {x.libelle}
              </label>
            ))}
          {choisis.some((x) => x.conventionnable) ? (
            <label className="block text-[12px]">
              {t("cab.retenue.convention")}
              <input
                inputMode="decimal"
                className="mt-1 w-full border border-border bg-background p-2"
                value={convention}
                onChange={(e) => changer({ convention: e.target.value })}
              />
              <span className="mt-1 block text-[11.5px] text-muted-foreground">
                {t("cab.retenue.conventionAide")}
              </span>
            </label>
          ) : null}
          {tvaDue ? (
            <label className="block text-[12px]">
              {t("cab.retenue.tauxDeTva")}
              <select
                className="mt-1 w-full border border-border bg-background p-2"
                value={codeTva}
                onChange={(e) => changer({ codeTva: e.target.value })}
              >
                <option value="">{t("cab.retenue.choisir")}</option>
                {r.tauxDeTva.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.libelle}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {choisis.some((x) => x.conventionnable || x.base === "tva_due") ? (
            <p className="text-[11.5px] text-muted-foreground">{t("cab.retenue.priseEnCharge")}</p>
          ) : null}
          {sousLeSeuil ? (
            <p className="text-[11.5px] text-muted-foreground">
              {t("cab.retenue.sousLeSeuil", {
                seuil: montantEtDevise(montant(sousLeSeuil, locale), r.ecriture.devise),
              })}
            </p>
          ) : null}
          {codes.length ? (
            <>
              <label className="block text-[12px]">
                {r.change
                  ? t("cab.retenue.partReglee", { devise: deviseReglee })
                  : t("cab.retenue.grossSettled")}
                <input
                  inputMode="decimal"
                  className="mt-1 w-full border border-border bg-background p-2"
                  value={saisie.base ?? montantASaisir(baseInitiale, locale)}
                  onChange={(e) => changer({ base: e.target.value })}
                />
              </label>
              {codes.some((c) => r.tauxDisponibles.find((x) => x.code === c)?.famille !== "tva") ? (
                <label className="block text-[12px]">
                  {r.change
                    ? t("cab.retenue.baseEnDevise", { devise: deviseReglee })
                    : t("cab.retenue.irBase")}
                  <input
                    inputMode="decimal"
                    className="mt-1 w-full border border-border bg-background p-2"
                    value={assietteIR ?? montantASaisir(baseProposee, locale)}
                    onChange={(e) => changer({ assietteIR: e.target.value })}
                  />
                  {tvaDue && !tauxDeTvaManque ? (
                    <span className="mt-1 block text-[11.5px] text-muted-foreground">
                      {t("cab.retenue.baseAvecTva")}
                    </span>
                  ) : null}
                </label>
              ) : null}
              {codes.some((c) => r.tauxDisponibles.find((x) => x.code === c)?.base === "tva") ? (
                <label className="block text-[12px]">
                  {t("cab.retenue.vatSettled")}
                  <input
                    inputMode="decimal"
                    className="mt-1 w-full border border-border bg-background p-2"
                    value={tva}
                    onChange={(e) => changer({ tva: e.target.value })}
                  />
                </label>
              ) : null}
            </>
          ) : null}
          {/*
           * Le certificat se justifie quand une retenue est OPÉRÉE. « Sans
           * retenue » sous le seuil n'a rien à justifier ; au-dessus du seuil,
           * ne rien retenir est une décision et se motive (exonération,
           * attestation, nature de l'opération).
           */}
          <label className="block text-[12px]">
            {t("cab.retenue.taxEvidence")}
            <input
              className="mt-1 w-full border border-border bg-background p-2"
              value={justification}
              required={lu.avecRetenue || r.retenue.cas === "a_confirmer"}
              onChange={(e) => changer({ justification: e.target.value })}
            />
          </label>
          {lu.illisible ? (
            <p role="alert" className="text-[11.5px] text-signal-warn">
              {t("cab.retenue.montantIllisible")}
            </p>
          ) : null}
          <button
            type="button"
            disabled={!lu.qualification}
            className="h-8 border border-border px-3 text-[12px] disabled:opacity-40"
            onClick={() => lu.qualification && onQualifier(lu.qualification)}
          >
            {t("cab.retenue.preview")}
          </button>
        </fieldset>
      ) : null}
      {r.inscrite && r.retenue.cas === "a_confirmer" ? (
        <p className="my-2 text-[12px] text-signal-warn">{t("cab.retenue.unconfirmed")}</p>
      ) : null}
      {qualification && !r.inscrite ? (
        <button
          type="button"
          className="my-2 self-start text-[12px] underline"
          onClick={() => onQualifier(undefined)}
        >
          {t("cab.retenue.edit")}
        </button>
      ) : null}
      {r.retenue.cas === "operee"
        ? (() => {
            const ttc = montant(r.retenue.ttc, locale);
            return r.retenue.retenues.map((x) =>
              x.tvaDue || r.change ? (
                <p key={x.code} className="mt-0.5 text-[11.5px]">
                  {t(
                    !x.tvaDue
                      ? "cab.retenue.impotRetenu"
                      : r.change
                        ? "cab.retenue.tvaDue"
                        : "cab.retenue.tvaDueDossier",
                    {
                      montant: montantEtDevise(montant(x.montant, locale), deviseReglee),
                      livres: montantEtDevise(
                        montant(x.auJournal ?? x.montant, locale),
                        r.ecriture.devise,
                      ),
                    },
                  )}
                  {x.tvaDue?.deductible && r.factureAvecTva ? (
                    <span className="block text-signal-warn">
                      {t("cab.retenue.tvaDejaFacturee")}
                    </span>
                  ) : null}
                </p>
              ) : (
                <p key={x.code} className="mt-0.5 flex items-center text-[11.5px]">
                  {t("cab.review.reglement.retenue", {
                    libelle: x.libelle,
                    montant: montant(x.montant, locale),
                    ttc,
                  })}
                  {/* Le pourquoi du net va dans le i : l'écran garde le fait et le chiffre. */}
                  <Aide
                    titre={x.libelle}
                    paragraphes={[{ texte: t("cab.review.reglement.retenue.aide") }]}
                  />
                </p>
              ),
            );
          })()
        : null}
      {r.retenue.cas === "sans_objet" ? (
        <p className="mt-0.5 text-[11.5px] text-muted-foreground">{t("cab.retenue.sansObjet")}</p>
      ) : null}
    </>
  );
}

/** Les décimales d'un montant du Socle : « 821.50 » en a deux. */
const decimalesDe = (v: string) => v.split(".")[1]?.length ?? 0;

/**
 * Ce que la saisie du traitement fiscal permet d'envoyer au moteur.
 *
 * Les montants sont relus par `saisieDecimale` : « 1 234,500 », tel que
 * l'écran l'affiche, devient « 1234.500 ». Un montant illisible n'est pas
 * envoyé — le moteur le refuserait, et la personne ne saurait pas lequel.
 * Sans retenue, la base réglée est le payé déclaré, et aucune justification
 * n'est exigée.
 */
function qualificationSaisie(s: {
  codes: string[];
  base: string;
  tva: string;
  /** Rien : le montant proposé vaut. Vide : effacé, il manque. */
  assietteIR: string | null;
  justification: string;
  /** Le taux d'une convention fiscale, en pour cent. */
  convention: string;
  codeTva: string;
  /** Un choix manque encore : le taux de la TVA due. */
  attend: boolean;
  paye: string;
  /** Au-dessus d'un seuil, ne rien retenir se motive aussi. */
  motifExige: boolean;
}): { avecRetenue: boolean; illisible: boolean; qualification: QualificationDeRetenue | null } {
  const avecRetenue = s.codes.length > 0;
  const facultatif = (v: string) => (v.trim() ? saisieDecimale(v) : null);
  const baseReglee = avecRetenue ? saisieDecimale(s.base) : s.paye;
  const tvaReglee = facultatif(s.tva);
  const assietteIR = s.assietteIR === null ? null : saisieDecimale(s.assietteIR);
  const convention = facultatif(s.convention);
  const illisible =
    avecRetenue &&
    (baseReglee === null ||
      (s.convention.trim() !== "" && convention === null) ||
      (s.tva.trim() !== "" && tvaReglee === null) ||
      (s.assietteIR !== null && assietteIR === null));
  const justification = s.justification.trim();
  const pret =
    !illisible &&
    !s.attend &&
    baseReglee !== null &&
    ((!avecRetenue && !s.motifExige) || justification !== "");
  return {
    avecRetenue,
    illisible,
    qualification: pret
      ? {
          codes: s.codes,
          baseReglee,
          tvaReglee,
          assietteIR,
          justification,
          ...(convention === null ? {} : { tauxConvention: D(convention).div(100).toString() }),
          ...(s.codeTva === "" ? {} : { codeTva: s.codeTva }),
        }
      : null,
  };
}
