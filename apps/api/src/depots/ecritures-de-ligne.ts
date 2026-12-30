/**
 * Ce qu'une ligne du relevé peut recevoir comme écriture (décisions du dirigeant, 24 et
 * 28 décembre 2026).
 *
 * Le Socle reconnaît et répartit ; tout le reste vient d'ici, de la base : les familles, leurs
 * modèles et leurs rôles, les comptes de ces rôles au paramétrage du dossier
 * (`app.comptes_du_role`), les codes de taxe du pack à la date de la ligne, et les choix que la
 * comptabilité a retenus. Un compte qui ne se résout pas, ou pas seul, reste à choisir.
 *
 * Une ligne reçoit, dans cet ordre : la sous-famille demandée, celle déjà inscrite, le choix retenu
 * pour son libellé, le frais que le référentiel reconnaît, la sous-famille que son libellé dit.
 */
import { D, toFixedStr } from "@malica/socle/domain/decimal";
import { cleDuLibelle } from "@malica/socle/engines/banque/choix-de-ligne";
import {
  composerLEcriture,
  coteDeLaLigne,
  sensDeLaLigne,
  type LigneDEcritureBancaire,
  type SensDuReleve,
} from "@malica/socle/engines/banque/ecriture-de-ligne";
import {
  fraisDesLignes,
  GRANDEUR_TVA,
  reconnaitre,
  type LibelleDeFrais,
} from "@malica/socle/engines/banque/frais-de-ligne";
import type { EcritureDeLigne, SensDUnTaux } from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";
import { exposantDeLaDevise } from "../scan/analyse.ts";
import { comptesDesRoles } from "../scan/reglement.ts";
import { dec } from "./decimal.ts";

/** Les rôles de compte que l'écriture d'une ligne nomme (`ref.account_roles`). */
export const ROLE_DE_LA_BANQUE = "BANQUE";
const ROLE_DE_LA_TVA = "TVA_DEDUCTIBLE";
const MOTS_GENERAUX = "banque.choix.mots_generaux";
const MOTS_DE_DATE = "banque.choix.mots_de_date";

interface LigneAEcrire {
  id: string;
  tenant_id: string;
  at: string;
  label: string;
  montant: string;
  reference: string | null;
  account_code: string;
  devise: string;
  pack: string | null;
  /** Faux : déjà inscrite ; elle dit seulement ce que la banque a prélevé ce jour-là. */
  aEcrire: boolean;
}

/** Une écriture inscrite depuis une ligne, encore lettrée : ce qu'une correction reprend. */
interface EcritureInscrite {
  ligne_id: string;
  ecriture_id: string;
  nature_code: string;
  operation_code: string | null;
}

/** Une écriture proposée, et ce que l'inscription vérifie en plus. */
export type EcritureProposee = EcritureDeLigne & { at: string; montant: string };

/** Ce qui vaut à une date : les taux et les réglages d'un pack. */
interface DatedDuPack {
  pack: string;
  code: string;
  valeur: string;
  depuis: string;
  jusque: string | null;
}
const enVigueur = (d: DatedDuPack, pack: string, jour: string) =>
  d.pack === pack && d.depuis <= jour && (d.jusque === null || d.jusque >= jour);

/** Le référentiel et le paramétrage dont les lignes d'un dossier ont besoin, lus une fois. */
async function referentielDesLignes(db: Requete, tenantId: string, packs: string[]) {
  const { rows: libelles } = await db.query<LibelleDeFrais & { nature_code: string }>(
    `select code, motif, grandeur, regime, nature_code, avec_un_frais_du_jour as "avecUnFraisDuJour"
       from ref.libelles_de_frais_bancaires order by rang`,
  );
  const { rows: natures } = await db.query<{
    code: string;
    motif: string | null;
    sens: SensDuReleve | null;
    taxe_param: string | null;
    role_code: string | null;
    role_libelle: string | null;
    lignes: Array<{ role: string; libelle: string; grandeur: string }>;
  }>(
    // Le modèle dit la contrepartie de la banque ; le sens de la ligne dit de quel côté elle va.
    `select n.code, n.motif, n.sens, n.taxe_param, n.role_code, r.libelle as role_libelle,
            coalesce((select jsonb_agg(jsonb_build_object('role', m.role_code,
                               'libelle', mr.libelle, 'grandeur', m.grandeur) order by m.ordre)
                        from ref.entry_template_lines m
                        join ref.account_roles mr on mr.code = m.role_code
                       where m.template_code = n.template_code and m.role_code <> $1
                         and m.sens in ('debit', 'debit_ou_credit')), '[]'::jsonb) as lignes
       from ref.natures_d_ecriture_bancaire n
       left join ref.account_roles r on r.code = n.role_code
      order by n.priorite nulls last, n.rang`,
    [ROLE_DE_LA_BANQUE],
  );
  const { rows: operations } = await db.query<{
    code: string;
    motif: string | null;
    sens: SensDuReleve | null;
  }>(
    `select code, motif, sens from ref.operations_bancaires where motif is not null order by priorite`,
  );
  const { rows: roles } = await db.query<{ libelle: string }>(
    `select libelle from ref.account_roles where code = $1`,
    [ROLE_DE_LA_BANQUE],
  );
  const { rows: taux } = await db.query<DatedDuPack & { sens: SensDUnTaux }>(
    `select pack_version_id as pack, code, sens, rate::text as valeur, valid_from::text as depuis,
            valid_to::text as jusque
       from ref_tva_rates_v where pack_version_id = any($1::uuid[]) order by code`,
    [packs],
  );
  const { rows: reglages } = await db.query<DatedDuPack>(
    `select pack_version_id as pack, code, value_text as valeur, valid_from::text as depuis,
            valid_to::text as jusque
       from ref_socle_params_v
      where pack_version_id = any($1::uuid[]) and code = any($2::text[])
      order by valid_from desc`,
    [packs, [MOTS_GENERAUX, MOTS_DE_DATE, ...new Set(natures.flatMap((n) => n.taxe_param ?? []))]],
  );
  const { rows: choix } = await db.query<{
    sens: SensDuReleve;
    cle: string;
    nature_code: string;
    operation_code: string | null;
    comptes: string[];
    tax_code: string | null;
    retenu_le: string;
  }>(
    `select sens, cle, nature_code, operation_code, comptes, tax_code, retenu_le::text as retenu_le
       from banque.choix_retenus where tenant_id = $1`,
    [tenantId],
  );
  const nommes = natures.flatMap((n) => [n.role_code ?? [], n.lignes.map((m) => m.role)].flat());
  const comptes = new Map<string, ReadonlyMap<string, string>>();
  for (const pack of packs)
    comptes.set(pack, await comptesDesRoles(db, tenantId, [ROLE_DE_LA_TVA, ...nommes], pack));
  const mots = (code: string, pack: string, jour: string) =>
    reglages.find((r) => r.code === code && enVigueur(r, pack, jour))?.valeur.split(",") ?? [];
  return {
    libelles,
    natures: natures.map(({ lignes, ...n }) => ({
      ...n,
      estUneTva: n.role_code === ROLE_DE_LA_TVA,
      // Le rôle d'une sous-famille dit le compte mieux que son modèle : effets, coffres, titres… Sans
      // modèle, c'est l'unique ligne ; sans rôle non plus, la comptabilité choisit le compte.
      modele:
        lignes.length === 0
          ? [{ role: n.role_code, libelle: n.role_libelle ?? "", grandeur: "montant" }]
          : lignes.map((m) =>
              n.role_code && n.role_code !== ROLE_DE_LA_TVA && m.grandeur !== GRANDEUR_TVA
                ? { ...m, role: n.role_code, libelle: n.role_libelle ?? m.libelle }
                : m,
            ),
    })),
    operations,
    banque: roles[0]?.libelle ?? null,
    choix,
    comptes,
    mots,
    taux: (pack: string, jour: string) =>
      taux
        .filter((t) => enVigueur(t, pack, jour))
        .map((t) => ({ code: t.code, taux: t.valeur, sens: t.sens })),
  };
}

/**
 * Les écritures que des lignes peuvent recevoir, une par ligne ouverte ; la TVA qu'une commission
 * porte s'inscrit avec elle et n'a pas la sienne. `inscrites` : les lignes que l'on corrige.
 */
async function proposer(
  db: Requete,
  lignes: readonly LigneAEcrire[],
  inscrites: readonly EcritureInscrite[],
  demande: { ligneId: string; nature: string | null } | null,
): Promise<EcritureProposee[]> {
  const premiere = lignes[0];
  if (!premiere) return [];
  const packs = [...new Set(lignes.flatMap((l) => l.pack ?? []))];
  const ref = await referentielDesLignes(db, premiere.tenant_id, packs);
  type Nature = (typeof ref.natures)[number];
  const portesUneTva = (n: Nature | undefined) =>
    !!n && !n.estUneTva && n.modele.some((m) => m.grandeur === GRANDEUR_TVA);
  const decimales = await exposantDeLaDevise(db, premiere.devise);

  const proposees: EcritureProposee[] = [];
  for (const jour of new Set(lignes.map((l) => l.at))) {
    const releveDuJour = lignes.filter((l) => l.at === jour);
    const duJour = releveDuJour.filter((l) => l.aEcrire);
    const pack = duJour[0]?.pack;
    if (!pack) continue;
    const taux = ref.taux(pack, jour);
    const comptes = ref.comptes.get(pack)!;
    const mots = {
      generaux: ref.mots(MOTS_GENERAUX, pack, jour),
      deDate: ref.mots(MOTS_DE_DATE, pack, jour),
    };
    const frais = fraisDesLignes(duJour, ref.libelles, taux, decimales, releveDuJour);
    const fraisDe = (id: string | null | undefined) => frais.find((f) => f.ligneId === id);

    const lues = new Map(
      duJour.map((l) => {
        const sens = sensDeLaLigne(l.montant);
        const duSens = <M extends { sens: SensDuReleve | null }>(m: readonly M[]) =>
          m.filter((x) => (x.sens ?? sens) === sens);
        const natures = duSens(ref.natures);
        const cle = cleDuLibelle(l.label, mots);
        const retenu = ref.choix.find((c) => c.sens === sens && c.cle === cle);
        const inscrite = inscrites.find((i) => i.ligne_id === l.id);
        const duLibelle = ref.libelles.find((x) => x.code === fraisDe(l.id)?.libelle)?.nature_code;
        const reconnue = natures.find((n) => n.code === duLibelle) ?? reconnaitre(l, natures);
        const nature =
          natures.find((n) => n.code === (inscrite ?? retenu)?.nature_code) ?? reconnue;
        const operation =
          inscrite?.operation_code ??
          retenu?.operation_code ??
          reconnaitre(l, duSens(ref.operations))?.code ??
          null;
        return [l.id, { sens, natures, cle, retenu, reconnue, nature, operation }] as const;
      }),
    );
    /** La ligne de frais qui porte cette TVA, si sa sous-famille sait la porter. */
    const porteuseDe = (id: string) => {
      const f = fraisDe(id);
      return f?.estUneTva && f.mariee && portesUneTva(lues.get(f.mariee)?.nature) ? f.mariee : null;
    };
    const demandee = demande && (porteuseDe(demande.ligneId) ?? demande.ligneId);

    for (const ligne of duJour) {
      if (demandee ? ligne.id !== demandee : porteuseDe(ligne.id)) continue;
      const lue = lues.get(ligne.id)!;
      const nature = demande?.nature
        ? lue.natures.find((n) => n.code === demande.nature)
        : lue.nature;
      const duFrais = fraisDe(ligne.id);
      const tva =
        portesUneTva(nature) && !duFrais?.estUneTva ? (fraisDe(duFrais?.mariee) ?? null) : null;
      const mariee = tva && {
        ligneId: tva.ligneId,
        montant: toFixedStr(D(tva.montant), decimales),
      };
      const retenu = nature && lue.retenu?.nature_code === nature.code ? lue.retenu : undefined;
      const montant = D(ligne.montant).abs().toString();
      const codes = nature?.taxe_param ? ref.mots(nature.taxe_param, pack, jour) : [];
      // Une taxe peut aussi rester au coût : les codes que le référentiel réserve à ce côté.
      const duCote = codes.length > 0 ? taux.filter((t) => t.sens === coteDeLaLigne(lue.sens)) : [];
      proposees.push({
        ligneId: ligne.id,
        at: jour,
        montant,
        sens: lue.sens,
        mariee,
        packVersionId: pack,
        decimales,
        banque: { compte: ligne.account_code, libelle: ref.banque ?? ligne.account_code },
        compteDeTva: comptes.get(ROLE_DE_LA_TVA) ?? null,
        operation: lue.operation,
        cle: lue.cle,
        appris: !demande?.nature && retenu ? retenu.retenu_le : null,
        nature: nature
          ? {
              code: nature.code,
              taxe: mariee
                ? null
                : (retenu?.tax_code ?? (nature === lue.reconnue ? duFrais?.taxCode : null) ?? null),
              ...composerLEcriture({
                ligneId: ligne.id,
                sens: lue.sens,
                montant,
                modele: nature.modele.map((m, i) => ({
                  compte: retenu?.comptes[i] || (m.role && comptes.get(m.role)) || "",
                  libelle: m.libelle,
                  grandeur: m.grandeur,
                })),
                mariee: mariee && { ...mariee, taxCode: tva!.taxCode! },
                estUneTva: nature.estUneTva,
                taux: [
                  ...codes.flatMap((c) => taux.filter((t) => t.code === c)),
                  ...duCote.filter((t) => !codes.includes(t.code)),
                ],
                decimales,
              }),
            }
          : null,
      });
    }
  }
  return proposees;
}

/**
 * Les lignes d'un compte : celles où une écriture peut s'inscrire ou que l'on corrige (`aEcrire`), et
 * celles déjà inscrites, qui disent si une TVA du même jour est celle d'une commission.
 */
async function lignesAEcrire(
  db: Requete,
  p: { compteId: string; from: string; to: string; corrigees: string[] },
): Promise<LigneAEcrire[]> {
  const { rows } = await db.query<LigneAEcrire>(
    `select l.id, l.tenant_id, l.at::text as at, l.label, l.montant::text as montant, l.reference,
            c.account_code, c.devise, app.pack_du_dossier(l.tenant_id, l.at) as pack,
            (l.id = any($4::uuid[])
             or (l.status = 'ouverte'
                 and not exists (select 1 from banque_lettrage_etat_v t
                                  where t.ligne_id = l.id and t.active))) as "aEcrire"
       from banque_lignes_v l
       join banque_comptes_v c on c.id = l.compte_id
      where l.compte_id = $1 and l.at between $2::date and $3::date
        -- Ce que la porte admet : la comptabilité qui tient le dossier, ou la société sans elle.
        and app.tient_les_livres(l.tenant_id)
      order by l.at, l.id`,
    [p.compteId, p.from, p.to, p.corrigees],
  );
  return rows;
}

/** Ce que chaque ligne ouverte d'une période peut recevoir. */
export async function ecrituresProposees(
  db: Requete,
  p: { compteId: string; from: string; to: string },
): Promise<EcritureProposee[]> {
  return proposer(db, await lignesAEcrire(db, { ...p, corrigees: [] }), [], null);
}

/**
 * L'écriture d'une ligne, sous la sous-famille demandée ou la sienne. Une ligne déjà inscrite d'ici
 * se rouvre à qui peut la contre-passer : ses comptes et ses montants sont ceux du journal.
 * `null` : rien ne s'inscrit d'ici.
 */
export async function ecritureDUneLigne(
  db: Requete,
  ligneId: string,
  nature: string | null,
): Promise<EcritureProposee | null> {
  const { rows } = await db.query<{ compte_id: string; at: string }>(
    `select compte_id, at::text as at from banque_lignes_v where id = $1`,
    [ligneId],
  );
  const ligne = rows[0];
  if (!ligne) return null;
  const { rows: inscrites } = await db.query<EcritureInscrite>(
    `with actives as (
       select e.* from banque.ecritures_de_ligne e
         join banque_lettrage_etat_v t
           on t.ligne_id = e.ligne_id and t.ecriture_id = e.ecriture_id and t.active
        where app.peut_superviser(e.tenant_id)),
     porteuse as (
       select coalesce(porteuse_ligne_id, ligne_id) as id from actives where ligne_id = $1)
     select a.ligne_id, a.ecriture_id, a.nature_code, a.operation_code
       from actives a join porteuse p on p.id in (a.ligne_id, a.porteuse_ligne_id)`,
    [ligneId],
  );
  const lignes = await lignesAEcrire(db, {
    compteId: ligne.compte_id,
    from: ligne.at,
    to: ligne.at,
    corrigees: inscrites.map((i) => i.ligne_id),
  });
  if (!lignes.some((l) => l.id === ligneId && l.aEcrire)) return null;
  const [e] = await proposer(db, lignes, inscrites, { ligneId, nature });
  if (!e) return null;
  if (nature || !e.nature || inscrites.length === 0) return e;

  const { rows: auJournal } = await db.query<Record<string, string>>(
    // Un compte en devise se relit comme il a été saisi : dans sa devise.
    `select l.ecriture_id, l.account_code, l.libelle, l.tax_code, c.motif as motif_tva,
            case when l.debit > 0 then coalesce(l.montant_origine, l.debit) else 0 end as debit,
            case when l.credit > 0 then coalesce(l.montant_origine, l.credit) else 0 end as credit
       from ecriture_lignes_v l
       left join app.tva_au_cout_des_ecritures($1::uuid[]) c
         on c.ecriture_id = l.ecriture_id and c.ordinal = l.ordinal
      where l.ecriture_id = any($1::uuid[]) and l.account_code <> $2
      order by array_position($1::uuid[], l.ecriture_id), l.ordinal`,
    [
      // La ligne qui porte l'écriture d'abord, sa TVA ensuite.
      [...inscrites]
        .sort((a, b) => Number(b.ligne_id === e.ligneId) - Number(a.ligne_id === e.ligneId))
        .map((i) => i.ecriture_id),
      e.banque.compte,
    ],
  );
  const montantOuVide = (v: string | undefined) =>
    D(dec(v)).isZero() ? "" : toFixedStr(D(dec(v)), e.decimales);
  return {
    ...e,
    nature: {
      ...e.nature,
      taxe: null,
      lignes: auJournal.map((l): LigneDEcritureBancaire => ({
        ligneId: inscrites.find((i) => i.ecriture_id === l["ecriture_id"])!.ligne_id,
        account_code: l["account_code"]!,
        libelle: l["libelle"]!,
        debit: montantOuVide(l["debit"]),
        credit: montantOuVide(l["credit"]),
        tax_code: l["tax_code"] ?? null,
        ...(l["motif_tva"] ? { motif_tva: l["motif_tva"] } : {}),
      })),
    },
  };
}
