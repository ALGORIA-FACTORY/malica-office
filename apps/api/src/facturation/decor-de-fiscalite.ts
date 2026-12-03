/**
 * Le décor des épreuves de la fiscalité datée : une loi de finances FICTIVE, que l'épreuve pose
 * dans la base (la transaction est annulée) pour juger ce que la facturation lit au jour où la
 * loi change. Aucune valeur d'ici n'est une valeur de la loi de finances 2027 : elle n'est pas
 * adoptée (état au 28 novembre 2026), et le logiciel ne suppose aucun taux 2027.
 */
import { randomUUID } from "node:crypto";

import type pg from "pg";

import type { Pme } from "./decor-d-avance.ts";

/** Valeurs FICTIVES, jamais celles d'une loi réelle. */
export const LF_FICTIVE = { taux: 0.21, timbre: 1.5 } as const;

export interface Fiscalite {
  taux: number;
  timbre: number;
}

/** La fiscalité en vigueur à `jour`, lue par la fonction que la facture et le devis lisent. */
export async function fiscalite(db: pg.PoolClient, jour: string): Promise<Fiscalite> {
  const { rows } = await db.query<{ taux: string; timbre: string }>(
    "select taux::text, timbre::text from facturation.fiscalite_en_vigueur($1::date)",
    [jour],
  );
  return { taux: Number(rows[0]!.taux), timbre: Number(rows[0]!.timbre) };
}

/**
 * Pose une loi de finances FICTIVE à partir de `depuis` (un jour quelconque, passé ou futur : la
 * porte de la tour, `plateforme.fiscalite_publier`, refuse le passé, l'épreuve écrit donc la
 * donnée comme le ferait la porte, sans elle). Ferme la ligne en cours la veille et ouvre la
 * suivante, sur le pack de l'émetteur ; le code du taux normal se lit, il ne s'écrit pas.
 */
export async function poserUneLoiFictive(
  db: pg.PoolClient,
  depuis: string,
  valeurs: Fiscalite = LF_FICTIVE,
): Promise<void> {
  const { rows } = await db.query<{ pack_id: string; code_tva: string }>(
    `select k.pack_id, e.code_tva
       from facturation.pack_fiscal_en_vigueur($1::date - 1) k,
            facturation.fiscalite_en_vigueur($1::date - 1) e`,
    [depuis],
  );
  const { pack_id: pack, code_tva: code } = rows[0]!;
  await db.query(
    `update ref.tva_rates set valid_to = $3::date - 1
      where pack_version_id = $1 and code = $2 and (valid_to is null or valid_to >= $3::date)`,
    [pack, code, depuis],
  );
  await db.query(
    `update ref.socle_params set valid_to = $2::date - 1
      where pack_version_id = $1 and code = 'facture.droit_de_timbre'
        and (valid_to is null or valid_to >= $2::date)`,
    [pack, depuis],
  );
  await db.query(
    `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
     values ($1, $2, 'TEST FICTIF - loi de finances d''essai', $4, $3::date,
             'TEST FICTIF (aucune loi réelle)')`,
    [pack, code, depuis, valeurs.taux],
  );
  await db.query(
    `insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
     values ($1, 'facture.droit_de_timbre', $3, 'TEST FICTIF (aucune loi réelle)', $2::date)`,
    [pack, depuis, valeurs.timbre],
  );
}

/** Les jours `centre - n` à `centre + n` (AAAA-MM-JJ). */
export async function joursAutour(db: pg.PoolClient, centre: string, n: number): Promise<string[]> {
  const { rows } = await db.query<{ j: string }>(
    "select (($1::date) + g)::text as j from generate_series(-$2::int, $2::int) g order by 1",
    [centre, n],
  );
  return rows.map((r) => r.j);
}

/**
 * L'empreinte, ligne à ligne, de toutes les colonnes de ce qui est émis : « table|clé » vers
 * le condensé de la ligne entière (to_jsonb, donc toute colonne, même ajoutée plus tard).
 */
export async function empreinte(db: pg.PoolClient): Promise<Map<string, string>> {
  const tables: Array<[string, string]> = [
    ["factures", "x.id::text"],
    ["facture_lignes", "x.facture_id::text || '#' || x.ordinal"],
    ["encaissements", "x.id::text"],
    ["releves_cabinet", "x.id::text"],
    ["releve_lignes", "x.releve_id::text || '#' || x.ordinal"],
    ["releve_factures", "x.releve_id::text"],
  ];
  const sortie = new Map<string, string>();
  for (const [t, cle] of tables) {
    const { rows } = await db.query<{ k: string; h: string }>(
      `select ${cle} as k, md5(to_jsonb(x)::text) as h from facturation.${t} x`,
    );
    for (const r of rows) sortie.set(`${t}|${r.k}`, r.h);
  }
  return sortie;
}

export interface FactureDirecte {
  nature?: "base" | "recharge" | "complement";
  /** Le premier jour de la période payée. */
  couvreDu: string;
  /** Le jour qui suit la dernière journée de la période payée. */
  couvreAu: string;
  /** Le jour du paiement : le jour du document. */
  emiseLe: string;
  taux: number;
  timbre: number;
  ht?: number;
  /** Une écriture qui corrige cette facture (un avoir) : sa date fiscale est celle de l'origine. */
  avoirDe?: string;
}

/**
 * Une facture écrite DIRECTEMENT, au taux et au timbre que l'épreuve dit : la base seule juge
 * (déclencheur `une_facture_nait_a_la_fiscalite_de_sa_periode`). Le montant de TVA est celui que
 * la facture porterait (HT × taux, au millime).
 */
export async function factureDirecte(
  db: pg.PoolClient,
  p: Pme,
  f: FactureDirecte,
): Promise<string> {
  // Un avoir porte des montants hors timbre négatifs, comme la porte de la tour les écrit.
  const ht = (f.avoirDe ? -1 : 1) * (f.ht ?? 100);
  const tva = Math.round(ht * f.taux * 1000) / 1000;
  // Un avoir ne naît que par la porte de la tour (`un_avoir_ne_nait_que_par_la_porte`, lot P5) :
  // ici l'épreuve juge la fiscalité de l'écriture, pas la porte ; elle l'ouvre le temps de
  // l'INSERT, dans la transaction de l'épreuve, puis la referme.
  if (f.avoirDe) await db.query("select set_config('malica.avoir_porte', 'ouvert', true)");
  const { rows } = await db
    .query<{ id: string }>(
      `insert into facturation.factures
       (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
        sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise,
        payeur_type, payeur_personne, destinataire_nom, nature, couvre_du, couvre_au, avoir_de)
     values ($1, $2, date_trunc('month', $3::date)::date, $4::date, $4::date + 15, 'solo', 1, 0,
             $5, $6, $7, $8, $9, (select e.devise from facturation.fiscalite_en_vigueur($3::date) e),
             'titulaire', $10, 'Selim Ben Amor', $11, $3::date, $12::date,
             $13)
     returning id`,
      [
        p.licence,
        `FISC-${randomUUID()}`,
        f.couvreDu,
        f.emiseLe,
        ht,
        f.taux,
        tva,
        f.timbre,
        Math.round((ht + tva + f.timbre) * 1000) / 1000,
        p.titulaire,
        f.avoirDe ? "avoir" : (f.nature ?? "base"),
        f.couvreAu,
        f.avoirDe ?? null,
      ],
    )
    .finally(async () => {
      if (f.avoirDe)
        await db.query("select set_config('malica.avoir_porte', '', true)").catch(() => undefined);
    });
  return rows[0]!.id;
}

/** Rejoue `corps` dans un point de reprise : un refus n'abandonne pas la transaction de l'épreuve. */
export async function refus<T>(
  db: pg.PoolClient,
  corps: () => Promise<T>,
): Promise<Error & { code?: string; detail?: string }> {
  await db.query("savepoint refus");
  try {
    await corps();
  } catch (e) {
    await db.query("rollback to savepoint refus");
    await db.query("reset role");
    return e as Error & { code?: string; detail?: string };
  }
  await db.query("rollback to savepoint refus");
  throw new Error("le refus attendu n'a pas eu lieu");
}
