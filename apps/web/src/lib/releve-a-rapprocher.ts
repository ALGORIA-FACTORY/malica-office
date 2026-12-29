/**
 * Ce que chaque ligne d'un relevé attend (maquette « Rapprochement bancaire », 28 décembre 2026) :
 * Malica a trouvé et la comptabilité valide, Malica ne sait pas et la comptabilité répond, ou c'est
 * terminé.
 *
 * Rien n'est jugé ici : les paires, les factures et les écritures viennent du Socle et du serveur.
 * Ce module dit laquelle s'affiche, dans cet ordre : l'écriture déjà au journal, la facture que la
 * ligne règle, l'écriture à inscrire.
 */
import { ecriturePrete, sensDeLaLigne } from "@malica/socle/engines/banque/ecriture-de-ligne";
import {
  citeLaReference,
  facturesQueLaLigneRegle,
  reglementsDesLignes,
  repartirSurFactures,
  type FactureOuverte,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import type { computeRapprochement } from "@malica/socle/engines/banque/rapprochement";
import { enUnitesExactes } from "@malica/socle/somme-decimale";
import type {
  BankStatementLine,
  ChoixBancaire,
  EcritureDeLigne,
  FamilleBancaire,
  NatureDEcriture,
  ReglementAInscrire,
} from "@malica/socle/ports/repositories";

export type PaireProposee = ReturnType<typeof computeRapprochement>["paires"][number];

/** La réponse de Malica à une ligne ; validée d'un geste quand la ligne est « trouvée ». */
type ReponseDeMalica =
  | { type: "livre"; paire: PaireProposee }
  /** `reglements` vide : la facture est dans une autre devise, elle se règle depuis sa pièce. */
  | { type: "facture"; facture: FactureOuverte; reglements: ReglementAInscrire[] }
  | { type: "ecriture"; ecriture: EcritureDeLigne };

export interface LigneARapprocher {
  ligne: BankStatementLine;
  groupe: "trouvee" | "question" | "terminee";
  reponse: ReponseDeMalica | null;
  /**
   * Pourquoi la ligne est une question alors que le journal y répond peut-être : plusieurs écritures
   * aussi probables, une écriture du même montant à une autre date, un écart à expliquer.
   */
  doute: "ambigue" | "au_journal" | "ecart" | null;
  /** Les écritures du journal que la personne peut choisir, la plus proche d'abord. */
  auJournal: readonly PaireProposee[];
  /** Les factures ouvertes que l'écriture proposée inscrirait une seconde fois. */
  factures: readonly FactureOuverte[];
  /** L'écriture que la ligne peut recevoir, même quand une autre réponse passe devant. */
  ecriture: EcritureDeLigne | null;
  /** La commission dont cette ligne est la TVA : les deux se valident ensemble. */
  porteuse: string | null;
}

/** Une sous-famille ou une opération, avec sa famille. */
export type ChoixDansSaFamille = ChoixBancaire & { famille: FamilleBancaire };

/** Chaque sous-famille et chaque opération, retrouvée à son code. */
export function choixParCode(
  familles: readonly FamilleBancaire[],
  axe: FamilleBancaire["axe"],
): ReadonlyMap<string, ChoixDansSaFamille> {
  return new Map(
    familles
      .filter((f) => f.axe === axe)
      .flatMap((f) => f.choix.map((c) => [c.code, { ...c, famille: f }] as const)),
  );
}

export function lignesARapprocher(entree: {
  /** Les lignes de la période. */
  lignes: readonly BankStatementLine[];
  paires: readonly PaireProposee[];
  /** Les lignes que plusieurs écritures expliquent aussi bien. */
  ambigues: ReturnType<typeof computeRapprochement>["ambigues"];
  /** Ce que chaque ligne peut rejoindre au journal, sans limite de date. */
  auJournal: ReadonlyMap<string, readonly PaireProposee[]>;
  factures: readonly FactureOuverte[];
  propositions: readonly EcritureDeLigne[];
  motifs: ReadonlyMap<string, ChoixDansSaFamille>;
  /** La devise du compte. */
  devise: string;
  decimales: number;
}): LigneARapprocher[] {
  const { lignes, devise, decimales } = entree;
  const paires = new Map(entree.paires.map((p) => [p.bank_id, p]));
  const ecritures = new Map(entree.propositions.map((e) => [e.ligneId, e]));
  const ambigues = new Set(entree.ambigues.map((a) => a.bank_id));
  const prises = new Set(entree.paires.map((p) => p.book_id));
  const estExacte = (p: PaireProposee) => enUnitesExactes(p.ecart_montant, decimales) === 0n;
  const factures = new Map(
    reglementsDesLignes(
      lignes.filter((l) => l.status === "ouverte" && !paires.has(l.id)),
      entree.factures,
    ).map((r) => [r.ligneId, r]),
  );
  /** Une écriture que le journal porte déjà passe avant une nouvelle, sauf une facture nommée. */
  const douteDe = (l: BankStatementLine): LigneARapprocher["doute"] => {
    const paire = paires.get(l.id);
    if (paire) return estExacte(paire) ? null : "ecart";
    if (ambigues.has(l.id)) return "ambigue";
    if (factures.get(l.id)?.referenceExacte) return null;
    return (entree.auJournal.get(l.id) ?? []).some((p) => estExacte(p) && !prises.has(p.book_id))
      ? "au_journal"
      : null;
  };
  const reponseDe = (l: BankStatementLine): ReponseDeMalica | null => {
    const paire = paires.get(l.id);
    if (paire) return { type: "livre", paire };
    if (ambigues.has(l.id)) return null;
    const facture = factures.get(l.id)?.facture;
    if (facture)
      return {
        type: "facture",
        facture,
        reglements:
          facture.devise === devise
            ? (repartirSurFactures(l.montant, [facture], decimales)?.reglements ?? [])
            : [],
      };
    const ecriture = ecritures.get(l.id);
    return ecriture?.nature ? { type: "ecriture", ecriture } : null;
  };
  const facturesDe = (l: BankStatementLine, r: ReponseDeMalica | null): FactureOuverte[] => {
    if (r?.type !== "ecriture") return [];
    const { nature, compteDeTva } = r.ecriture;
    const comptes = nature!.lignes.map((x) => x.account_code).filter((c) => c !== compteDeTva);
    return facturesQueLaLigneRegle(l, comptes, entree.factures);
  };
  // Une réponse complète se valide telle quelle ; une facture à désigner, ou une retenue à
  // qualifier, reste une question.
  const complete = (r: ReponseDeMalica, ouvertes: readonly FactureOuverte[]) =>
    r.type === "livre" ||
    (r.type === "facture"
      ? r.reglements.length > 0 && !r.facture.retenueAConfirmer
      : ouvertes.length === 0 &&
        !entree.motifs.get(r.ecriture.nature!.code)?.regleFactures &&
        ecriturePrete(r.ecriture.nature!));

  const lues = lignes.map((ligne): LigneARapprocher => {
    if (ligne.status !== "ouverte")
      return {
        ligne,
        groupe: "terminee",
        reponse: null,
        doute: null,
        auJournal: [],
        factures: [],
        ecriture: null,
        porteuse: null,
      };
    const reponse = reponseDe(ligne);
    const ouvertes = facturesDe(ligne, reponse);
    const doute = douteDe(ligne);
    return {
      ligne,
      groupe: reponse && !doute && complete(reponse, ouvertes) ? "trouvee" : "question",
      reponse,
      doute,
      auJournal: entree.auJournal.get(ligne.id) ?? [],
      factures: ouvertes,
      ecriture: ecritures.get(ligne.id) ?? null,
      porteuse: null,
    };
  });
  // La TVA que le journal explique peut-être déjà ne s'inscrit pas d'un geste avec sa commission.
  const auJournal = new Set(
    lues.flatMap((v) => (v.doute || v.reponse?.type === "livre" ? [v.ligne.id] : [])),
  );
  const vues = lues.map((v): LigneARapprocher => {
    const tva = v.reponse?.type === "ecriture" ? v.reponse.ecriture.mariee : null;
    return tva && !v.doute && auJournal.has(tva.ligneId)
      ? { ...v, groupe: "question", doute: "au_journal" }
      : v;
  });
  const parTva = new Map(
    vues.flatMap((v) =>
      v.reponse?.type === "ecriture" && v.reponse.ecriture.mariee
        ? [[v.reponse.ecriture.mariee.ligneId, v] as const]
        : [],
    ),
  );
  return vues.map((v) => {
    const porteuse =
      v.groupe === "terminee" || v.reponse || v.doute ? undefined : parTva.get(v.ligne.id);
    return porteuse ? { ...v, groupe: porteuse.groupe, porteuse: porteuse.ligne.id } : v;
  });
}

/**
 * Les factures qu'une ligne peut régler d'ici : celle qu'elle nomme, celle de son montant, puis
 * celles que sa charge doublerait (`LigneARapprocher.factures`).
 */
export function facturesACocher(
  ligne: Pick<BankStatementLine, "montant" | "label" | "reference">,
  factures: readonly FactureOuverte[],
  devise: string,
  decimales: number,
  concernees: readonly FactureOuverte[] = [],
): FactureOuverte[] {
  const sens = sensDeLaLigne(ligne.montant) === "debit" ? "facture_achat" : "facture_vente";
  const unites = (v: string) => enUnitesExactes(v, decimales);
  const du = unites(ligne.montant.replace("-", ""));
  const texte = `${ligne.label} ${ligne.reference ?? ""}`;
  const rang = (f: FactureOuverte) =>
    citeLaReference(texte, f.reference)
      ? 0
      : unites(f.reste) === du
        ? 1
        : concernees.includes(f)
          ? 2
          : 3;
  return factures
    .filter((f) => f.sens === sens && f.devise === devise && f.compteTiers !== null)
    .sort((a, b) => rang(a) - rang(b) || (a.date < b.date ? 1 : -1));
}

/** La TVA mariée à la ligne, quand la nature choisie l'inscrit avec elle. */
export function tvaInscriteAvec(
  { mariee }: EcritureDeLigne,
  nature: NatureDEcriture | null,
): EcritureDeLigne["mariee"] {
  return mariee && nature?.lignes.some((l) => l.ligneId === mariee.ligneId) ? mariee : null;
}
