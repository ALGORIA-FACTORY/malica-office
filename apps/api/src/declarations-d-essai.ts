/**
 * Les déclarations de TVA d'un dossier d'essai : son calendrier, la case, le calcul du mois, le dépôt
 * et son PDF, par les vraies portes.
 */
import { randomUUID } from "node:crypto";

import type {
  DeclarationDeTva,
  Echeance,
  TvaADeclarer,
  TvaDeLaPiece,
} from "@malica/socle/ports/repositories";

import type { Utilisateur } from "./auth.ts";
import { sousIdentiteDuServeur } from "./db.ts";
import { AVANT, type ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";
import { JOUR_D_ESSAI } from "./scan/lecture-d-essai.ts";

type Essais = Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;

export async function suivreLesDeclarations(
  essais: Essais,
  s: Awaited<ReturnType<Essais["monter"]>>,
  mois: readonly string[],
) {
  const { admin, rpc, packId } = essais;
  const { rows } = await admin.query<{ code: string }>(
    `select code from ref.fiscal_obligations
      where jurisdiction = 'TN' and exige_assujettissement_tva and document_type is not null
      order by code limit 1`,
  );
  for (const m of mois)
    await admin.query(
      `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id)
       values ($1, $2, 'TVA', $3,
               (to_date($3 || '-20', 'YYYY-MM-DD') + interval '1 month')::date, $4)
       on conflict do nothing`,
      [s.pme, rows[0]!.code, m, packId],
    );
  const caseDe = (id: string, qui: Utilisateur = s.expert) =>
    rpc(qui, "office.tvaDeLaPiece", id) as Promise<TvaDeLaPiece | null>;
  const prendre = (id: string, mois: string | null, qui: Utilisateur = s.expert) =>
    rpc(qui, "office.prendreDansLaDeclaration", id, mois);
  const aDeclarer = (mois: string) =>
    rpc(s.expert, "office.tvaADeclarer", s.pme, mois) as Promise<TvaADeclarer>;
  const registre = (qui: Utilisateur = s.dirigeant) =>
    rpc(qui, "office.declarationsDeTva", s.pme) as Promise<DeclarationDeTva[]>;
  const echeance = async (mois: string) =>
    ((await rpc(s.expert, "collab.echeances", [s.pme])) as Echeance[]).find(
      (e) => e.estTva && e.period === mois,
    )!;
  /** Le dépôt et son PDF ; `tva` corrige les montants proposés par le calcul. */
  const declarer = async (mois: string, tva: Record<string, unknown> | null = {}) => {
    const c = await aDeclarer(mois);
    const { pieceId } = (await rpc(s.expert, "collab.deposerDocument", {
      clientId: s.pme,
      type: "declaration_impot",
      echeanceId: (await echeance(mois)).id,
      visible: true,
      idempotencyKey: randomUUID(),
      tva: tva && {
        collectee: c.collectee,
        deductible: c.deductible,
        credit: c.credit ?? "0",
        deposeeLe: JOUR_D_ESSAI,
        ...tva,
      },
    })) as { pieceId: string };
    return pieceId;
  };
  const sceller = (piece: string) =>
    sousIdentiteDuServeur(s.expert.id, (db) =>
      db.query("select public.capture_sceller_empreinte($1, $2)", [
        piece,
        piece.replaceAll("-", "").padEnd(64, "0"),
      ]),
    );
  return { caseDe, prendre, aDeclarer, registre, echeance, declarer, sceller };
}

/** Une ligne : le compte (un rôle, ou le compte d'achat ou de vente), débit, crédit, taux. */
export type LigneDEssai = readonly [compte: string, debit: number, credit: number, taux?: string];

export async function ecrituresSansPiece(
  { admin, packId }: Essais,
  s: Pick<Awaited<ReturnType<Essais["monter"]>>, "pme" | "expert">,
) {
  const { rows: roles } = await admin.query<{ role: string; compte: string }>(
    `select role_code as role, account_code as compte from ref.role_bindings
      where pack_version_id = $1 and account_code is not null
     union all
     select document_kind, main_account from ref.account_mappings
      where pack_version_id = $1 and tax_code = 'TVA19'`,
    [packId],
  );
  const compte = Object.fromEntries(roles.map((r) => [r.role, r.compte]));
  /** Une écriture inscrite sans pièce, comme le font la cession et le relevé. */
  return async (libelle: string, lignes: readonly LigneDEssai[], jour = AVANT.le) => {
    const db = await admin.connect();
    try {
      await db.query("begin");
      const { rows } = await db.query<{ id: string }>(
        `insert into socle.ecritures (tenant_id, vis, journal, date_ecriture, devise, libelle,
                                      pack_version_id, status, created_by)
         select o.id, 'partage', (select min(j.journal_code) from ref.entry_templates j), $2,
                o.currency, $3, $4, 'proposee', $5
           from identity.organizations o where o.id = $1
         returning id`,
        [s.pme, jour, libelle, packId, s.expert.id],
      );
      for (const [i, [role, debit, credit, taux]] of lignes.entries())
        await db.query(
          `insert into socle.ecriture_lignes (ecriture_id, tenant_id, ordinal, account_code,
                                              libelle, debit, credit, tax_code)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [rows[0]!.id, s.pme, i + 1, compte[role], libelle, debit, credit, taux ?? null],
        );
      await db.query(
        `update socle.ecritures set status = 'booked', booked_by = $2, booked_at = now()
          where id = $1`,
        [rows[0]!.id, s.expert.id],
      );
      await db.query("commit");
      return rows[0]!.id;
    } catch (e) {
      await db.query("rollback");
      throw e;
    } finally {
      db.release();
    }
  };
}
