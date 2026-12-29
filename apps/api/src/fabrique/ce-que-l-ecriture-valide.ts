/**
 * Ce que l'écriture validée par le comptable dit des DROITS et des CODES DE TAUX d'une pièce.
 *
 * Une recette apprise sans eux rend une facture sans ventilation de TVA ni timbre (revue du moteur,
 * EC-05). Ils viennent de l'écriture vivante, et non de la lecture : la comptabilité a le dernier
 * mot. Chaque ligne est rangée par `app.nature_des_comptes` (le référentiel, sous les comptes que
 * le cabinet a arrêtés) ; aucun compte, aucun code n'est écrit ici (R4).
 *
 * Un droit PORTÉ AU COÛT (réglage du FODEC) est inscrit au compte de la charge : il se reconnaît
 * alors comme le fait l'avoir (`ecriture-d-avoir.ts`), à sa ligne de charge sans code de taxe qui
 * porte son libellé.
 */
import { referentiel } from "../depots/referentiel.ts";
import type { Requete } from "../db.ts";

export interface EcritureValidee {
  /** Le montant de chaque droit hors TVA, par code du référentiel, dans la devise de la pièce. */
  droits: ReadonlyMap<string, string>;
  /** Les codes de taux des lignes ; à défaut de ligne de TVA, ceux que le jugement a retenus. */
  codesDeTaux: readonly string[];
}

/** `null` : la pièce ne porte aucune écriture vivante, donc rien n'est validé. */
export async function ceQueLEcritureValide(
  db: Requete,
  piece: { id: string; tenantId: string; documentKind: string | null },
  droitsLus: ReadonlyArray<{ code?: unknown; label?: unknown }>,
): Promise<EcritureValidee | null> {
  const { rows: ecritures } = await db.query<{ id: string; pack: string; jour: string }>(
    `select e.id, e.pack_version_id as pack, to_char(e.date_ecriture, 'YYYY-MM-DD') as jour
       from ecritures_v e
      where e.piece_id in (select app.versions_de_la_piece($1))
        and e.nature = 'piece' and app.ecriture_vivante(e.id)
      limit 1`,
    [piece.id],
  );
  const e = ecritures[0];
  if (!e) return null;

  // Les libellés sous lesquels l'écriture nomme un droit : l'imprimé, sinon celui du pack.
  const libelles = [
    ...droitsLus.flatMap((d) =>
      typeof d.code === "string" && typeof d.label === "string" && d.label !== ""
        ? [{ code: d.code, libelle: d.label }]
        : [],
    ),
    ...(await referentiel.fiscalCharges(db, e.pack, "fr", e.jour))
      .filter((c) => c.documentKind === piece.documentKind)
      .map((c) => ({ code: c.code, libelle: c.label })),
  ];

  const [{ rows: droits }, { rows: taux }] = await Promise.all([
    db.query<{ code: string; montant: string }>(
      `with l as (
         select account_code, libelle, tax_code,
                case when devise_origine is null then debit - credit
                     else sign(debit - credit) * abs(montant_origine) end as montant
           from ecriture_lignes_v where ecriture_id = $1),
       range as (
         select l.montant,
                coalesce(n.droit_code,
                         case when n.nature = 'base' and l.tax_code is null
                              then (select x.code from unnest($6::text[], $7::text[]) x(code, libelle)
                                     where x.libelle = l.libelle limit 1) end) as code
           from l
           join app.nature_des_comptes(
                  (select g.cabinet_org_id from engagements_v g
                    where g.pme_org_id = $2 and g.status = 'actif' limit 1),
                  $2, $3::uuid, $4, $5::date,
                  array(select distinct account_code from l)) n on n.account_code = l.account_code)
       select code, trim_scale(abs(sum(montant)))::text as montant
         from range where code is not null
        group by code having sum(montant) <> 0 order by code`,
      [
        e.id,
        piece.tenantId,
        e.pack,
        piece.documentKind,
        e.jour,
        libelles.map((x) => x.code),
        libelles.map((x) => x.libelle),
      ],
    ),
    db.query<{ code: string }>(
      `select distinct l.tax_code as code
         from ecriture_lignes_v l
         join ref_tva_rates_v r on r.code = l.tax_code and r.pack_version_id = $2 and r.sens = 'tous'
        where l.ecriture_id = $1 order by 1`,
      [e.id, e.pack],
    ),
  ]);
  return {
    droits: new Map(droits.map((d) => [d.code, d.montant])),
    codesDeTaux:
      taux.length > 0 ? taux.map((t) => t.code) : await codesDeTauxDuJugement(db, piece.id, e.pack),
  };
}

/**
 * Les codes de taux que le JUGEMENT a retenus, quand l'écriture n'en porte aucun : une TVA nulle ou
 * non déductible n'a pas de ligne, et la charge n'a alors pas de code. Le traitement comptable ne
 * change pas le taux du papier. Le code déduit ou choisi par une personne l'emporte sur le code lu,
 * comme dans la proposition que le comptable a validée.
 */
async function codesDeTauxDuJugement(db: Requete, pieceId: string, pack: string) {
  const { rows } = await db.query<{ code: string }>(
    `with x as (select id, payload from extractions_v
                 where piece_id = $1 order by created_at desc limit 1),
     a as (select y.normalisation from capture.analyses y join x on y.extraction_id = x.id
            order by y.created_at desc limit 1),
     deduits as (select d->>'champ' as champ, d->>'valeur' as code
                   from a cross join lateral
                        jsonb_array_elements(coalesce(a.normalisation->'deduits', '[]'::jsonb)) d
                  where d->>'champ' ~ '^lines\\[[0-9]+\\]\\.tax_code$'),
     lus as (select format('lines[%s].tax_code', l.ordinality - 1) as champ,
                    l.value->>'tax_code' as code
               from x cross join lateral
                    jsonb_array_elements(coalesce(x.payload->'lines', '[]'::jsonb))
                    with ordinality l),
     retenus as (select code from deduits
                 union select code from lus where champ not in (select champ from deduits))
     select distinct r.code from retenus r
       join ref_tva_rates_v t on t.code = r.code and t.pack_version_id = $2 order by 1`,
    [pieceId, pack],
  );
  return rows.map((r) => r.code);
}
