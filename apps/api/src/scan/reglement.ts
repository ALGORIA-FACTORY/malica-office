import { depuisUniteMineure, enUnitesExactes } from "@malica/socle/somme-decimale";
/** Règlement composé à partir des faits et d'une qualification fiscale explicite. */
import {
  construireReglement,
  ReglementIncomplet,
  type EcritureDeReglement,
  type RetenueDuReglement,
} from "@malica/socle/use-cases/ecriture-de-reglement";
import { D, toFixedStr } from "@malica/socle/domain/decimal";
import { refusAvecValeurs } from "@malica/socle/refus-a-dire";
import { contrepartieDuDocument } from "@malica/socle/domain/contrepartie";
import { referenceDuDocument } from "@malica/socle/use-cases/libelle-de-piece";
import {
  completerLaQualification,
  constaterLaRetenue,
  reconnaitreLaRetenueImprimee,
  RetenueNonQualifiee,
  type QualificationDeRetenue,
  type TauxDeRetenue,
  type TauxDeTva,
  type ConstatDeRetenue,
} from "@malica/socle/use-cases/retenue-au-reglement";

import type { ChangeDUnReglement, CoursASaisir } from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";

import { exposantDeLaDevise, lireLeRegimeDeTva } from "./analyse.ts";

export type PropositionDeReglement =
  | {
      ok: true;
      ecriture: EcritureDeReglement;
      /** Le rôle de chaque compte du règlement ; une retenue ou un effet n'en a pas. */
      roles: ReadonlyMap<string, "tresorerie" | "fournisseur" | "client">;
      packVersionId: string;
      pieceId: string;
      /** Ce que le règlement dit de la retenue à la source. */
      retenue: ConstatDeRetenue;
      /** La qualification telle qu'elle s'inscrit : la TVA due et l'assiette y sont calculées. */
      qualification: QualificationDeRetenue | undefined;
      tauxDisponibles: TauxDeRetenue[];
      tauxDeTva: TauxDeTva[];
      /** La facture porte une TVA : la retenir en plus la déduirait deux fois. */
      factureAvecTva: boolean;
      ttc: string | null;
      paye: string;
      /**
       * La retenue que la FACTURE imprime, reconnue à un taux du référentiel
       * (`reconnaitreLaRetenueImprimee`) : une proposition que l'écran du
       * comptable pré-remplit, jamais une qualification.
       */
      retenueLue: { code: string; assiette: string; montant: string } | null;
      /** La retenue que la facture imprime et que ce règlement n'a pas gardée ; null sinon. */
      retenueNonGardee: string | null;
      /** Un règlement en devise : les deux cours et l'écart. Null dans la devise du dossier. */
      change: ChangeDUnReglement | null;
    }
  | Refus;

interface Refus {
  ok: false;
  raison: string;
  coursASaisir?: CoursASaisir;
  coursDeLaFacture?: ChangeDUnReglement["coursDeLaFacture"];
}

/** Le rôle du compte de retenue, selon le sens : opérée à l'achat, subie à la vente. */
const ROLE_DE_LA_RETENUE = {
  facture_achat: "RETENUE_SOURCE_OPEREE",
  facture_vente: "RETENUE_SOURCE_SUBIE",
} as const;

/** Plusieurs comptes possibles pour un même rôle : la base ne choisit pas au hasard. */
export const AMBIGU = Symbol("ambigu");

/**
 * Le compte d'un rôle, à trois niveaux comme partout : le dossier, la
 * comptabilité qui le mandate, puis le défaut fourni (le compte du moyen de
 * paiement) ou, à défaut, le pack. Une seule lecture pour la trésorerie et
 * les retenues : deux surcharges contradictoires sont refusées, jamais
 * départagées par l'ordre d'une requête. La lecture est celle de la base
 * (`app.comptes_du_role`), que le contrôle d'un règlement inscrit relit aussi
 * (lot S5b) : la proposition et son contrôle ne peuvent pas diverger.
 */
export async function compteDuRole(
  db: Requete,
  tenantId: string,
  role: string,
  packVersionId: string,
  defaut: string | null,
): Promise<string | null | typeof AMBIGU> {
  const { rows } = await db.query<{ compte: string | null }>(
    `select compte from app.comptes_du_role($1, $2, $3, $4::text) as compte`,
    [tenantId, role, packVersionId, defaut],
  );
  return rows.length === 1 ? rows[0]!.compte : AMBIGU;
}

/** Les comptes de plusieurs rôles, en une lecture : un rôle sans compte, ou à deux, n'y est pas. */
export async function comptesDesRoles(
  db: Requete,
  tenantId: string,
  roles: readonly string[],
  packVersionId: string,
): Promise<ReadonlyMap<string, string>> {
  const { rows } = await db.query<{ role: string; compte: string }>(
    `select r.role, min(c.compte) as compte
       from (select distinct unnest($2::text[]) as role) r
      cross join lateral app.comptes_du_role($1, r.role, $3, null) as c(compte)
      group by r.role having count(*) = 1 and min(c.compte) is not null`,
    [tenantId, [...roles], packVersionId],
  );
  return new Map(rows.map((r) => [r.role, r.compte]));
}

/** Un règlement en devise, dans les livres : ce que la base a calculé, et ce que l'écran montre. */
interface ReglementConverti {
  ok: true;
  compteTiers: string;
  detteTotale: string;
  dette: string;
  tresorerie: string;
  decimales: number;
  tauxUnitaire: string;
  coursId: string;
  comptes: {
    comptePerte: string;
    compteGain: string;
    libellePerte: string;
    libelleGain: string;
  };
  vue: Omit<ChangeDUnReglement, "ecart">;
}

/**
 * La conversion d'un règlement en devise : `app.reglement_converti`, la même que relit le contrôle
 * de l'écriture inscrite. Un refus dit ce qui manque, la facture au journal ou le cours du jour.
 */
async function convertirLeReglement(
  db: Requete,
  tenantId: string,
  paiementId: string,
  packVersionId: string,
  /** L'impôt retenu, dans la devise du règlement : il éteint la dette avec l'argent. */
  retenu = "0",
): Promise<ReglementConverti | Refus> {
  const { rows } = await db.query<{
    devise: string;
    vers_devise: string;
    jour: string;
    source: string | null;
    cours_id: string | null;
    date_du_cours: string | null;
    taux: string | null;
    unite: number | null;
    taux_unitaire: string | null;
    decimales: number;
    compte_tiers: string | null;
    dette_totale: string | null;
    dette: string | null;
    tresorerie: string | null;
    cours_facture: string | null;
    cours_facture_date: string | null;
    exercice_clos_depuis: boolean | null;
    reevaluee: boolean | null;
    rien_a_rendre: boolean;
  }>(
    `select c.devise, c.vers_devise, c.jour::text, c.source, c.cours_id, c.date_du_cours::text,
            trim_scale(c.taux)::text as taux, c.unite,
            trim_scale(c.taux_unitaire)::text as taux_unitaire, d.exposant as decimales,
            v.compte_tiers, v.dette_totale::text, v.dette::text, v.tresorerie::text,
            trim_scale(round(v.cours_facture, 6))::text as cours_facture,
            v.cours_facture_date::text, v.exercice_clos_depuis, v.reevaluee,
            -- L'avoir inscrit ne laisse plus tant à rendre : il a réduit ce que devait sa facture.
            v.dette is null and (select app.est_un_avoir(p.piece_id)
                                        and app.compte_du_tiers_inscrit(p.piece_id, null, null)
                                            is not null
                                   from paiements_v p where p.id = $1) as rien_a_rendre
       from app.cours_du_reglement($1) c
       join ref.devises d on d.code = c.vers_devise
       left join app.reglement_converti($1, $2::numeric) v on true`,
    [paiementId, retenu],
  );
  const r = rows[0];
  if (!r) return { ok: false, raison: "refus.ecriture.reglement_introuvable" };
  if (!r.compte_tiers || !r.dette || !r.dette_totale || !r.cours_facture)
    return {
      ok: false,
      raison: r.rien_a_rendre
        ? "refus.ecriture.reglement_trop_regle"
        : "refus.ecriture.reglement_facture_d_abord",
    };
  if (!r.source) return { ok: false, raison: "refus.ecriture.reglement_sans_regle_de_change" };
  const coursDeLaFacture = { taux: r.cours_facture, date: r.cours_facture_date };
  if (!r.cours_id || !r.tresorerie || !r.taux || !r.taux_unitaire || !r.date_du_cours)
    return {
      ok: false,
      raison: "refus.ecriture.reglement_cours_a_saisir",
      coursASaisir: {
        devise: r.devise,
        versDevise: r.vers_devise,
        jour: r.jour,
        source: r.source,
      },
      coursDeLaFacture,
    };
  const [perte, gain] = await Promise.all([
    compteDuRole(db, tenantId, "PERTE_CHANGE", packVersionId, null),
    compteDuRole(db, tenantId, "GAIN_CHANGE", packVersionId, null),
  ]);
  if (perte === AMBIGU || gain === AMBIGU)
    return {
      ok: false,
      raison: "refus.ecriture.reglement_comptes_de_change",
    };
  const { rows: noms } = await db.query<{ code: string; libelle: string }>(
    `select code, libelle from ref.account_roles where code in ('PERTE_CHANGE', 'GAIN_CHANGE')`,
  );
  const nom = (role: string) => noms.find((x) => x.code === role)?.libelle ?? role;
  return {
    ok: true,
    compteTiers: r.compte_tiers,
    detteTotale: r.dette_totale,
    dette: r.dette,
    tresorerie: r.tresorerie,
    decimales: Number(r.decimales),
    tauxUnitaire: r.taux_unitaire,
    coursId: r.cours_id,
    comptes: {
      comptePerte: perte ?? "",
      compteGain: gain ?? "",
      libellePerte: nom("PERTE_CHANGE"),
      libelleGain: nom("GAIN_CHANGE"),
    },
    vue: {
      devise: r.devise,
      versDevise: r.vers_devise,
      coursDeLaFacture,
      cours: {
        taux: r.taux,
        unite: Number(r.unite),
        date: r.date_du_cours,
        source: r.source,
      },
      exerciceClosDepuis: r.exercice_clos_depuis === true,
      reevaluee: r.reevaluee === true,
      detteTotale: r.dette_totale,
    },
  };
}

export async function propositionDeReglement(
  db: Requete,
  paiementId: string,
  qualification?: QualificationDeRetenue,
): Promise<PropositionDeReglement> {
  const { rows } = await db.query<{
    piece_id: string;
    /**
     * La photo courante de la pièce : celle qui en a remplacé l'ancienne, ou
     * la pièce elle-même. C'est SA lecture et SON écriture qui disent le sens,
     * le TTC et le tiers — jamais l'ancienne lecture (« Malica sans blocage »).
     * L'écriture du règlement reste sur la pièce du règlement (`piece_id`).
     */
    piece_courante: string;
    tenant_id: string;
    moyen_code: string;
    montant_mineur: string | null;
    devise: string;
    paye_le: string | null;
    reference: string | null;
    eteint: boolean;
    pack_version_id: string;
    /** Le côté de la pièce : son tiers, ses taux, ses retenues. */
    cote: "facture_achat" | "facture_vente" | null;
    /** Où va l'argent : à l'inverse du côté pour un avoir, que l'autre partie rembourse. */
    sens: "facture_achat" | "facture_vente" | null;
    tresorerie_account: string | null;
    role_tresorerie: string | null;
    /** Le moyen fait-il bouger l'argent ? Une traite ouvre un effet, pas la trésorerie. */
    est_tresorerie: boolean;
    journal_code: string | null;
    moyen_libelle: string;
    /** Le compte de la banque où l'argent est passé, quand une ligne de relevé l'a dit. */
    compte_de_la_banque: string | null;
  }>(
    `select p.piece_id, pi.id as piece_courante, pi.tenant_id, p.moyen_code, p.montant_mineur, p.devise,
            p.paye_le::text as paye_le, p.reference, p.eteint, p.pack_version_id,
            s.cote, s.sens,
            case when s.sens = 'facture_vente' then m.tresorerie_account_vente
                 else m.tresorerie_account end as tresorerie_account,
            case when s.sens = 'facture_vente' then m.role_vente else m.role_achat end as role_tresorerie,
            coalesce((select r.famille = 'tresorerie' from ref.account_roles r
                       where r.code = case when s.sens = 'facture_vente'
                                           then m.role_vente else m.role_achat end), false)
              as est_tresorerie,
            m.journal_code, m.libelle as moyen_libelle,
            cb.account_code as compte_de_la_banque
       from paiements_v p
       join pieces_v pi on pi.id = app.version_courante(p.piece_id)
      cross join lateral (select app.cote_de_la_piece(pi.id) as cote,
                                 app.sens_du_reglement(pi.id) as sens) s
       left join ref_payment_means_v m
         on m.pack_version_id = p.pack_version_id and m.code = p.moyen_code
        and m.valid_from <= p.paye_le and (m.valid_to is null or m.valid_to >= p.paye_le)
       left join banque_comptes_v cb on cb.id = p.compte_bancaire_id
      where p.id = $1`,
    [paiementId],
  );
  const l = rows[0];
  if (!l) return { ok: false, raison: "refus.ecriture.reglement_introuvable" };

  // Un paiement éteint n'engage plus rien : lui faire produire une écriture
  // ferait entrer en comptabilité un fait que la personne a annulé.
  if (l.eteint) return { ok: false, raison: "refus.ecriture.reglement_sans_effet" };
  if (l.montant_mineur === null || l.paye_le === null)
    return { ok: false, raison: "refus.ecriture.reglement_rien_a_ecrire" };
  const { cote, sens } = l;
  if (cote === null || sens === null) return { ok: false, raison: "refus.ecriture.reglement_sens" };
  const remboursement = cote !== sens;

  let compteTresorerie = l.compte_de_la_banque ?? l.tresorerie_account;
  if (l.role_tresorerie && !l.compte_de_la_banque) {
    const compte = await compteDuRole(
      db,
      l.tenant_id,
      l.role_tresorerie,
      l.pack_version_id,
      compteTresorerie,
    );
    if (compte === AMBIGU)
      return {
        ok: false,
        raison: "refus.ecriture.reglement_comptes_de_tresorerie",
      };
    compteTresorerie = compte;
  }

  // La pièce telle qu'elle a été LUE : l'émetteur, sa référence, et le TTC
  // tranché par l'analyse (en unités mineures). Rien n'est recalculé ici. Le
  // nom de l'émetteur corrigé par une personne (`app.emetteur_dit`) remplace
  // le nom lu : c'est lui que porte le libellé du règlement.
  const { rows: lue } = await db.query<{
    payload: { issuer?: string; currency?: string; references?: Record<string, string> } | null;
    ttc_mineur: number | null;
    tva_mineur: number | null;
    retenue_mineur: number | null;
    bases_mineur: number | null;
    jurisdiction: string;
    devise_comptable: string;
    devise_de_la_piece: string;
  }>(
    `select e.payload
              || case when app.emetteur_dit(p.id) is null then '{}'::jsonb
                      else jsonb_build_object('issuer', app.emetteur_dit(p.id)) end
              -- La devise dite par une personne remplace la devise lue.
              || case when app.precision_dite(p.id, 'currency') is null then '{}'::jsonb
                      else jsonb_build_object('currency', app.precision_dite(p.id, 'currency')) end
              as payload,
            -- Un avoir imprime souvent ses montants en négatif : son remboursement, jamais.
            abs((a.normalisation -> 'montants' ->> 'ttc')::bigint) as ttc_mineur,
            abs((a.normalisation -> 'montants' ->> 'tva')::bigint) as tva_mineur,
            abs((a.normalisation -> 'montants' ->> 'retenue')::bigint) as retenue_mineur,
            (select abs(sum((b ->> 'ht')::bigint))
               from jsonb_array_elements(a.normalisation -> 'montants' -> 'bases') b)::bigint
              as bases_mineur,
            o.jurisdiction, o.currency as devise_comptable,
            app.devise_de_la_piece(p.id) as devise_de_la_piece
       from capture.pieces p
       join identity.organizations o on o.id = p.tenant_id
       left join lateral (select id, payload from capture.extractions x
                           where x.piece_id = p.id order by created_at desc limit 1) e on true
       left join lateral (select normalisation from capture.analyses y
                           where y.piece_id = p.id and y.extraction_id = e.id order by created_at desc limit 1) a on true
      where p.id = $1`,
    [l.piece_courante],
  );
  const piece = lue[0];
  // Les montants d'un règlement se comparent au total : même devise, ou rien ne se compose.
  if (piece && piece.devise_de_la_piece !== l.devise)
    return {
      ok: false,
      raison: refusAvecValeurs("refus.ecriture.reglement_autre_devise", {
        devise: l.devise,
        facture: piece.devise_de_la_piece ?? "",
      }),
    };
  if (piece?.payload && piece.ttc_mineur === null)
    return {
      ok: false,
      raison: "refus.ecriture.reglement_lecture",
    };
  const tiers = piece?.payload
    ? contrepartieDuDocument({ ...piece.payload, document_kind: cote })
    : null;
  const referencePiece = referenceDuDocument(piece?.payload?.references);

  // Les décimales de la devise du règlement — celle de la pièce, vérifiée
  // ci-dessus —, à la seule source d'exposant (`ref.devises`, revue de #148).
  const decimales = await exposantDeLaDevise(db, l.devise);
  // Une unité mineure hors entier sûr n'est jamais arrondie silencieusement.
  const mineurs = [l.montant_mineur, piece?.ttc_mineur, piece?.tva_mineur].filter((v) => v != null);
  if (mineurs.some((v) => !Number.isSafeInteger(Number(v))))
    return { ok: false, raison: "refus.ecriture.reglement_precision" };
  const paye = depuisUniteMineure(Number(l.montant_mineur), decimales);
  let ttc =
    piece?.ttc_mineur != null ? depuisUniteMineure(Number(piece.ttc_mineur), decimales) : null;

  if (ttc === null) {
    const { rows: totaux } = await db.query<{ total: string }>(
      `select sum(ll.debit)::text as total from ecritures_v e
         join ecriture_lignes_v ll on ll.ecriture_id = e.id
        where e.piece_id = $1 and e.nature = 'piece' and app.ecriture_vivante(e.id)
        group by e.id`,
      [l.piece_courante],
    );
    if (totaux.length === 1) ttc = totaux[0]!.total;
  }

  // Une facture en devise se règle dans la devise des livres : la dette à son cours, l'argent au
  // cours du jour payé. Sans l'un ou l'autre, rien ne se propose.
  let change: ReglementConverti | null = null;
  if (piece && piece.devise_comptable !== l.devise) {
    const converti = await convertirLeReglement(db, l.tenant_id, paiementId, l.pack_version_id);
    if (!converti.ok) return converti;
    change = converti;
  }

  // Retrouver le tiers réellement comptabilisé, y compris un compte personnalisé.
  // Un résultat ambigu bloque : aucun « premier compte » arbitraire.
  // La PME ne lit pas l'écriture du cabinet (lot S2) : la base lui en rend ce
  // seul compte (lot S5b). Null : aucune écriture vivante ; '' : ambigu.
  const { rows: comptes } = await db.query<{ compte: string | null }>(
    `select app.compte_du_tiers_inscrit($1, $2, $3::numeric) as compte`,
    [l.piece_courante, cote, ttc],
  );
  let counterparty = change?.compteTiers ?? comptes[0]?.compte ?? "";
  if (!change && comptes[0]?.compte === "")
    return { ok: false, raison: "refus.ecriture.reglement_compte_du_tiers" };
  if (!change && comptes[0]?.compte == null) {
    const { rows: mapping } = await db.query<{ counterparty_account: string }>(
      `select distinct counterparty_account from ref_account_mappings_v
        where pack_version_id = $1 and document_kind = $2`,
      [l.pack_version_id, cote],
    );
    counterparty = mapping.length === 1 ? mapping[0]!.counterparty_account : "";
  }
  let tauxDisponibles: TauxDeRetenue[] = [];
  let tauxDeTva: TauxDeTva[] = [];
  let qualifiee = qualification;
  let retenueLue: { code: string; assiette: string; montant: string } | null = null;

  let retenue: ConstatDeRetenue = { cas: "sans_objet" };
  /** Dans la devise du règlement ; `compteDeTva` : la TVA due à l'État, qui n'éteint pas la dette. */
  const lignesDeRetenue: Array<{
    montant: string;
    compte: string;
    libelle: string;
    compteDeTva?: string;
    compteAuCout?: string;
  }> = [];
  /** La part que l'assujetti partiel déduit, entre 0 et 1 ; nulle quand tout se déduit, ou rien. */
  let prorata: string | null = null;
  if (piece && ttc !== null) {
    // Tous les taux qu'un règlement peut porter, dans le sens de la pièce :
    // la TVA retenue par un payeur public ne joue qu'à la vente.
    const { rows: taux } = await db.query<{
      code: string;
      taux: string;
      libelle: string;
      seuil: string | null;
      base: "ttc" | "tva" | "tva_due";
      famille: "ir" | "tva";
      sens: "tous" | "achat" | "vente";
      conventionnable: boolean;
      tvaDeductible: boolean;
    }>(
      `select code, trim_scale(taux)::text as taux, libelle, seuil::text, base, famille, sens,
              conventionnable, tva_deductible as "tvaDeductible"
         from ref.retenues_d_un_reglement($1, $2::date) order by rang`,
      [piece.jurisdiction, l.paye_le],
    );
    const sensCourt = cote === "facture_achat" ? "achat" : "vente";
    // La TVA retenue se déduit comme celle qu'on paie : rien pour un dossier non assujetti, la part
    // du prorata pour un assujetti partiel (CTVA art. 9-II et 19).
    const regime = taux.some((t) => t.base === "tva_due")
      ? await lireLeRegimeDeTva(db, l.tenant_id)
      : null;
    const sansDeduction =
      regime !== null &&
      (regime.nonAssujetti || (regime.prorata !== null && D(regime.prorata).isZero()));
    if (regime?.prorata && !sansDeduction && D(regime.prorata).lt(1)) prorata = regime.prorata;
    tauxDisponibles = taux
      // La TVA due à l'État se retient sur ce qu'on paie, jamais sur ce qu'on nous rend.
      .filter((t) => t.sens === "tous" || t.sens === sensCourt)
      .filter((t) => !remboursement || t.base !== "tva_due")
      .map((t) => (sansDeduction && t.base === "tva_due" ? { ...t, tvaDeductible: false } : t));
    if (tauxDisponibles.some((t) => t.base === "tva_due")) {
      const { rows: tva } = await db.query<TauxDeTva>(
        `select code, trim_scale(rate)::text as taux, label as libelle from ref_tva_rates_v
          where pack_version_id = $1 and rate > 0
            and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
          order by rate desc`,
        [l.pack_version_id, l.paye_le],
      );
      tauxDeTva = tva;
    }
    // La retenue imprimée sur la facture : son assiette « ttc » est HT + TVA,
    // hors droits (le timbre n'est pas un revenu du prestataire).
    if (piece.retenue_mineur != null && piece.bases_mineur != null && piece.tva_mineur != null) {
      const montant = depuisUniteMineure(Number(piece.retenue_mineur), decimales);
      const reconnue = reconnaitreLaRetenueImprimee(
        {
          retenue: montant,
          ttc: depuisUniteMineure(Number(piece.bases_mineur) + Number(piece.tva_mineur), decimales),
          tva: depuisUniteMineure(Number(piece.tva_mineur), decimales),
          decimales,
        },
        tauxDisponibles,
      );
      retenueLue = reconnue ? { ...reconnue, montant } : null;
    }
    try {
      if (qualification)
        qualifiee = completerLaQualification(qualification, {
          taux: tauxDisponibles,
          tauxDeTva,
          decimales,
        });
      retenue = constaterLaRetenue({
        ttc,
        // Les seuils du référentiel sont dans la devise des livres.
        ...(change ? { ttcDuSeuil: change.detteTotale } : {}),
        tva:
          piece.tva_mineur === null
            ? null
            : depuisUniteMineure(Number(piece.tva_mineur), decimales),
        paye,
        seuil: null,
        taux: tauxDisponibles,
        decimales,
        ...(qualifiee ? { qualification: qualifiee } : {}),
      });
    } catch (e) {
      if (e instanceof RetenueNonQualifiee) return { ok: false, raison: e.message };
      throw e;
    }
    if (retenue.cas === "operee") {
      for (const r of retenue.retenues) {
        // Le compte, à trois niveaux comme partout : le dossier, la
        // comptabilité qui le mandate, le pack.
        const role = r.tvaDue
          ? "TVA_RETENUE_OPEREE"
          : r.famille === "tva"
            ? "TVA_RETENUE_SUBIE"
            : ROLE_DE_LA_RETENUE[cote];
        const compte = await compteDuRole(db, l.tenant_id, role, l.pack_version_id, null);
        const compteDeTva = r.tvaDue
          ? await compteDuRole(
              db,
              l.tenant_id,
              r.tvaDue.deductible ? "TVA_DEDUCTIBLE" : "TVA_NON_RECUPERABLE_CHARGE",
              l.pack_version_id,
              null,
            )
          : undefined;
        const compteAuCout =
          r.tvaDue?.deductible && prorata !== null
            ? await compteDuRole(
                db,
                l.tenant_id,
                "TVA_NON_RECUPERABLE_CHARGE",
                l.pack_version_id,
                null,
              )
            : undefined;
        if (compte === AMBIGU || compteDeTva === AMBIGU || compteAuCout === AMBIGU)
          return {
            ok: false,
            raison: "refus.ecriture.reglement_comptes_de_retenue",
          };
        lignesDeRetenue.push({
          montant: r.montant,
          compte: compte ?? "",
          libelle: r.libelle,
          ...(r.tvaDue ? { compteDeTva: compteDeTva ?? "" } : {}),
          ...(compteAuCout === undefined ? {} : { compteAuCout: compteAuCout ?? "" }),
        });
      }
      // La dette s'éteint pour l'argent et l'impôt retenu : la base la recompte avec lui.
      if (change && D(retenue.montant).gt(0)) {
        const converti = await convertirLeReglement(
          db,
          l.tenant_id,
          paiementId,
          l.pack_version_id,
          retenue.montant,
        );
        if (!converti.ok) return converti;
        change = converti;
      }
    }
  }

  // Le cumul éteint une seule dette : ni le prochain solde ni une retenue
  // n'ont le droit de faire dépasser le TTC. Un trop-perçu exige une autre imputation.
  if (ttc !== null) {
    const { rows: autres } = await db.query<{
      montant_mineur: string | null;
      devise: string;
      brut: string | null;
    }>(
      `select p.montant_mineur::text, p.devise, app.dette_eteinte(p.id)::text as brut
         from paiements_v p where p.piece_id in (select app.versions_de_la_piece($1))
           and p.id <> $2 and not p.eteint
           and p.montant_mineur is not null`,
      [l.piece_id, paiementId],
    );
    if (autres.some((p) => p.devise !== l.devise))
      return {
        ok: false,
        raison: "refus.ecriture.reglement_devises_melees",
      };
    const verse = autres.reduce(
      (a, p) =>
        a + (p.brut !== null ? enUnitesExactes(p.brut, decimales) : BigInt(p.montant_mineur!)),
      enUnitesExactes(paye, decimales),
    );
    const total = lignesDeRetenue.reduce(
      (a, r) => (r.compteDeTva === undefined ? a + enUnitesExactes(r.montant, decimales) : a),
      verse,
    );
    const { rows: deduits } = await db.query<{ avoirs: string }>(
      `select s.avoirs_mineur::text as avoirs from app.solde_de_la_piece($1) s`,
      [l.piece_courante],
    );
    // Un avoir réduit ce qu'une retenue peut encore éteindre. L'argent déjà versé avant l'avoir
    // reste un fait : il s'inscrit, et le remboursement le suivra.
    const net = enUnitesExactes(ttc, decimales) - BigInt(deduits[0]?.avoirs ?? 0);
    if (total > enUnitesExactes(ttc, decimales) || (total > net && verse <= net && total > verse))
      return {
        ok: false,
        raison: "refus.ecriture.reglement_trop_regle",
      };
  }

  // Payé au-delà du net alors que la facture imprime une retenue : le proposer pré-remplirait une
  // retenue que le règlement n'a pas gardée, et que le cumul refuserait.
  const { rows: soldes } = await db.query<{ retenue: string; a_verifier: boolean }>(
    `select s.retenue_mineur::text as retenue, s.retenue_a_verifier as a_verifier
       from app.solde_de_la_piece($1) s`,
    [l.piece_courante],
  );
  const nonGardee = soldes[0]?.a_verifier ? Number(soldes[0].retenue) : 0;

  /** Un montant du règlement dans les livres, et ce que sa ligne garde de la conversion. */
  const auJournal = (montant: string) =>
    change
      ? {
          montant: toFixedStr(D(montant).times(D(change.tauxUnitaire)), change.decimales),
          origine: {
            devise_origine: l.devise,
            montant_origine: montant,
            taux_de_change: change.tauxUnitaire,
            cours_id: change.coursId,
          },
        }
      : { montant };
  /** Ce que le prorata laisse au coût, sur un montant à ses décimales. */
  const horsProrata = (montant: string, dec: number) =>
    toFixedStr(D(montant).minus(toFixedStr(D(montant).times(D(prorata ?? 1)), dec)), dec);
  const retenues: RetenueDuReglement[] = lignesDeRetenue.map((r) => {
    const inscrite = { ...r, ...auJournal(r.montant) };
    if (r.compteAuCout === undefined) return inscrite;
    const montant = horsProrata(inscrite.montant, change?.decimales ?? decimales);
    if (D(montant).isZero()) return inscrite;
    const { origine } = auJournal(horsProrata(r.montant, decimales));
    return {
      ...inscrite,
      tvaAuCout: { compte: r.compteAuCout, montant, ...(origine ? { origine } : {}) },
    };
  });
  if (retenue.cas === "operee")
    retenue = {
      ...retenue,
      retenues: retenue.retenues.map((r, i) => {
        const auCout = retenues[i]?.tvaAuCout?.montant;
        return {
          ...r,
          ...(change ? { auJournal: auJournal(r.montant).montant } : {}),
          ...(r.tvaDue && auCout ? { tvaDue: { ...r.tvaDue, auCout } } : {}),
        };
      }),
    };

  try {
    const ecriture = construireReglement({
      sens,
      remboursement,
      montant: change?.tresorerie ?? paye,
      devise: change?.vue.versDevise ?? l.devise,
      decimales: change?.decimales ?? decimales,
      payeLe: l.paye_le,
      moyenLibelle: l.moyen_libelle ?? l.moyen_code,
      tresorerieAccount: compteTresorerie ?? "",
      journalCode: l.journal_code ?? "",
      counterpartyAccount: counterparty,
      tiers,
      reference: l.reference,
      referencePiece,
      retenues,
      change: change && {
        ...change.comptes,
        dette: change.dette,
        origine: {
          devise_origine: l.devise,
          montant_origine: paye,
          taux_de_change: change.tauxUnitaire,
          cours_id: change.coursId,
        },
      },
    });
    const roles = new Map<string, "tresorerie" | "fournisseur" | "client">();
    if (l.est_tresorerie && compteTresorerie) roles.set(compteTresorerie, "tresorerie");
    roles.set(counterparty, cote === "facture_achat" ? "fournisseur" : "client");
    return {
      ok: true,
      ecriture,
      roles,
      packVersionId: l.pack_version_id,
      pieceId: l.piece_id,
      retenue,
      qualification: qualifiee,
      tauxDisponibles,
      tauxDeTva,
      factureAvecTva: Number(piece?.tva_mineur ?? 0) > 0,
      ttc,
      paye,
      retenueLue: nonGardee ? null : retenueLue,
      retenueNonGardee: nonGardee ? depuisUniteMineure(nonGardee, decimales) : null,
      change: change && {
        ...change.vue,
        // Payé plus, ou encaissé moins, que la dette inscrite : une perte.
        ecart: retenues
          .reduce(
            (a, r) => (r.compteDeTva === undefined ? a.plus(r.montant) : a),
            D(change.tresorerie),
          )
          .minus(change.dette)
          .times(sens === "facture_achat" ? 1 : -1)
          .toFixed(change.decimales),
      },
    };
  } catch (e) {
    if (e instanceof ReglementIncomplet) return { ok: false, raison: e.message };
    throw e;
  }
}
