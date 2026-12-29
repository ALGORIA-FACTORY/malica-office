/**
 * L'écriture d'une ligne du relevé (maquettes « Banque », 24 décembre 2026, et « Rapprochement
 * bancaire », 28 décembre 2026).
 *
 * L'écriture de la sous-famille est préremplie, au journal de banque ; le comptable change ce qu'il
 * veut, puis « Valider » l'inscrit et la lettre d'un geste. La ligne de la banque est celle du
 * relevé : elle se lit, elle ne se change pas. Une commission et sa TVA, imprimées sur deux lignes
 * du relevé, s'inscrivent ensemble. Une écriture déjà inscrite se corrige ici, de la même façon.
 *
 * Aucun compte ni taux n'est écrit ici : tout vient du serveur (`banque.ecritureDeLigne`), qui
 * refait chaque contrôle à l'inscription.
 */
import { controlerLaSaisie, ecartDeLaSaisie } from "@malica/socle/ecriture-saisie";
import {
  completerLeReste,
  comptesATaxer,
  coteDeLaLigne,
  ligneDeLaBanque,
  lignesDeDepart,
  type LigneDEcritureBancaire,
} from "@malica/socle/engines/banque/ecriture-de-ligne";
import type {
  CompteDuPlan,
  EcritureDeLigne,
  MotifDeTvaNonDeductible,
  NatureDEcriture,
  TaxRate,
} from "@malica/socle/ports/repositories";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import {
  AjouterUneLigne,
  GrilleDEcriture,
  type LigneDeGrille,
} from "@/components/malica/grille-d-ecriture";
import { Interrupteur } from "@/components/malica/interrupteur";
import { useI18n } from "@/i18n";
import { changerUneLigne, compteHorsPlan, LIGNE_VIDE, relue } from "@/lib/ecriture-du-cabinet";
import { montant } from "@/lib/lisible";

/**
 * Une ligne en saisie : `ajoutee` par le comptable, sa taxe `taxeDite` par lui, son montant le
 * `reste` des autres, ou venue telle quelle du modèle.
 */
type LigneEnSaisie = LigneDEcritureBancaire & { ajoutee?: true; taxeDite?: true; reste?: true };

/** La TVA mariée à la ligne, quand la nature choisie l'inscrit avec elle. */
export function tvaInscriteAvec(
  { mariee }: EcritureDeLigne,
  nature: NatureDEcriture | null,
): EcritureDeLigne["mariee"] {
  return mariee && nature?.lignes.some((l) => l.ligneId === mariee.ligneId) ? mariee : null;
}

/** Une nature dont chaque montant reste à saisir : une échéance, son capital et ses intérêts. */
const montantsASaisir = (n: NatureDEcriture) =>
  n.lignes.length > 1 && n.lignes.every((l) => !l.debit && !l.credit);

export function EcritureDUneLigne({
  ecriture,
  nature,
  montantDeLaLigne,
  plan,
  codesDeTaxe,
  motifsDeTva,
  modifiee,
  corrige = false,
  enCours,
  onValider,
  doubleUneFacture,
  autreGeste,
}: {
  ecriture: EcritureDeLigne;
  nature: NatureDEcriture;
  /** Le montant de la ligne du relevé, positif. */
  montantDeLaLigne: string;
  plan: readonly CompteDuPlan[];
  codesDeTaxe: ReadonlyArray<Pick<TaxRate, "code" | "label" | "sens" | "motifRequis">>;
  /** Pourquoi une TVA ne se déduit pas : demandé avec le code qui le veut. */
  motifsDeTva: readonly MotifDeTvaNonDeductible[];
  /** La famille ou l'opération n'est plus celle que Malica proposait, ou celle qui est inscrite. */
  modifiee: boolean;
  /** L'écriture est au journal : elle sera contre-passée, et remplacée par celle-ci. */
  corrige?: boolean;
  enCours: boolean;
  /** `retenir` : proposer ce choix aux prochaines lignes du même libellé. */
  onValider: (lignes: LigneDEcritureBancaire[], retenir: boolean, sansFacture: boolean) => void;
  /** Une facture ouverte porte-t-elle déjà ce que l'écriture mettrait à ces comptes ? */
  doubleUneFacture: (comptes: readonly string[]) => boolean;
  autreGeste: ReactNode;
}) {
  const { t, locale } = useI18n();
  const { decimales, sens, compteDeTva } = ecriture;
  const mariee = tvaInscriteAvec(ecriture, nature);
  const [saisies, setSaisies] = useState<LigneEnSaisie[]>(() => lignesDeDepart(nature));
  const [retenir, setRetenir] = useState(true);
  /** La personne a dit que la ligne ne règle aucune facture ouverte. */
  const [sansFacture, setSansFacture] = useState(false);
  // L'argent entre : la banque est au débit, et se lit la première.
  const decalage = sens === "credit" ? 1 : 0;
  /** La ligne ajoutée qui attend son compte : le champ prend la main. */
  const [aRemplir, setARemplir] = useState<number | null>(null);
  const grille = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (aRemplir === null) return;
    grille.current
      ?.querySelector<HTMLInputElement>(`li:nth-child(${aRemplir + 1 + decalage}) input`)
      ?.focus();
    setARemplir(null);
  }, [aRemplir, decalage]);

  const relues = saisies.map((l) => ({ ...l, ...relue(l) }));
  // Une ligne du modèle laissée vide ne sert pas à cette échéance : elle ne s'inscrit pas.
  const sert = (l: LigneEnSaisie) =>
    !!l.ajoutee || !montantsASaisir(nature) || l.debit !== "" || l.credit !== "";
  const lignes = relues.some((l) => l.debit || l.credit) ? relues.filter(sert) : relues;
  const duReleve = [
    { ligneId: ecriture.ligneId, montant: montantDeLaLigne },
    ...(mariee ? [mariee] : []),
  ];
  const total: LigneDeGrille = {
    ...ligneDeLaBanque(
      ecriture,
      sommeDecimale(
        duReleve.map((s) => s.montant),
        decimales,
      ),
    ),
    lectureSeule: true,
  };
  const controle = controlerLaSaisie([...lignes, total], decimales);
  // Chaque ligne du relevé a son écriture : elle s'équilibre seule, pas avec sa voisine.
  const ecarts = duReleve.flatMap((s) => {
    const e = ecartDeLaSaisie(
      [...lignes.filter((l) => l.ligneId === s.ligneId), ligneDeLaBanque(ecriture, s.montant)],
      decimales,
    );
    return e ? [{ ...e, ligneId: s.ligneId }] : [];
  });

  /** La première ligne du modèle porte le choix de la taxe, quand il est attendu. */
  const choisitLaTaxe = (i: number) =>
    i === 0 && nature.variantes.length > 0 && !relues[i]?.ajoutee;
  /** Une ligne que le comptable porte à un compte taxé dit son code ; le modèle dit déjà le sien. */
  const taxables = comptesATaxer(compteDeTva, nature);
  const seTaxe = (l: LigneEnSaisie) => taxables.has(l.account_code.trim());
  const ditSaTaxe = (i: number) => {
    const l = relues[i];
    return !!l && !choisitLaTaxe(i) && seTaxe(l) && (!l.tax_code || !!l.taxeDite);
  };
  /** Les codes d'une ligne : jamais un code d'achat pour de l'argent qui entre, ni au compte de TVA. */
  const codesDeLaLigne = (l: LigneEnSaisie | undefined) =>
    codesDeTaxe.filter(
      (c) =>
        !c.sens ||
        c.sens === "tous" ||
        (c.sens === coteDeLaLigne(sens) && l?.account_code.trim() !== compteDeTva),
    );
  const sansMotif = (l: LigneEnSaisie) =>
    !l.motif_tva && codesDeTaxe.some((c) => c.code === l.tax_code && c.motifRequis);
  const sansMontant = (l: LigneEnSaisie) =>
    estNul(l.debit || "0", decimales) === estNul(l.credit || "0", decimales);
  const horsPlan = compteHorsPlan(plan, lignes);
  const manque = relues.some((l, i) => sert(l) && !l.tax_code && (choisitLaTaxe(i) || ditSaTaxe(i)))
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
              : lignes.some(sansMotif)
                ? t("refus.ecriture.taxe_motif")
                : null;

  const changer = (i: number, change: Partial<LigneDEcritureBancaire>) => {
    if (change.tax_code !== undefined && choisitLaTaxe(i)) {
      const modele =
        nature.variantes.find((v) => v.code === change.tax_code)?.lignes ?? nature.lignes;
      // La taxe répartit les montants : les comptes, les libellés et les lignes du comptable restent.
      setSaisies((avant) => {
        const venues = avant.filter((l) => !l.ajoutee);
        return [
          ...modele.map((l, j) => {
            const deja = venues[j];
            return deja ? { ...l, account_code: deja.account_code, libelle: deja.libelle } : l;
          }),
          ...avant.filter((l) => l.ajoutee),
        ];
      });
      return;
    }
    setSaisies((avant) => {
      const apres: LigneEnSaisie[] = changerUneLigne(avant, i, change, plan).map((l, j) => {
        if (j !== i) return l;
        if (change.tax_code !== undefined) return { ...l, taxeDite: true };
        // Le code dit pour un compte taxé ne suit pas la ligne vers un autre compte.
        if (!l.taxeDite || seTaxe(l)) return l;
        const { taxeDite: _taxeDite, ...sansTaxe } = l;
        return { ...sansTaxe, tax_code: null };
      });
      if (change[sens] === undefined || !montantsASaisir(nature)) return apres;
      // Une échéance : le seul montant qui manque est le reste ; il suit les autres.
      const partielles = apres.map((l, j): LigneEnSaisie => {
        const { reste, ...sansReste } = l;
        return j !== i && (reste || apres.length === 2) ? { ...sansReste, [sens]: "" } : sansReste;
      });
      const completes = completerLeReste(
        partielles.map((l) => ({ ...l, ...relue(l) })),
        ligneDeLaBanque(ecriture, montantDeLaLigne),
        sens,
        decimales,
      );
      return partielles.map((l, j) =>
        l[sens] === "" &&
        completes[j]![sens] !== "" &&
        !estNul(relue(partielles[i]!)[sens] || "0", decimales)
          ? { ...l, [sens]: completes[j]![sens], reste: true }
          : l,
      );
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

  const depart = lignesDeDepart(nature);
  const differe = (
    ...champs: Array<"account_code" | "tax_code" | "motif_tva" | "libelle" | "debit" | "credit">
  ) =>
    relues.length !== depart.length ||
    relues.some(
      (l, i) => sert(l) && champs.some((c) => (l[c] ?? null) !== (depart[i]![c] ?? null)),
    );
  /** Un compte ou une taxe n'est plus celui de départ : Malica peut le retenir. */
  const comptesChanges = differe("account_code", "tax_code");
  const attendUneFacture = doubleUneFacture(
    lignes
      .filter((l) => l.ligneId === ecriture.ligneId)
      .map((l) => l.account_code.trim())
      .filter((c) => c !== compteDeTva),
  );
  const aRetenir = ecriture.cle !== null && (modifiee || comptesChanges);

  return (
    <>
      <div className="cb-ecr-carte">
        <div className="cb-ecr-tete">
          <span className="cb-surtitre-maj">{t("cab.banque.ecriture")}</span>
        </div>
        <GrilleDEcriture
          grille={grille}
          lignes={decalage ? [total, ...saisies] : [...saisies, total]}
          plan={plan}
          indices
          onChange={(i, change) => changer(i - decalage, change)}
          onRetirer={(i) => setSaisies((s) => s.filter((_, j) => j !== i - decalage))}
          codesDeTaxe={(rang) => {
            const i = rang - decalage;
            return choisitLaTaxe(i)
              ? codesDeLaLigne(relues[i]).filter((c) =>
                  nature.variantes.some((v) => v.code === c.code),
                )
              : ditSaTaxe(i)
                ? codesDeLaLigne(relues[i])
                : null;
          }}
          motifsDeTva={motifsDeTva}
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
      {attendUneFacture ? (
        <div className="cb-fam-retenir">
          <Interrupteur
            actif={sansFacture}
            label={t("cab.banque.sans_facture")}
            onChange={setSansFacture}
          />
          <span>
            <strong>{t("cab.banque.sans_facture")}</strong>
            <small>{t("cab.banque.sans_facture.effet")}</small>
          </span>
        </div>
      ) : null}
      {aRetenir ? (
        <div className="cb-fam-retenir">
          <Interrupteur actif={retenir} label={t("cab.banque.retenir")} onChange={setRetenir} />
          <span>
            <strong>{t("cab.banque.retenir")}</strong>
            <small>{t("cab.banque.retenir.pour", { cle: ecriture.cle! })}</small>
          </span>
        </div>
      ) : null}
      {corrige ? (
        <ul className="cb-fam-effets">
          <li>{t("cab.banque.corriger.ancienne")}</li>
          <li>{t("cab.banque.corriger.nouvelle")}</li>
        </ul>
      ) : null}
      <div className="cb-saisie-pied">
        {autreGeste}
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          disabled={
            manque !== null ||
            enCours ||
            (attendUneFacture && !sansFacture) ||
            (corrige &&
              !modifiee &&
              !comptesChanges &&
              !differe("motif_tva", "libelle", "debit", "credit"))
          }
          onClick={() =>
            onValider(
              lignes.map(({ ajoutee: _ajoutee, taxeDite: _taxeDite, reste: _reste, ...l }) => l),
              aRetenir && retenir,
              attendUneFacture && sansFacture,
            )
          }
        >
          {t(corrige ? "cab.banque.corriger" : "cab.banque.valider")}
        </button>
      </div>
    </>
  );
}
