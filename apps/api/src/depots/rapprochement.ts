/**
 * L'état de rapprochement d'un compte bancaire, à une date : le solde de la banque, le solde
 * comptable, et les opérations qui expliquent l'écart.
 *
 * Le calcul et la garde vivent dans la base (`banque_etat_lire`, `banque_etat_arreter`), une seule
 * fois. Ce dépôt choisit ce qu'elle compare : le solde d'un relevé que Malica a lu, celui d'un état
 * déjà arrêté, ou celui que la personne a saisi quand la banque n'a pas donné de relevé lisible.
 */
import type {
  DateDeRapprochement,
  EtatArrete,
  EtatDeRapprochement,
  RapprochementALire,
  RapprochementDuCompte,
} from "@malica/socle/ports/repositories";

import { z } from "zod";

import type { Requete } from "../db.ts";
import { banque } from "./banque.ts";
import { formaterCsv } from "./exports.ts";
import { lireLaSaisie, refusMetier } from "./refus-metier.ts";

const JOUR = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SOLDE = z.string().regex(/^-?\d+(\.\d+)?$/);
const A_LIRE = z.object({
  tenantId: z.string().uuid(),
  compteId: z.string().uuid(),
  au: JOUR.nullable(),
  saisi: z.object({ depart: JOUR, soldeDepart: SOLDE, soldeBanque: SOLDE }).nullable(),
});

const COLONNES_DE_L_ETAT = ["groupe", "date", "operation", "montant"] as const;

/** Ce qu'un état compare : les soldes, d'où ils viennent, et depuis quand la banque est suivie. */
interface Base {
  au: string;
  soldeBanque: string;
  pieceId: string | null;
  source: RapprochementDuCompte["source"];
  depart: string | null;
  soldeDepart: string | null;
}

async function etatsArretes(db: Requete, tenantId: string, compteId: string) {
  // Un état repris à la même date s'ajoute : le dernier fait foi.
  const { rows } = await db.query<{
    id: string;
    au: string;
    depart: string;
    solde_depart: string;
    solde_banque: string;
    solde_comptable: string;
    piece_id: string | null;
    justification: string | null;
    arrete_le: string;
    par: string | null;
  }>(
    `select distinct on (e.au) e.id, e.au::text as au, e.depart_le::text as depart,
            e.solde_depart::text as solde_depart, e.solde_banque::text as solde_banque,
            e.solde_comptable::text as solde_comptable, e.source_piece_id as piece_id,
            e.justification, e.created_at::text as arrete_le,
            coalesce(nullif(btrim(concat_ws(' ', p.prenom, p.nom)), ''),
                     nullif(btrim(p.display_name), '')) as par
       from banque.etats_de_rapprochement e
       left join identity.profiles p on p.user_id = e.arrete_par
      where e.tenant_id = $1 and e.compte_id = $2
      order by e.au desc, e.created_at desc`,
    [tenantId, compteId],
  );
  return rows;
}

/** Ce que ce compte peut comparer : les fins de relevés lus et les états arrêtés, le plus récent d'abord. */
async function contexte(db: Requete, tenantId: string, compteId: string) {
  const arretes = await etatsArretes(db, tenantId, compteId);
  const releves = (await banque.relevesLus(db, tenantId)).flatMap((r) => {
    const compte = r.compteId ?? r.importees[0]?.compteId ?? null;
    const { debut, fin, soldeInitial, soldeFinal } = r.entete;
    // Un relevé non prouvé ne fait pas foi : son solde ne se compare pas.
    if (compte !== compteId || !r.importable || fin === null || soldeFinal === null) return [];
    return [{ pieceId: r.pieceId, debut, fin, soldeInitial, soldeFinal }];
  });
  const dates = new Map<string, DateDeRapprochement>();
  for (const a of arretes) dates.set(a.au, { au: a.au, solde: a.solde_banque, arrete: true });
  for (const r of releves)
    if (!dates.has(r.fin)) dates.set(r.fin, { au: r.fin, solde: r.soldeFinal, arrete: false });
  // Depuis quand la banque est suivie : le plus ancien solde de départ connu.
  const departs = [
    ...arretes.map((a) => ({ le: a.depart, solde: a.solde_depart })),
    ...releves.flatMap((r) =>
      r.debut !== null && r.soldeInitial !== null ? [{ le: r.debut, solde: r.soldeInitial }] : [],
    ),
  ].sort((x, y) => x.le.localeCompare(y.le));
  return {
    arretes,
    releves,
    dates: [...dates.values()].sort((x, y) => y.au.localeCompare(x.au)),
    depart: departs[0] ?? null,
  };
}

async function baseDe(
  db: Requete,
  entree: RapprochementALire,
): Promise<Awaited<ReturnType<typeof contexte>> & { base: Base | null }> {
  const { tenantId, compteId, au, saisi } = lireLaSaisie(A_LIRE, entree);
  const c = await contexte(db, tenantId, compteId);
  if (saisi !== null) {
    if (au === null) throw refusMetier("refus.banque.etat_a_venir");
    return {
      ...c,
      base: {
        au,
        soldeBanque: saisi.soldeBanque,
        pieceId: null,
        source: "saisi",
        depart: saisi.depart,
        soldeDepart: saisi.soldeDepart,
      },
    };
  }
  const jour = au ?? c.dates[0]?.au ?? null;
  const releve = c.releves.find((r) => r.fin === jour);
  const arrete = c.arretes.find((a) => a.au === jour);
  if (jour === null || (!releve && !arrete)) return { ...c, base: null };
  return {
    ...c,
    base: {
      au: jour,
      soldeBanque: releve?.soldeFinal ?? arrete!.solde_banque,
      pieceId: releve?.pieceId ?? arrete?.piece_id ?? null,
      source: releve ? "releve" : "arrete",
      depart: c.depart?.le ?? null,
      soldeDepart: c.depart?.solde ?? null,
    },
  };
}

async function lireLEtat(db: Requete, compteId: string, b: Base): Promise<EtatDeRapprochement> {
  const { rows } = await db.query<{ etat: Record<string, unknown> }>(
    `select public.banque_etat_lire($1, $2, $3, $4, $5) as etat`,
    [compteId, b.au, b.depart, b.soldeDepart, b.soldeBanque],
  );
  const e = rows[0]!.etat;
  return {
    compte: e["compte"] as string,
    depart: e["depart"] as string,
    soldeBanque: e["soldeBanque"] as string,
    soldeComptable: e["soldeComptable"] as string,
    soldeDepart: (e["soldeDepart"] as string | null) ?? null,
    departAuJournal: e["departAuJournal"] as string,
    ecartDepart: e["ecartDepart"] as string,
    nonExplique: e["nonExplique"] as string,
    operations: (e["operations"] as Record<string, unknown>[]).map((o) => ({
      sorte: o["sorte"] as EtatDeRapprochement["operations"][number]["sorte"],
      at: o["at"] as string,
      libelle: o["libelle"] as string,
      effet: o["effet"] as string,
      ecritureId: (o["ecriture_id"] as string | null) ?? null,
      ligneId: (o["ligne_id"] as string | null) ?? null,
      pieceId: (o["piece_id"] as string | null) ?? null,
      ignoree: o["statut"] === "ignoree",
    })),
  };
}

export const rapprochement = {
  /** L'état d'un compte à une date ; sans solde de banque connu, l'écran demande de le saisir. */
  async lire(db: Requete, entree: RapprochementALire): Promise<RapprochementDuCompte> {
    const { base, dates, arretes, depart } = await baseDe(db, entree);
    if (base === null) {
      return {
        dates,
        au: entree.au,
        source: null,
        pieceId: null,
        etat: null,
        arrete: null,
        depart,
      };
    }
    const etat = await lireLEtat(db, entree.compteId, base);
    const a = arretes.find((x) => x.au === base.au);
    const arrete: EtatArrete | null = a
      ? {
          id: a.id,
          arreteLe: a.arrete_le,
          par: a.par,
          justification: a.justification,
          // Une écriture passée depuis a changé les livres : l'état arrêté ne dit plus la même chose.
          change:
            Number(a.solde_comptable) !== Number(etat.soldeComptable) ||
            Number(a.solde_banque) !== Number(etat.soldeBanque),
        }
      : null;
    return {
      dates,
      au: base.au,
      source: base.source,
      pieceId: base.pieceId,
      etat,
      arrete,
      depart,
    };
  },

  /** Arrête l'état tel que la base le relit ; elle refuse un écart non expliqué. */
  async arreter(
    db: Requete,
    entree: RapprochementALire & { justification: string | null },
  ): Promise<string> {
    const { base } = await baseDe(db, entree);
    if (base === null) throw refusMetier("refus.banque.etat_sans_solde");
    const { rows } = await db.query<{ id: string }>(
      `select public.banque_etat_arreter($1, $2, $3, $4, $5, $6, $7) as id`,
      [
        entree.compteId,
        base.au,
        base.depart,
        base.soldeDepart,
        base.soldeBanque,
        base.pieceId,
        entree.justification,
      ],
    );
    return rows[0]!.id;
  },

  /** L'état en fichier : ses lignes s'additionnent du solde de la banque au solde comptable. */
  async exporter(db: Requete, entree: RapprochementALire) {
    const { base } = await baseDe(db, entree);
    if (base === null) throw refusMetier("refus.banque.etat_sans_solde");
    const e = await lireLEtat(db, entree.compteId, base);
    const groupes = {
      journal: "Au journal, pas encore à la banque",
      banque: "À la banque, pas encore au journal",
      ecart: "Écart sur une ligne rapprochée",
    } as const;
    const lignes = [
      ["Solde de la banque", base.au, "", e.soldeBanque],
      ...e.operations.map((o) => [groupes[o.sorte], o.at, o.libelle, o.effet]),
      ...(Number(e.ecartDepart) === 0
        ? []
        : [["Écart du solde de départ", e.depart, "", e.ecartDepart]]),
      ...(Number(e.nonExplique) === 0 ? [] : [["Écart non expliqué", base.au, "", e.nonExplique]]),
      ["Solde comptable", base.au, e.compte, e.soldeComptable],
    ];
    return {
      contenu: formaterCsv(COLONNES_DE_L_ETAT, lignes),
      nomDeFichier: `etat-de-rapprochement-${e.compte}-${base.au}.csv`,
      typeMime: "text/csv;charset=utf-8",
    };
  },
};
