/**
 * La TVA d'un achat que personne n'a encore comptabilisé se déduit comme son écriture la déduira
 * (CTVA art. 9-II et 10).
 *
 * La TVA du mois compte aussi les pièces lues, en estimation. Leur taxe s'y déduisait en entier :
 * une société assujettie en partie lisait un crédit qu'elle n'a pas, et la réparation d'une voiture
 * de tourisme diminuait la TVA à payer jusqu'à sa comptabilisation. La règle est celle de la
 * proposition d'écriture (`laTvaAuCout`, `tvaAuCout`), avec les mêmes faits : la fiche fiscale, les
 * articles que le jugement a reconnus, l'usage du véhicule que la comptabilité a dit.
 *
 * Une pièce prise en charge pèse déjà des montants de son écriture : elle n'est pas touchée.
 */
import { ExtractV1 } from "@malica/socle/contracts/extract.v1";
import { D, sum, toFixedStr } from "@malica/socle/domain/decimal";
import { enUnitesExactes } from "@malica/socle/somme-decimale";
import { tvaAuCout, type TvaAuCout } from "@malica/socle/use-cases/tva-non-deductible";

import type { Requete } from "../db.ts";
import { lireLeRegimeDeTva, lireLesDevises } from "../scan/analyse.ts";
import {
  comptesDesArticlesDAchat,
  enListe,
  laTvaAuCout,
  lireLaTvaAuCout,
} from "../scan/proposition.ts";
import { vientDeLEcriture } from "./tva-des-montants-corriges.ts";

/** Les deux comptes d'une lecture : sa base et sa taxe. Aucun n'est écrit nulle part. */
const [BASE, TAXE] = ["base", "taxe"] as const;

/** La règle de chaque achat lu, par pièce ; absente quand toute sa taxe se déduit. */
export async function tvaNonDeduiteDesLectures(
  db: Requete,
  tenantId: string,
  lignes: ReadonlyArray<{ pieceId: string; extract: unknown }>,
): Promise<{
  regles: Map<string, TvaAuCout>;
  decimalesDe: (devise: string) => number | null;
}> {
  const achats = new Map(
    lignes.flatMap((l) => {
      const lu = ExtractV1.safeParse(l.extract);
      return !vientDeLEcriture(l.extract) &&
        lu.success &&
        lu.data.document_kind === "facture_achat" &&
        lu.data.lines.some((x) => !D(x.vat_amount).isZero())
        ? [[l.pieceId.toLowerCase(), lu.data] as const]
        : [];
    }),
  );
  const trouvees = new Map<string, TvaAuCout>();
  const sansRegle = { regles: trouvees, decimalesDe: () => null };
  if (achats.size === 0) return sansRegle;
  const { nonAssujetti, prorata } = await lireLeRegimeDeTva(db, tenantId);
  // Un dossier non assujetti ne déduit rien : ses écrans ne montrent aucune TVA du mois.
  if (nonAssujetti) return sansRegle;
  const { rows } = await db.query<{
    piece_id: string;
    pack: string;
    articles: unknown;
    usage: string | null;
    vehicule: boolean;
  }>(
    `with
     -- Les natures dont la catégorie d'immobilisation suit l'usage dit : un véhicule.
     suivent as materialized (
       select f.pack_version_id, f.code from ref.charge_familles f
        where f.bien is not null and f.immo_categorie is null and f.valid_to is null),
     -- Une seule fois choisie dans le dossier, elle peut valoir pour les autres pièces.
     choisie as materialized (
       select exists (select 1 from capture.familles_choisies c
                       where c.tenant_id = $2 and c.famille_code in (select code from suivent)) as oui)
     select x.id as piece_id, a.pack_version_id as pack,
            app.precision_dite(x.id, 'usage_du_vehicule') as usage, k.articles,
            coalesce(k.biens, false) or (select oui from choisie) as vehicule
       from unnest($1::uuid[]) as x(id)
       join lateral (select y.pack_version_id, y.controles from capture.analyses y
                      where y.piece_id = x.id order by y.created_at desc limit 1) a on true
      cross join lateral (
        select max(c -> 'preuves' ->> 'articles')
                 filter (where c ->> 'code' = 'tva_exclue_a_trancher')::jsonb as articles,
               bool_or(jsonb_typeof(c -> 'preuves' -> 'biens') = 'array') as biens
          from jsonb_array_elements(case when jsonb_typeof(a.controles) = 'array'
                                         then a.controles else '[]'::jsonb end) c) k`,
    [[...achats.keys()], tenantId],
  );
  if (rows.length === 0) return sansRegle;
  const natures = await comptesDesArticlesDAchat(
    db,
    rows.filter((r) => r.vehicule).map((r) => r.piece_id),
  );
  const devises = await lireLesDevises(db);
  const decimalesDe = (devise: string) => devises.find((d) => d.code === devise)?.decimales ?? null;
  const regles = new Map<string, Awaited<ReturnType<typeof lireLaTvaAuCout>>>();
  for (const r of rows) {
    const lu = achats.get(r.piece_id)!;
    const exposant = decimalesDe(lu.currency);
    if (exposant === null) continue;
    const cle = `${r.pack}|${lu.document_date}`;
    if (!regles.has(cle))
      regles.set(cle, await lireLaTvaAuCout(db, r.pack, lu.document_date, prorata));
    const siennes = regles.get(cle);
    if (!siennes) continue;
    const unites = (montants: string[]) => {
      try {
        return Number(enUnitesExactes(toFixedStr(sum(montants).abs(), exposant), exposant));
      } catch {
        return 0;
      }
    };
    const { regle } = laTvaAuCout({
      regles: siennes,
      usageDit: r.usage,
      vises: [
        ...enListe(r.articles),
        ...(natures.get(r.piece_id) ?? []).flatMap((a) =>
          a.vehicule && a.designation ? [a.designation] : [],
        ),
      ],
      lignes: [...new Set(lu.lines.map((l) => l.tax_code))].map((code) => {
        const siens = lu.lines.filter((l) => l.tax_code === code);
        return {
          code,
          ht: unites(siens.map((l) => l.base_ht)),
          tva: unites(siens.map((l) => l.vat_amount)),
          comptes: [BASE],
        };
      }),
      articles: lu.articles.map((a) => ({ ...a, compte: BASE })),
      exposant,
    });
    if (regle) trouvees.set(r.piece_id, regle);
  }
  return { regles: trouvees, decimalesDe };
}

/**
 * L'extrait dont la taxe ne garde que sa part déduite, au contrat d'une pièce comptabilisée : la
 * part exclue passe, taxe comprise, au code de la TVA non déductible, et la déclaration en ôte la
 * taxe. Le reste du prorata est un coût, sans base à déclarer.
 */
export function avecLaSeuleTvaDeduite(
  extract: unknown,
  regle: TvaAuCout | undefined,
  decimalesDe: (devise: string) => number | null,
): unknown {
  const lu = regle ? ExtractV1.safeParse(extract) : null;
  if (!regle || !lu?.success) return extract;
  const decimales = decimalesDe(lu.data.currency);
  if (decimales === null) return extract;
  let taxeAuCout = D(0);
  const lines = lu.data.lines.flatMap((l) => {
    const [base, taxe] = [D(l.base_ht), D(l.vat_amount)];
    if (taxe.isZero() || base.isZero()) return [l];
    // Un avoir retranche : le partage se fait sur ses montants, et le signe leur revient.
    const signe = taxe.isNegative() ? -1 : 1;
    const parts = tvaAuCout(
      [
        { account_code: BASE, debit: toFixedStr(base.abs(), decimales) },
        { account_code: TAXE, debit: toFixedStr(taxe.abs(), decimales) },
      ].map((x) => ({ ...x, label: l.label, credit: "0", tax_code: l.tax_code })),
      (compte) => compte === TAXE,
      regle,
      decimales,
    );
    const montant = (garde: (p: (typeof parts)[number]) => boolean) =>
      sum(parts.filter(garde).map((p) => p.debit)).times(signe);
    const deduite = montant((p) => p.account_code === TAXE);
    const exclu = montant((p) => p.motif_tva === regle.motif && p.motif_tva !== undefined);
    const gardee = montant((p) => p.account_code === BASE && p.tax_code !== regle.code);
    const taxeExclue = exclu.minus(base.minus(gardee));
    if (!exclu.isZero()) taxeAuCout = taxeAuCout.plus(taxeExclue);
    const ecrire = (d: typeof base) => toFixedStr(d, decimales);
    return [
      ...(gardee.isZero()
        ? []
        : [
            {
              ...l,
              base_ht: ecrire(gardee),
              vat_amount: ecrire(deduite),
              ttc: ecrire(gardee.plus(deduite)),
            },
          ]),
      ...(exclu.isZero()
        ? []
        : [
            {
              ...l,
              tax_code: regle.code,
              base_ht: ecrire(exclu),
              vat_amount: ecrire(D(0)),
              ttc: ecrire(exclu),
            },
          ]),
    ];
  });
  return {
    ...lu.data,
    lines,
    ...(taxeAuCout.isZero()
      ? {}
      : { vat_non_deductible: { [regle.code]: toFixedStr(taxeAuCout, decimales) } }),
  };
}
