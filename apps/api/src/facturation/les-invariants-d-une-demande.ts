/**
 * Ce qu'une licence doit tenir quand toutes ses demandes sont payées (règle du CEO, 25, 27 et
 * 28 novembre 2026 ; le jour couvert est celui de la période payée effective, R2) : on paie d'abord, la facture naît au paiement, elle vaut ce qui a été
 * encaissé, aucun jour n'est payé deux fois, aucun n'est servi sans paiement, et jamais une
 * facture non réglée ne coexiste avec un solde créditeur.
 *
 * Une fonction, lue par toutes les épreuves qui balaient des jours : elle rend les
 * manquements en clair, à la manière du balayage de `une-montee-ne-double-aucun-jour`.
 */
import type pg from "pg";

interface Paiement {
  id: string;
  ttc: string;
  impute: string;
}

/**
 * Les manquements de la licence, lus en administrateur, une fois toutes ses demandes payées.
 * `depuis` est le premier jour jugé : aujourd'hui, ou la veille pour un devis d'hier. Les
 * places ne sont pas datées (T10 de la recette du 28 novembre 2026) : avant le jour d'un
 * changement de places, le « dû » relu compterait des places qui n'étaient pas là, et un
 * jour passé ne se juge pas.
 */
export async function manquements(
  db: pg.PoolClient,
  licence: string,
  depuis: string,
): Promise<string[]> {
  await db.query("reset role");
  const m: string[] = [];

  // 1. Chaque demande payée se retrouve, au millime, dans des factures : rien d'encaissé n'est
  //    resté sans facture (jamais de trop-perçu), rien n'est impute de plus que ce qui a été payé.
  const { rows: paiements } = await db.query<Paiement>(
    `select p.id, p.montant_ttc::text as ttc,
            coalesce((select sum(en.montant) from facturation.paiement_imputations i
                        join facturation.encaissements en on en.id = i.encaissement_id
                       where i.paiement_id = p.id), 0)::text as "impute"
       from facturation.paiements_en_ligne p
       join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
      where p.licence_id = $1 and p.objet = 'montee_demandee' and v.etat = 'paye'`,
    [licence],
  );
  for (const p of paiements) {
    if (Number(p.impute) !== Number(p.ttc)) {
      m.push(`paiement ${p.ttc} : ${p.impute} seulement porté par des factures`);
    }
  }

  // 2. Aucune facture non réglée, et jamais un solde créditeur : l'un ou l'autre seul serait
  //    déjà un défaut quand tout a été payé ; les deux ensemble sont le cas à ne jamais voir.
  const { rows: restes } = await db.query<{ numero: string; reste: string }>(
    `select f.numero, e.reste_du::text as reste
       from facturation.factures f
       join facturation.encours_v e on e.facture_id = f.id
      where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.nature <> 'recharge'
        and f.avoir_de is null and f.statut <> 'annulee' and e.reste_du > 0`,
    [licence],
  );
  const { rows: solde } = await db.query<{ s: string }>(
    "select facturation.solde_crediteur($1)::text as s",
    [licence],
  );
  for (const r of restes) m.push(`facture ${r.numero} : reste dû ${r.reste}`);
  if (Number(solde[0]!.s) > 0) m.push(`solde créditeur ${solde[0]!.s}`);
  if (restes.length > 0 && Number(solde[0]!.s) > 0) {
    m.push("une facture non réglée ET un solde créditeur sur la même licence");
  }

  // 3. Jour par jour, ce qui est facturé est ce qui est dû : plus, c'est un jour payé deux
  //    fois ; moins, c'est un service sans paiement. Du jour jugé à la fin de la dernière facture.
  const { rows: jours } = await db.query<{ j: string; du: string; couvert: string }>(
    `select j::date::text as j,
            coalesce((select part_ht from facturation.part_du_titulaire_le($1, j::date)), 0)::text as du,
            coalesce((select p.prix_cycle_ht - p.part_cabinet_ht
                        from facturation.periode_effective($1, j::date) p
                       where not p.annuelle), 0)::text as couvert
       from generate_series(
              (select min(f.couvre_du) from facturation.factures f
                where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.ancre is not null),
              (select max(f.couvre_au) - 1 from facturation.factures f
                where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.ancre is not null),
              interval '1 day') j
      where j::date >= $2::date`,
    [licence, depuis],
  );
  for (const r of jours) {
    if (Number(r.couvert) !== Number(r.du)) {
      m.push(`jour ${r.j} : facturé ${r.couvert} pour ${r.du} dû`);
    }
  }
  return m;
}

/** Le TTC de toutes les factures du titulaire (hors recharge), et ce qui en est encaissé. */
export async function totaux(
  db: pg.PoolClient,
  licence: string,
): Promise<{ facture: number; encaisse: number }> {
  await db.query("reset role");
  const { rows } = await db.query<{ f: string; e: string }>(
    `select coalesce(sum(f.montant_ttc), 0)::text as f,
            coalesce(sum(f.montant_ttc - e.reste_du), 0)::text as e
       from facturation.factures f
       join facturation.encours_v e on e.facture_id = f.id
      where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.nature <> 'recharge'
        and f.avoir_de is null and f.statut <> 'annulee'`,
    [licence],
  );
  return { facture: Number(rows[0]!.f), encaisse: Number(rows[0]!.e) };
}
