/**
 * Régler des factures depuis une ligne du relevé (décision du dirigeant, 28 décembre 2026).
 *
 * L'argent est passé : le relevé le dit. Un règlement par facture, à la date de la ligne, sur le
 * compte de SA banque, puis inscrit par le chemin qui existe déjà (`office.inscrireLeReglement`) et
 * lettré à la ligne. Un règlement que la société avait déclaré se reprend au lieu de se doubler. Tout
 * tient dans la transaction de l'appel : une retenue à qualifier, un montant qui ne tombe pas juste,
 * et rien n'est écrit.
 */
import type { PropositionDeReglement, ReglementsDUneLigne } from "@malica/socle/ports/repositories";
import type { QualificationDeRetenue } from "@malica/socle/use-cases/retenue-au-reglement";
import { enUnitesExactes } from "@malica/socle/somme-decimale";
import { z } from "zod";

import type { Requete } from "../db.ts";
import { exposantDeLaDevise } from "../scan/analyse.ts";
import { propositionDeReglement } from "../scan/reglement.ts";
import { refusMetier } from "./refus-metier.ts";
import { office } from "./office.ts";
import { corrigerPaiement, enregistrerPaiement } from "./paiements.ts";

const REGLER = z.object({
  ligneId: z.string().uuid(),
  operation: z.string().nullable(),
  corrige: z.boolean(),
  reglements: z
    .array(
      z.object({
        pieceId: z.string().uuid(),
        paiementId: z.string().uuid().nullable(),
        montant: z.string().regex(/^\d+(\.\d+)?$/),
        // Lue champ par champ par `office.inscrireLeReglement`, comme depuis la pièce.
        qualification: z.custom<QualificationDeRetenue>().optional(),
      }),
    )
    .min(1),
});

const MOYEN_PAR_DEFAUT = "banque.reglement.moyen_par_defaut";
/** Le motif d'un règlement déclaré sur un autre compte (`ref.paiement_motifs_annulation`). */
const AUTRE_COMPTE = "autre_compte_bancaire";

/** Enregistre un règlement par facture, sur le compte de la ligne ; rien n'est encore inscrit. */
async function declarerLesReglements(db: Requete, brut: ReglementsDUneLigne) {
  const lu = REGLER.safeParse(brut);
  if (!lu.success) throw refusMetier("refus.ecriture.saisie");
  const { ligneId, operation, corrige, reglements } = lu.data;
  if (corrige) await reprendreLaLigne(db, ligneId);
  const { rows } = await db.query<{
    at: string;
    reference: string | null;
    compte_id: string;
    account_code: string;
    devise: string;
    pack: string | null;
    moyen: string | null;
  }>(
    `select l.at::text as at, l.reference, l.compte_id, c.account_code, c.devise, k.pack,
            coalesce((select f.moyen_code from ref.operations_bancaires o
                        join ref.familles_bancaires f on f.code = o.famille_code
                       where o.code = $2),
                     (select p.value_text from ref_socle_params_v p
                       where p.pack_version_id = k.pack and p.code = $3
                         and p.valid_from <= l.at and (p.valid_to is null or p.valid_to >= l.at)
                       order by p.valid_from desc limit 1)) as moyen
       from banque_lignes_v l
       join banque_comptes_v c on c.id = l.compte_id
      cross join lateral (select app.pack_du_dossier(l.tenant_id, l.at) as pack) k
      where l.id = $1 and l.status = 'ouverte' and app.tient_les_livres(l.tenant_id)`,
    [ligneId, operation, MOYEN_PAR_DEFAUT],
  );
  const ligne = rows[0];
  if (!ligne?.pack || !ligne.moyen) throw refusMetier("refus.banque.ecriture_impossible");
  const decimales = await exposantDeLaDevise(db, ligne.devise);

  const paiements: Array<{ id: string; qualification: QualificationDeRetenue | undefined }> = [];
  for (const r of reglements) {
    const id = r.paiementId
      ? await surLeCompteDeLaBanque(db, r.paiementId, ligne)
      : await enregistrerPaiement(db, {
          pieceId: r.pieceId,
          packId: ligne.pack,
          moyenCode: ligne.moyen,
          montantMineur: Number(enUnitesExactes(r.montant, decimales)),
          devise: ligne.devise,
          payeLe: ligne.at,
          reference: ligne.reference,
          compteBancaireId: ligne.compte_id,
        });
    paiements.push({ id, qualification: r.qualification });
  }
  return { ligneId, operation, pack: ligne.pack, paiements };
}

export async function reglerLesFactures(db: Requete, brut: ReglementsDUneLigne): Promise<void> {
  const { ligneId, operation, pack, paiements } = await declarerLesReglements(db, brut);
  const ecritures: string[] = [];
  for (const p of paiements)
    ecritures.push(await office.inscrireLeReglement(db, p.id, p.qualification));
  await db.query(`select public.banque_reglements_lettrer($1, $2::uuid[], $3, $4)`, [
    ligneId,
    ecritures,
    pack,
    operation,
  ]);
}

/**
 * Ce que `reglerLesFactures` inscrirait : les règlements s'enregistrent sous un point de sauvegarde,
 * leur écriture se compose par le même chemin que la vraie, et tout est défait.
 */
export async function apercuDesReglements(
  db: Requete,
  brut: ReglementsDUneLigne,
): Promise<PropositionDeReglement[]> {
  await db.query("savepoint apercu_des_reglements");
  const { paiements } = await declarerLesReglements(db, brut);
  const propositions: PropositionDeReglement[] = [];
  for (const p of paiements)
    propositions.push(await office.propositionDeReglement(db, p.id, p.qualification));
  await db.query("rollback to savepoint apercu_des_reglements");
  return propositions;
}

/** Les motifs d'une correction : l'écriture se délettre, puis se contre-passe (`ref.rejet_motifs`). */
const MOTIFS_D_UNE_CORRECTION = {
  delettrage: "ecriture_contre_passee",
  contre_passation: "ligne_de_releve_corrigee",
};

/** Délettrer et contre-passer l'écriture d'une ligne, et celle de sa TVA (R7) : la ligne se rouvre. */
export async function reprendreLaLigne(db: Requete, ligneId: string): Promise<void> {
  const { rows } = await db.query<{ delettrage: string; contre_passation: string }>(
    `select (select id from ref.rejet_motifs where code = $1) as delettrage,
            (select id from ref.rejet_motifs where code = $2) as contre_passation`,
    [MOTIFS_D_UNE_CORRECTION.delettrage, MOTIFS_D_UNE_CORRECTION.contre_passation],
  );
  await db.query(`select public.banque_ligne_reprendre($1, $2, $3)`, [
    ligneId,
    rows[0]!.delettrage,
    rows[0]!.contre_passation,
  ]);
}

/** Un règlement déclaré, porté au compte de cette banque s'il en visait un autre. */
async function surLeCompteDeLaBanque(
  db: Requete,
  paiementId: string,
  ligne: { account_code: string; compte_id: string },
): Promise<string> {
  const p = await propositionDeReglement(db, paiementId);
  if (!p.ok) throw refusMetier(p.raison);
  if (p.roles.get(ligne.account_code) === "tresorerie") return paiementId;
  const { rows } = await db.query<{
    moyen_code: string;
    montant_mineur: string;
    paye_le: string;
    devise: string;
    reference: string | null;
    motif: string | null;
  }>(
    `select p.moyen_code, p.montant_mineur::text, p.paye_le::text, p.devise, p.reference,
            (select m.id from ref.paiement_motifs_annulation m where m.code = $2) as motif
       from paiements_v p where p.id = $1`,
    [paiementId, AUTRE_COMPTE],
  );
  const declare = rows[0];
  if (!declare?.motif) throw refusMetier("refus.introuvable.paiement");
  return corrigerPaiement(db, {
    paiementId,
    motifId: declare.motif,
    moyenCode: declare.moyen_code,
    montantMineur: Number(declare.montant_mineur),
    payeLe: declare.paye_le,
    devise: declare.devise,
    reference: declare.reference,
    compteBancaireId: ligne.compte_id,
  });
}
