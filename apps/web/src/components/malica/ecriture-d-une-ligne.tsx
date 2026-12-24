/**
 * L'écriture d'une sortie du relevé, depuis sa ligne (maquette « Banque », 24 décembre 2026).
 *
 * La nature reconnue est présélectionnée et l'écriture préremplie, au journal de banque ; le
 * comptable change ce qu'il veut, puis « Inscrire et lettrer » fait les deux d'un geste. La ligne
 * de la banque est la sortie elle-même : elle se lit, elle ne se change pas. Une commission et
 * sa TVA, imprimées sur deux lignes du relevé, s'inscrivent ensemble.
 *
 * Aucun compte ni taux n'est écrit ici : tout vient du serveur (`banque.ecritureDeLigne`), qui
 * refait chaque contrôle à l'inscription.
 */
import { controlerLaSaisie, ecartDeLaSaisie } from "@malica/socle/ecriture-saisie";
import type { LigneDEcritureBancaire } from "@malica/socle/engines/banque/ecriture-de-ligne";
import type {
  CompteDuPlan,
  EcritureDeLigne,
  NatureDEcriture,
} from "@malica/socle/ports/repositories";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import {
  AjouterUneLigne,
  GrilleDEcriture,
  type LigneDeGrille,
} from "@/components/malica/grille-d-ecriture";
import { useI18n } from "@/i18n";
import { changerUneLigne, compteHorsPlan, LIGNE_VIDE, relue } from "@/lib/ecriture-du-cabinet";
import { montant } from "@/lib/lisible";

/** Une ligne en saisie : `ajoutee` par le comptable, ou venue du modèle. */
type LigneEnSaisie = LigneDEcritureBancaire & { ajoutee?: true };

/** Les lignes de départ d'une nature : celles de la taxe déjà dite, sinon celles à compléter. */
const lignesDeDepart = (n: NatureDEcriture): LigneEnSaisie[] =>
  n.variantes.find((v) => v.code === n.taxe)?.lignes ?? n.lignes;

export function EcritureDUneLigne({
  ecriture,
  montantDeLaLigne,
  nature,
  onNature,
  plan,
  codesDeTaxe,
  enCours,
  onInscrire,
  ignorer,
}: {
  ecriture: EcritureDeLigne;
  /** Le montant de la sortie, positif. */
  montantDeLaLigne: string;
  nature: NatureDEcriture | null;
  onNature: (code: string) => void;
  plan: readonly CompteDuPlan[];
  codesDeTaxe: ReadonlyArray<{ code: string; label: string }>;
  enCours: boolean;
  onInscrire: (nature: string, lignes: LigneDEcritureBancaire[]) => void;
  ignorer: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <>
      <fieldset>
        <legend className="cb-fen-rubrique cb-rubrique-nature">{t("cab.banque.nature")}</legend>
        <div className="cb-pastilles">
          {ecriture.natures.map((n) => (
            <label key={n.code}>
              <input
                type="radio"
                className="sr-only"
                name="nature-de-l-ecriture"
                value={n.code}
                checked={n.code === nature?.code}
                onChange={() => onNature(n.code)}
              />
              {n.libelle}
            </label>
          ))}
        </div>
      </fieldset>
      {nature ? (
        <Saisie
          key={`${ecriture.ligneId}|${nature.code}`}
          ecriture={ecriture}
          montantDeLaLigne={montantDeLaLigne}
          nature={nature}
          plan={plan}
          codesDeTaxe={codesDeTaxe}
          enCours={enCours}
          onInscrire={onInscrire}
          ignorer={ignorer}
        />
      ) : (
        <div className="cb-saisie-pied">
          {ignorer}
          <button type="button" className="cb-bouton" data-plein="" disabled>
            {t("cab.banque.inscrire")}
          </button>
        </div>
      )}
    </>
  );
}

/** La TVA mariée à la ligne, quand la nature choisie l'inscrit avec elle. */
export function tvaInscriteAvec(
  { mariee }: EcritureDeLigne,
  nature: NatureDEcriture | null,
): EcritureDeLigne["mariee"] {
  return mariee && nature?.lignes.some((l) => l.ligneId === mariee.ligneId) ? mariee : null;
}

function Saisie({
  ecriture,
  montantDeLaLigne,
  nature,
  plan,
  codesDeTaxe,
  enCours,
  onInscrire,
  ignorer,
}: {
  ecriture: EcritureDeLigne;
  montantDeLaLigne: string;
  nature: NatureDEcriture;
  plan: readonly CompteDuPlan[];
  codesDeTaxe: ReadonlyArray<{ code: string; label: string }>;
  enCours: boolean;
  onInscrire: (nature: string, lignes: LigneDEcritureBancaire[]) => void;
  ignorer: ReactNode;
}) {
  const { t, locale } = useI18n();
  const { decimales, banque, compteDeTva } = ecriture;
  const mariee = tvaInscriteAvec(ecriture, nature);
  const [saisies, setSaisies] = useState<LigneEnSaisie[]>(() => lignesDeDepart(nature));
  /** La ligne ajoutée qui attend son compte : le champ prend la main. */
  const [aRemplir, setARemplir] = useState<number | null>(null);
  const grille = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (aRemplir === null) return;
    grille.current?.querySelector<HTMLInputElement>(`li:nth-child(${aRemplir + 1}) input`)?.focus();
    setARemplir(null);
  }, [aRemplir]);

  const lignes = saisies.map((l) => ({ ...l, ...relue(l) }));
  const sorties = [
    { ligneId: ecriture.ligneId, montant: montantDeLaLigne },
    ...(mariee ? [mariee] : []),
  ];
  const ligneDeLaBanque = (credit: string): LigneDeGrille => ({
    ...LIGNE_VIDE,
    account_code: banque.compte,
    libelle: banque.libelle,
    credit,
    lectureSeule: true,
  });
  const total = ligneDeLaBanque(
    sommeDecimale(
      sorties.map((s) => s.montant),
      decimales,
    ),
  );
  const controle = controlerLaSaisie([...lignes, total], decimales);
  // Chaque sortie du relevé a son écriture : elle s'équilibre seule, pas avec sa voisine.
  const ecarts = sorties.flatMap((s) => {
    const e = ecartDeLaSaisie(
      [...lignes.filter((l) => l.ligneId === s.ligneId), ligneDeLaBanque(s.montant)],
      decimales,
    );
    return e ? [{ ...e, ligneId: s.ligneId }] : [];
  });

  /** La première ligne du modèle porte le choix de la taxe, quand il est attendu. */
  const choisitLaTaxe = (i: number) =>
    i === 0 && nature.variantes.length > 0 && !lignes[i]?.ajoutee;
  /** Une ligne ajoutée au compte de TVA dit son code, comme partout. */
  const ditSaTaxe = (i: number) =>
    !!lignes[i]?.ajoutee && !!compteDeTva && lignes[i]!.account_code.trim() === compteDeTva;
  const sansMontant = (l: LigneEnSaisie) =>
    estNul(l.debit || "0", decimales) === estNul(l.credit || "0", decimales);
  const horsPlan = compteHorsPlan(plan, lignes);
  const manque = lignes.some((l, i) => !l.tax_code && (choisitLaTaxe(i) || ditSaTaxe(i)))
    ? t("cab.banque.manque.taxe")
    : controle.totalDebit === "" || lignes.some(sansMontant)
      ? t("cab.banque.manque.montant")
      : lignes.some((l) => !l.account_code.trim())
        ? t("cab.banque.manque.compte")
        : horsPlan
          ? t("cab.ecriture.compte.inconnu")
          : ecarts.length > 0
            ? t("cab.banque.manque.ecart", { montant: montant(ecarts[0]!.montant, locale) })
            : controle.defaut
              ? t(`refus.ecriture.${controle.defaut}`)
              : null;

  const changer = (i: number, change: Partial<LigneDEcritureBancaire>) => {
    if (change.tax_code !== undefined && choisitLaTaxe(i)) {
      setSaisies(nature.variantes.find((v) => v.code === change.tax_code)?.lignes ?? nature.lignes);
      return;
    }
    setSaisies((avant) => {
      const apres = changerUneLigne(avant, i, change, plan);
      // Une échéance : l'un des deux montants saisi, l'autre est le reste.
      const aRepartir = nature.lignes.length === 2 && nature.lignes.every((l) => !l.debit);
      if (!aRepartir || change.debit === undefined || apres.length !== 2) return apres;
      const reste = ecartDeLaSaisie(
        [relue(apres[i]!), ligneDeLaBanque(montantDeLaLigne)],
        decimales,
      );
      if (estNul(relue(apres[i]!).debit || "0", decimales) || reste?.cote !== "debit") return apres;
      return apres.map((l, j) => (j === i ? l : { ...l, debit: reste.montant }));
    });
  };
  const ajouter = (cote: "debit" | "credit") => {
    const court = ecarts.find((e) => e.cote === cote);
    setARemplir(saisies.length);
    setSaisies((s) => [
      ...s,
      {
        ...LIGNE_VIDE,
        ligneId: court?.ligneId ?? ecriture.ligneId,
        [cote]: court?.montant ?? "",
        ajoutee: true,
      },
    ]);
  };

  return (
    <>
      <div className="cb-ecr-carte">
        <div className="cb-ecr-tete">
          <span className="cb-surtitre-maj">{t("cab.banque.ecriture")}</span>
        </div>
        <GrilleDEcriture
          grille={grille}
          lignes={[...saisies, total]}
          plan={plan}
          indices
          onChange={changer}
          onRetirer={(i) => setSaisies((s) => s.filter((_, j) => j !== i))}
          codesDeTaxe={(i) =>
            choisitLaTaxe(i)
              ? codesDeTaxe.filter((c) => nature.variantes.some((v) => v.code === c.code))
              : ditSaTaxe(i)
                ? codesDeTaxe
                : null
          }
          totalDebit={controle.totalDebit}
          totalCredit={controle.totalCredit}
          etat={{
            ton: manque === null ? "ok" : "nu",
            texte: manque ?? t("cab.ecriture.debit_egal_credit"),
          }}
        />
        <div className="cb-ecr-pied">
          <AjouterUneLigne onAjouter={ajouter} />
        </div>
      </div>
      <div className="cb-saisie-pied">
        {ignorer}
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          disabled={manque !== null || enCours}
          onClick={() =>
            onInscrire(
              nature.code,
              lignes.map(({ ajoutee: _ajoutee, ...l }) => l),
            )
          }
        >
          {t("cab.banque.inscrire")}
        </button>
      </div>
    </>
  );
}
