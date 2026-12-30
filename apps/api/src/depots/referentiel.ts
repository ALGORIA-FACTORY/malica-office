/**
 * Le référentiel fiscal — porté depuis l'adaptateur Supabase, à l'identique.
 *
 * Mêmes vues, mêmes transformations, mêmes erreurs. Seul le transport change :
 * `db.query` au lieu de `supabase.from`. Les vues restent en `security_invoker`,
 * donc c'est toujours la RLS qui décide de ce qui remonte.
 *
 * R4 s'applique ici plus qu'ailleurs : aucun taux, compte ou seuil n'est écrit
 * dans ce fichier. Tout vient du pack, versionné par date d'effet.
 */

import type {
  IssueDuType,
  OrigineDuParametrage,
  RegleDeChangeDuDossier,
  SensDUnTaux,
  TaxRate,
} from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";

import { exposantDuPack } from "../scan/analyse.ts";
import { aujourdhui, dec as decStr } from "./decimal.ts";

/**
 * Ce que le référentiel connaît pour chaque code de la règle de change : les
 * sources (`ref.sources_de_cours`), les dates retenues et les règles d'écart,
 * libellées (`ref.labels`, le français à défaut). Le recul est un nombre : il
 * n'a pas de liste. Une seule lecture, pour la fiche du dossier et pour les
 * réglages comptables du cabinet.
 */
export async function optionsDeLaRegleDeChange(
  db: Requete,
  locale: string,
  packId: string,
): Promise<Map<string, Array<{ code: string; label: string }>>> {
  const { rows } = await db.query<{ code: string; option: string; label: string }>(
    `select 'change.source' as code, s.code as option, s.nom as label
       from ref.sources_de_cours s
      -- Les seules sources de la juridiction du pack : la BCEAO n'est pas
      -- une source d'un dossier tunisien (staging, 5 novembre 2026).
      where exists (select 1 from ref.sources_de_cours_juridictions sj
                      join ref.jurisdiction_packs j on j.jurisdiction = sj.jurisdiction
                     where sj.source = s.code and j.id = $2)
     union all
     select 'change.date_retenue', d.code, coalesce(demandee.value, francais.value, d.code)
       from ref.change_dates_retenues d
       left join ref_labels_v demandee on demandee.ns = 'change_date_retenue'
            and demandee.key = d.code and demandee.locale = $1
       left join ref_labels_v francais on francais.ns = 'change_date_retenue'
            and francais.key = d.code and francais.locale = 'fr'
     union all
     select 'change.ecart', e.code, coalesce(demandee.value, francais.value, e.code)
       from ref.change_regles_d_ecart e
       left join ref_labels_v demandee on demandee.ns = 'change_regle_d_ecart'
            and demandee.key = e.code and demandee.locale = $1
       left join ref_labels_v francais on francais.ns = 'change_regle_d_ecart'
            and francais.key = e.code and francais.locale = 'fr'
     order by 1, 2`,
    [locale, packId],
  );
  const parCode = new Map<string, Array<{ code: string; label: string }>>();
  for (const o of rows)
    parCode.set(o.code, [...(parCode.get(o.code) ?? []), { code: o.option, label: o.label }]);
  return parCode;
}

/**
 * Le nom de chaque réglage comptable (`ref.labels`, `reglage_comptable`), dans
 * la langue demandée, le français à défaut : un seul endroit pour tous les
 * noms de réglages, ceux de la règle de change compris.
 */
export async function nomsDesReglages(db: Requete, locale: string): Promise<Map<string, string>> {
  const { rows } = await db.query<{ code: string; nom: string }>(
    `select r.code, coalesce(demandee.value, francais.value, r.code) as nom
       from ref.reglages_comptables r
       left join ref_labels_v demandee on demandee.ns = 'reglage_comptable'
            and demandee.key = r.code and demandee.locale = $1
       left join ref_labels_v francais on francais.ns = 'reglage_comptable'
            and francais.key = r.code and francais.locale = 'fr'`,
    [locale],
  );
  return new Map(rows.map((r) => [r.code, r.nom]));
}

/** Un pack que l'appelant nomme et qui n'existe pas : introuvable. Un pack connu mais incomplet reste une panne. */
async function exigerLePack(db: Requete, packId: string): Promise<void> {
  const { rows } = await db.query(`select 1 from ref.jurisdiction_packs where id = $1`, [packId]);
  if (rows.length === 0) throw new Error("refus.introuvable");
}

export const referentiel = {
  /**
   * Les juridictions que le produit sait traiter, et leur devise.
   *
   * C'est la seule source : un écran qui propose « Tunisie » le fait parce
   * qu'un pack tunisien est en vigueur, pas parce que quelqu'un a écrit « TN »
   * dans un menu déroulant.
   */
  async juridictions(db: Requete) {
    const { rows } = await db.query(
      `select distinct on (jurisdiction) jurisdiction, currency, version
         from ref_packs_v
        where effective_from <= $1
        order by jurisdiction, effective_from desc`,
      [aujourdhui()],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      jurisdiction: r["jurisdiction"] as string,
      currency: r["currency"] as string,
      version: r["version"] as string,
    }));
  },

  /**
   * Les pays proposés pour le téléphone d'une société, et le plan de chacun
   * (`ref.indicatifs_telephoniques`) : l'indicatif, le découpage d'affichage, un
   * exemple, la zone. Le motif n'en sort pas : la seule règle est en base
   * (`telephone_examiner`), l'écran ne la recopie pas.
   */
  async indicatifsTelephoniques(db: Requete) {
    const { rows } = await db.query<{
      pays: string;
      indicatif: string;
      prefixe_national: string | null;
      groupes: number[];
      exemple: string;
      zone: string | null;
    }>(
      `select pays, indicatif, prefixe_national, groupes, exemple, zone
         from ref.indicatifs_telephoniques
        order by pays`,
    );
    return rows.map((r) => ({
      pays: r.pays,
      indicatif: r.indicatif,
      prefixeNational: r.prefixe_national,
      groupes: r.groupes.map(Number),
      exemple: r.exemple,
      zone: r.zone,
    }));
  },

  /**
   * Les pays de l'identifiant fiscal d'un client étranger (migration 20261231685000) : ceux dont
   * la forme est en base, et ceux des indicatifs téléphoniques. Aucun pays écrit ici.
   */
  async paysDesIdentifiantsFiscaux(db: Requete) {
    const { rows } = await db.query<{ pays: string; forme_connue: boolean }>(
      `select pays, bool_or(forme) as forme_connue
         from (select pays, true as forme from ref.identifiants_fiscaux_etrangers
                where valid_from <= current_date and (valid_to is null or valid_to >= current_date)
               union all
               select pays, false from ref.indicatifs_telephoniques) p
        group by pays
        order by pays`,
    );
    return rows.map((r) => ({ pays: r.pays, formeConnue: r.forme_connue }));
  },

  /**
   * Ce que la base dit d'un téléphone saisi, pour ce pays : le numéro au format
   * international, ou la raison du refus. La même règle que la porte qui l'écrit.
   */
  async examinerTelephone(db: Requete, pays: string, saisie: string) {
    const { rows } = await db.query<{
      r: {
        raison: "requis" | "pays" | "indicatif" | "longueur" | "debut" | null;
        e164?: string;
        indicatif?: string;
        min?: number;
        max?: number;
        exemple?: string;
      };
    }>(`select public.telephone_examiner($1, $2) as r`, [pays, saisie]);
    const r = rows[0]!.r;
    return {
      raison: r.raison ?? null,
      e164: r.e164 ?? null,
      indicatif: r.indicatif ?? null,
      min: r.min ?? null,
      max: r.max ?? null,
      exemple: r.exemple ?? null,
    };
  },

  async activePack(db: Requete, jurisdiction: string) {
    const { rows } = await db.query(
      `select id, jurisdiction, version, effective_from, ratified, currency
         from ref_packs_v
        where jurisdiction = $1 and effective_from <= $2
        order by effective_from desc
        limit 1`,
      [jurisdiction, aujourdhui()],
    );
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row["id"] as string,
      jurisdiction: row["jurisdiction"] as string,
      version: row["version"] as string,
      effectiveFrom: row["effective_from"] as string,
      ratified: Boolean(row["ratified"]),
      currency: row["currency"] as string,
    };
  },

  /**
   * Les taux de TVA du pack, traduits.
   *
   * Le libellé vient de `ref.labels`, pas de la colonne `label` de la table,
   * qui est FRANÇAISE. L'espace de noms `tva_rate` existait depuis le 24 août 2026
   * et aucun code ne le joignait : un écran en arabe affichait du français au
   * milieu de l'arabe, alors que la traduction était à côté. Le repli sur le
   * français est explicite — un libellé sans traduction s'affiche, il ne vide
   * pas l'écran.
   */
  async taxRates(
    db: Requete,
    packId: string,
    jurisdiction: string,
    locale = "fr",
    traitements = false,
  ): Promise<TaxRate[]> {
    const { rows } = await db.query(
      `select t.code, t.rate, t.valid_from, t.valid_to, t.sens, t.motif_requis,
              coalesce(demandee.value, francais.value, t.label) as label
         from ref_tva_rates_v t
         left join ref_labels_v demandee
           on demandee.ns = 'tva_rate' and demandee.key = t.code and demandee.locale = $2
         left join ref_labels_v francais
           on francais.ns = 'tva_rate' and francais.key = t.code and francais.locale = 'fr'
        where t.pack_version_id = $1 and ($3::boolean or t.sens = 'tous')`,
      [packId, locale, traitements === true],
    );
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        code: row["code"] as string,
        label: (row["label"] as string) ?? (row["code"] as string),
        rate: decStr(row["rate"], 4),
        validFrom: row["valid_from"] as string,
        validTo: (row["valid_to"] as string | null) ?? null,
        jurisdiction,
        sens: row["sens"] as SensDUnTaux,
        motifRequis: row["motif_requis"] === true,
      };
    });
  },

  /**
   * La déclaration de plusieurs jours en un appel : la série de mois de
   * l'accueil en faisait une requête par mois (8 novembre 2026).
   */
  async declarationsTva(
    db: Requete,
    packId: string,
    dossierId: string,
    jours: string[],
    locale = "fr",
  ) {
    const lues = [];
    for (const jour of jours)
      lues.push(await referentiel.declarationTva(db, packId, dossierId, jour, locale));
    return lues;
  },

  /**
   * Les lignes de la déclaration de TVA en vigueur au jour dit
   * (`ref.tva_declaration_lignes`), dans l'ordre du formulaire, libellés
   * traduits (`ref.labels`, espace `tva_declaration_ligne`, le français à
   * défaut), et la nature qui reçoit une TVA dont la nature n'est pas
   * attribuée (`ref.tva_natures`). Sans nature par défaut, une erreur
   * explicite : aucun repli implicite (R4).
   */
  async declarationTva(
    db: Requete,
    packId: string,
    dossierId: string,
    jour: string,
    locale = "fr",
  ) {
    const [{ rows: lignes }, { rows: defaut }, { rows: affectations }, { rows: natures }] =
      await Promise.all([
        db.query<{
          code: string;
          sens: "collectee" | "deductible" | "information";
          nature: string | null;
          tax_code: string | null;
          taxe_supportee: boolean;
          ordinal: number;
          incertain: boolean;
          label: string;
        }>(
          `select l.code, l.sens, l.nature, l.tax_code, l.ordinal, l.incertain,
                exists (select 1 from ref_tva_rates_v r
                         where r.pack_version_id = l.pack_version_id and r.code = l.tax_code
                           and r.motif_requis) as taxe_supportee,
                coalesce(demandee.value, francais.value, l.label) as label
           from ref.tva_declaration_lignes l
           left join ref_labels_v demandee
             on demandee.ns = 'tva_declaration_ligne' and demandee.key = l.code
            and demandee.locale = $3
           left join ref_labels_v francais
             on francais.ns = 'tva_declaration_ligne' and francais.key = l.code
            and francais.locale = 'fr'
          where l.pack_version_id = $1
            and l.valid_from <= $2::date and (l.valid_to is null or l.valid_to >= $2::date)
          order by l.ordinal, l.code`,
          [packId, jour, locale],
        ),
        db.query<{ code: string }>(`select code from ref.tva_natures where par_defaut`),
        // R10 : la ligne de chaque (sens, nature), arrêtée par le dossier, puis
        // son cabinet, puis le pack — la SEULE résolution (app.declaration_tva).
        db.query<{
          sens: "collectee" | "deductible";
          nature: string;
          ligne_code: string | null;
          origine: "dossier" | "cabinet" | "pack";
          decide_le: Date | null;
        }>(
          `select sens, nature, ligne_code, origine, decide_le
           from app.declaration_tva($1, $2, $3::date)`,
          [dossierId, packId, jour],
        ),
        db.query<{ code: string; label: string }>(
          `select n.code, coalesce(demandee.value, francais.value, n.description) as label
           from ref.tva_natures n
           left join ref_labels_v demandee
             on demandee.ns = 'tva_nature' and demandee.key = n.code and demandee.locale = $1
           left join ref_labels_v francais
             on francais.ns = 'tva_nature' and francais.key = n.code and francais.locale = 'fr'
          order by n.ordinal`,
          [locale],
        ),
      ]);
    const natureParDefaut = defaut[0]?.code;
    if (!natureParDefaut) throw new Error("ref.tva_natures : aucune nature par défaut");
    return {
      natureParDefaut,
      lignes: lignes.map((l) => ({
        code: l.code,
        label: l.label,
        sens: l.sens,
        nature: l.nature,
        codeDeTaxe: l.tax_code,
        taxeSupportee: l.taxe_supportee,
        ordinal: Number(l.ordinal),
        // À confirmer tant qu'un défaut INCERTAIN du pack y range une TVA que
        // personne au cabinet n'a arrêtée. Arrêtée (confirmée ou remplacée),
        // l'affectation n'est plus un défaut : R10, « un défaut se dit ».
        incertain:
          l.incertain && affectations.some((a) => a.ligne_code === l.code && a.origine === "pack"),
      })),
      natures: natures.map((n) => ({ code: n.code, label: n.label })),
      affectations: affectations.map((a) => ({
        sens: a.sens,
        nature: a.nature,
        ligne: a.ligne_code,
        origine: a.origine,
        decideLe: a.decide_le ? a.decide_le.toISOString() : null,
      })),
    };
  },

  /**
   * La règle de change du dossier au jour dit (`app.regle_de_change`, R10 :
   * le dossier, son cabinet, le pack), chaque code nommé et ce que le
   * référentiel connaît pour lui (`optionsDeLaRegleDeChange`).
   */
  async regleDeChange(
    db: Requete,
    packId: string,
    dossierId: string,
    jour: string,
    locale = "fr",
  ): Promise<RegleDeChangeDuDossier> {
    const [{ rows: valeurs }, options, noms] = await Promise.all([
      db.query<{
        code: string;
        valeur: string | null;
        origine: OrigineDuParametrage;
        decide_le: Date | null;
      }>(`select code, valeur, origine, decide_le from app.regle_de_change($1, $2, $3::date)`, [
        dossierId,
        packId,
        jour,
      ]),
      optionsDeLaRegleDeChange(db, locale, packId),
      nomsDesReglages(db, locale),
    ]);
    return {
      valeurs: valeurs.map((v) => ({
        code: v.code,
        libelle: noms.get(v.code) ?? v.code,
        valeur: v.valeur,
        origine: v.origine,
        decideLe: v.decide_le ? v.decide_le.toISOString() : null,
        options: options.get(v.code) ?? null,
      })),
    };
  },

  async accountMappings(db: Requete, packId: string) {
    const { rows } = await db.query(
      `select document_kind, tax_code, main_account, vat_account, counterparty_account,
              journal_code
         from ref_account_mappings_v where pack_version_id = $1`,
      [packId],
    );
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        documentKind: row["document_kind"] as string,
        taxCode: (row["tax_code"] as string | null) ?? null,
        mainAccount: row["main_account"] as string,
        vatAccount: row["vat_account"] as string,
        counterpartyAccount: row["counterparty_account"] as string,
        // Le journal où l'écriture s'inscrit. Il était écrit en TypeScript —
        // « achat ? ACH : VEN » — et appartient au plan de l'organisation.
        journalCode: (row["journal_code"] as string | null) ?? null,
      };
    });
  },

  /**
   * Ce qu'est chaque classe du plan : charge, produit, actif, passif.
   *
   * Le moteur du compte de résultat testait `code.startsWith("6")`. C'est une
   * propriété du plan tunisien écrite dans le code du produit, et la première
   * juridiction qui numérote autrement aurait rendu un résultat VIDE — zéro
   * charge sur un mois qui en porte étant un chiffre parfaitement plausible.
   *
   * La reconnaissance se fait par préfixe, le plus long d'abord, ce qui couvre
   * aussi les comptes qu'un cabinet crée hors du plan livré.
   */
  async classesDeComptes(db: Requete, packId: string) {
    const jour = aujourdhui();
    const { rows } = await db.query(
      `select prefix, nature from ref_account_classes_v
        where pack_version_id = $1
          and valid_from <= $2
          and (valid_to is null or valid_to >= $2)
        order by length(prefix) desc, prefix`,
      [packId, jour],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      prefix: r["prefix"] as string,
      nature: r["nature"] as "charge" | "produit" | "actif" | "passif",
    }));
  },

  /**
   * Les droits et taxes hors TVA du pack, traduits.
   *
   * Le libellé vient de `ref.labels`, pas de la colonne `label` de la table,
   * qui est FRANÇAISE. L'espace de noms `fiscal_charge` existait depuis le 24 août 2026
   * et aucun code ne le joignait : un écran en arabe affichait du français au
   * milieu de l'arabe, alors que la traduction était à côté. Le repli sur le
   * français est explicite — un libellé sans traduction s'affiche, il ne vide
   * pas l'écran.
   *
   * Le barème se lit À UNE DATE. Il était filtré sur le jour de la lecture,
   * et la proposition d'écriture s'en servait pour contrôler le droit imprimé
   * sur la pièce (`FISCAL_CHARGE_MISMATCH`) : au lendemain d'un changement du
   * tarif du timbre, toute facture antérieure aurait été bloquée pour avoir
   * porté le tarif de SON jour. Un contrôle de pièce passe la date de la
   * pièce ; un écran qui montre le barème en vigueur n'en passe pas.
   */
  async fiscalCharges(db: Requete, packId: string, locale = "fr", jour = aujourdhui()) {
    const { rows } = await db.query(
      `select c.code, c.document_kind, c.account_code, c.fixed_amount, c.taxable,
              c.legal_reference, c.valid_from, c.valid_to,
              coalesce(demandee.value, francais.value, c.label) as label
         from ref_fiscal_charges_v c
         left join ref_labels_v demandee
           on demandee.ns = 'fiscal_charge' and demandee.key = c.code
          and demandee.locale = $3
         left join ref_labels_v francais
           on francais.ns = 'fiscal_charge' and francais.key = c.code
          and francais.locale = 'fr'
        where c.pack_version_id = $1 and c.valid_from <= $2`,
      [packId, jour, locale],
    );
    if (rows.length === 0) await exigerLePack(db, packId);
    // Un droit fixé l'est dans la devise du pack, à son exposant (revue de #148).
    const exposant = await exposantDuPack(db, packId);
    return rows
      .map((r) => r as Record<string, unknown>)
      .filter((r) => !r["valid_to"] || (r["valid_to"] as string) >= jour)
      .map((r) => ({
        code: r["code"] as string,
        label: r["label"] as string,
        documentKind: r["document_kind"] as string,
        accountCode: r["account_code"] as string,
        fixedAmount:
          r["fixed_amount"] === null || r["fixed_amount"] === undefined
            ? null
            : decStr(r["fixed_amount"], exposant),
        taxable: r["taxable"] === true,
        legalReference: (r["legal_reference"] as string | null) ?? null,
      }));
  },

  async socleParams(db: Requete, packId: string) {
    const { rows } = await db.query(
      `select code, value_text, value_num from ref_socle_params_v where pack_version_id = $1`,
      [packId],
    );
    if (rows.length === 0) await exigerLePack(db, packId);
    const parCode = new Map<string, { text: string | null; num: unknown }>();
    for (const r of rows) {
      const row = r as Record<string, unknown>;
      parCode.set(row["code"] as string, {
        text: (row["value_text"] as string | null) ?? null,
        num: row["value_num"],
      });
    }

    // Un paramètre absent lève, il ne retombe pas sur une valeur par défaut :
    // un pack incomplet doit se voir, pas produire un calcul plausible.
    const num = (code: string): number => {
      const v = parCode.get(code)?.num;
      if (v === null || v === undefined) {
        throw new Error(`Paramètre du Socle absent du pack : ${code}`);
      }
      return Number(v);
    };
    const text = (code: string): string => {
      const v = parCode.get(code)?.text;
      if (!v) throw new Error(`Paramètre du Socle absent du pack : ${code}`);
      return v;
    };

    // L'exposant de la devise du pack (`ref.devises`) : la seule source des
    // décimales (revue de #148 ; `money.decimals` en était un double).
    const decimals = await exposantDuPack(db, packId);
    const methode = text("stock.methode");
    if (methode !== "cump" && methode !== "fifo") {
      throw new Error(`Méthode de stock inconnue au pack : ${methode}`);
    }
    return {
      packVersionId: packId,
      moneyDecimals: decimals,
      stockMethode: methode,
      stockQuantiteDecimals: num("stock.quantite_decimals"),
      rapprochementToleranceJours: num("rapprochement.tolerance_jours"),
      rapprochementToleranceMontant: num("rapprochement.tolerance_montant").toFixed(decimals),
    };
  },

  /**
   * Les types de document, traduits, avec le drapeau de ceux qu'on propose.
   *
   * ================================================================= POURQUOI
   *
   * La lecture partait en aveugle sur une invite de facture : un extrait
   * bancaire était lu comme une facture ratée plutôt que reconnu. Le type
   * décide de l'invite, et l'invite décide de la qualité — d'où une question
   * AVANT la lecture, et non une correction après.
   *
   * ============================================ POURQUOI SIX, ET PAS DIX-SEPT
   *
   * `ref.document_types` en porte dix-sept. Ils ne tiennent pas sur un écran
   * de téléphone, et choisir dans une liste de dix-sept est un autre genre
   * d'abandon. La colonne `propose_a_la_capture` dit lesquels se proposent ;
   * les autres restent atteignables ensuite, sur la pièce.
   *
   * ================================== POURQUOI TOUS, ET PAS SEULEMENT CES SIX
   *
   * Cette lecture ne rendait QUE les six, et le cabinet n'avait alors aucun
   * moyen de nommer les onze autres : un reçu de paiement joint à une facture
   * s'affichait « Document », parce que la seule lecture qui connaissait son
   * libellé le filtrait. Le drapeau descend donc avec les lignes, et c'est
   * l'écran de la photo qui filtre.
   *
   * ========================================== ET LE LIBELLÉ VIENT DE ref.labels
   *
   * Pas de la colonne `libelle`, qui est française. Le produit lit l'arabe :
   * un écran en arabe affichait « Facture d'achat » partout où une table de
   * référentiel portait un libellé, parce que six namespaces de `ref.labels`
   * existaient et qu'un seul était joint. Le repli sur le français est
   * explicite : un type sans traduction s'affiche, il ne disparaît pas.
   */
  async typesDeDocument(db: Requete, locale: string) {
    const { rows } = await db.query(
      `select d.code, d.famille, d.porte_ecriture, d.issue, d.journal_libre, d.transmissible, d.propose_a_la_capture,
              d.propose_en_correction, d.dossier, d.dossier_si_vente, d.signe, d.etabli_par_malica, d.se_regle_a_la_capture,
              coalesce(demandee.value, francais.value, d.libelle) as libelle
         from ref.document_types d
         left join ref_labels_v demandee
           on demandee.ns = 'document_type' and demandee.key = d.code
          and demandee.locale = $1
         left join ref_labels_v francais
           on francais.ns = 'document_type' and francais.key = d.code
          and francais.locale = 'fr'
        order by d.rang`,
      [locale],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      code: r["code"] as string,
      famille: r["famille"] as string,
      libelle: r["libelle"] as string,
      porteEcriture: Boolean(r["porte_ecriture"]),
      issue: r["issue"] as IssueDuType,
      journalLibre: (r["journal_libre"] as string | null) ?? null,
      transmissible: Boolean(r["transmissible"]),
      proposeALaCapture: Boolean(r["propose_a_la_capture"]),
      proposeEnCorrection: Boolean(r["propose_en_correction"]),
      dossier: r["dossier"] as string,
      dossierSiVente: (r["dossier_si_vente"] as string | null) ?? null,
      signe: Number(r["signe"]) === -1 ? (-1 as const) : (1 as const),
      etabliParMalica: Boolean(r["etabli_par_malica"]),
      seRegleALaCapture: Boolean(r["se_regle_a_la_capture"]),
    }));
  },

  /**
   * Les journaux où le comptable saisit une écriture qu'il force : ceux du
   * référentiel, dans l'ordre du journal du jour (`rang`), nommés par
   * `ref.labels` avec le même repli explicite sur le libellé de la table.
   */
  async journaux(db: Requete, locale: string) {
    const { rows } = await db.query<{ code: string; libelle: string }>(
      `select j.code, coalesce(demandee.value, j.libelle) as libelle
         from ref.journals j
         left join ref_labels_v demandee
           on demandee.ns = 'journal' and demandee.key = j.code and demandee.locale = $1
        order by j.rang nulls last, j.code`,
      [locale],
    );
    return rows;
  },

  /**
   * Les sept dossiers — de la capture à la bibliothèque, un seul mot.
   *
   * 25 octobre 2026, maquette validée par Wissem : la capture les propose,
   * l'accueil les montre tous (même vides), la page Dossier et la
   * bibliothèque les reprennent. L'ordre, la teinte, la période et le type
   * qu'un choix à la capture écrit sont dans `ref.dossiers` (R4) ; le nom
   * vient de `ref.labels`, avec le même repli explicite sur le français.
   */
  async dossiers(db: Requete, locale: string) {
    const { rows } = await db.query(
      `select x.code, x.teinte, x.periode, x.type_par_defaut, x.recoit_l_inconnu,
              x.recoit_les_depots, x.geste_comptable,
              coalesce(demandee.value, francais.value, x.code) as libelle
         from ref.dossiers x
         left join ref_labels_v demandee
           on demandee.ns = 'dossier' and demandee.key = x.code and demandee.locale = $1
         left join ref_labels_v francais
           on francais.ns = 'dossier' and francais.key = x.code and francais.locale = 'fr'
        order by x.rang`,
      [locale],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      code: r["code"] as string,
      libelle: r["libelle"] as string,
      teinte: r["teinte"] as string,
      periode: r["periode"] as "mois" | "annee",
      typeParDefaut: r["type_par_defaut"] as string,
      recoitLInconnu: Boolean(r["recoit_l_inconnu"]),
      recoitLesDepots: Boolean(r["recoit_les_depots"]),
      gesteComptable: r["geste_comptable"] as "ecriture_libre" | "rapprochement" | null,
    }));
  },

  /**
   * Les types PRÉCIS que le crayon propose (9 décembre 2026) : chaque grille qui a son écran, sous
   * le type de document qui la range (`ref.grille_ecran.type_au_crayon`, donc son dossier). Un
   * chèque, une déclaration en douane, une vignette n'ont pas de titre qui les distingue : la
   * personne les désigne. Le nom de chaque grille est celui de son écran (`pme.famille.titre.*`).
   */
  async grillesAuCrayon(db: Requete) {
    const { rows } = await db.query<{ grille: string; type: string; famille: string }>(
      `select distinct on (e.grille_code) e.grille_code as grille, e.type_au_crayon as type,
              e.famille
         from ref.grille_ecran e
         join ref.jurisdiction_packs jp on jp.id = e.pack_version_id
        where e.type_au_crayon is not null
          and e.valid_from <= current_date and (e.valid_to is null or e.valid_to >= current_date)
        order by e.grille_code, jp.effective_from desc`,
    );
    return rows;
  },

  /**
   * Les mentions que le pack exige, TRADUITES.
   *
   * ================================================================= POURQUOI
   *
   * Le reçu de paiement les porte en pied, et c'est R4 en action : aucune
   * mention obligatoire n'est écrite dans le code, elle est lue au pack.
   *
   * Le namespace `mention` de `ref.labels` existait depuis le 24 août 2026 —
   * trois langues, chaque mention — et AUCUN code ne le joignait. Les
   * honoraires lisent encore la colonne `label`, qui est française : un reçu
   * en arabe aurait porté « Identifiant fiscal de l'émetteur ». Le repli sur
   * le français est explicite : une mention sans traduction s'affiche, elle
   * ne disparaît pas d'un document légal.
   */
  async mentionsDuPack(db: Requete, packId: string, locale: string) {
    const { rows } = await db.query(
      `select m.code, m.mandatory, m.legal_reference,
              coalesce(demandee.value, francais.value, m.label) as label
         from ref_mentions_v m
         left join ref_labels_v demandee
           on demandee.ns = 'mention' and demandee.key = m.code and demandee.locale = $2
         left join ref_labels_v francais
           on francais.ns = 'mention' and francais.key = m.code and francais.locale = 'fr'
        where m.pack_version_id = $1
        order by m.mandatory desc, m.code`,
      [packId, locale],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      code: r["code"] as string,
      label: r["label"] as string,
      mandatory: Boolean(r["mandatory"]),
      legalReference: (r["legal_reference"] as string | null) ?? null,
    }));
  },

  /**
   * Les moyens de paiement du pack, traduits, en vigueur à une date.
   *
   * ================================================================= POURQUOI
   *
   * Le référentiel a été posé le 11 octobre 2026 — huit moyens, leur compte
   * de trésorerie, vingt-quatre libellés traduits — et personne ne le lisait.
   * Pendant ce temps la même nomenclature vivait en dur dans deux écrans du
   * cabinet, trois fois plus pauvre : trois moyens au lieu de huit, et une
   * quatrième liste dans un commentaire de port qui inventait « carte ».
   *
   * C'est le motif récurrent de ce dépôt à l'état pur : l'outil est
   * construit, daté, traduit, commenté — et le consommateur ne l'importe pas.
   *
   * ======================================== POURQUOI UNE DATE, ET PAS « MAINTENANT »
   *
   * Un moyen de paiement a une date d'effet : un cabinet peut en retirer un,
   * et les pièces d'avant doivent garder celui qu'elles portaient. La date
   * est donc donnée par l'appelant — celle de la pièce — et non lue à
   * l'horloge (R11).
   */
  async moyensDePaiement(db: Requete, packId: string, locale: string, au: string) {
    const { rows } = await db.query(
      `select m.code, m.tresorerie_account, m.exige_justificatif, m.exige_reference, m.rang,
              coalesce(demandee.value, francais.value, m.libelle) as libelle
         from ref_payment_means_v m
         left join ref_labels_v demandee
           on demandee.ns = 'moyen_paiement' and demandee.key = m.code
          and demandee.locale = $2
         left join ref_labels_v francais
           on francais.ns = 'moyen_paiement' and francais.key = m.code
          and francais.locale = 'fr'
        where m.pack_version_id = $1
          and m.valid_from <= $3::date
          and (m.valid_to is null or m.valid_to >= $3::date)
        order by m.rang`,
      [packId, locale, au],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      code: r["code"] as string,
      libelle: r["libelle"] as string,
      tresorerieAccount: (r["tresorerie_account"] as string | null) ?? null,
      exigeJustificatif: Boolean(r["exige_justificatif"]),
      /** Ce moyen porte-t-il une reference que l'extrait bancaire reprendra ? */
      exigeReference: Boolean(r["exige_reference"]),
    }));
  },
};
