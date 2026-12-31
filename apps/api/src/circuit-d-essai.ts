/**
 * Une société d'essai pour éprouver le circuit siège → propriétaire →
 * comptable (« Malica sans blocage », lot 4) : deux propriétaires, deux
 * sièges, un cabinet engagé. Tout passe par les vraies portes, sous
 * l'identité de chacun (`executerRpc`) : l'API ne filtre rien, la base décide.
 *
 * Les noms sont fictifs, les comptes `@essai.local`, le matricule d'essai.
 */
import assert from "node:assert/strict";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";
import { lireLaPieceDEssai } from "./lecture-d-essai.ts";
import { office } from "./depots/office.ts";
import { supervision } from "./depots/supervision.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { inviteeParLaComptabilite, sansEssai } from "./personne-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { ouvrirLOffreEnBase } from "./facturation/ouvrir-une-offre.ts";

export const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

export type Personne = "amel" | "bilel" | "sami" | "sonia" | "expert";

/** Le rôle d'adhésion de chacun ; les droits, eux, viennent du référentiel. */
const ROLES: Readonly<Record<Exclude<Personne, "amel" | "expert">, string>> = {
  bilel: "dirigeant",
  sami: "collaborateur",
  sonia: "collaborateur",
};

const PRENOMS: Readonly<Record<Personne, string>> = {
  amel: "Amel",
  bilel: "Bilel",
  sami: "Sami",
  sonia: "Sonia",
  expert: "Kamel",
};

/** Une ligne d'écriture telle que la porte de proposition la reçoit. */
export interface LigneDEssai {
  account_code: string;
  libelle: string;
  debit: string;
  credit: string;
  tax_code: string | null;
}

export interface SocieteDEssai {
  pme: string;
  cabinet: string;
  nomDuCabinet: string;
  pack: string;
  motifs: Record<string, string>;
  gens: Record<Personne, Utilisateur>;
  admin: pg.Pool;
  /** Un appel RPC, tel que le navigateur le ferait, sous l'identité de `qui`. */
  fait: (qui: Personne, methode: string, ...args: unknown[]) => Promise<unknown>;
  /** Une photo déposée par `qui`, là où il la range. */
  deposer: (qui: Personne, vis: "personnel" | "entite") => Promise<string>;
  /** Une lecture minimale, persistée par la porte du serveur. */
  lire: (qui: Personne, pieceId: string) => Promise<void>;
  /**
   * Le cabinet établit le type, propose et inscrit : « Prise en charge ».
   * Sans `lignes`, une écriture exonérée de 100 (601 / 401). `date` est le jour de la
   * facture : une épreuve qui compte un exercice la date elle-même, sinon elle change
   * d'exercice au 1er janvier.
   */
  priseEnCharge: (pieceId: string, lignes?: LigneDEssai[], date?: string) => Promise<string>;
  /**
   * La comptabilité a invité le dirigeant dans Malica. La société de ce circuit est venue
   * seule ; une épreuve qui fait attribuer un abonnement par la comptabilité le dit d'abord.
   */
  inviteeParLaComptabilite: () => Promise<void>;
  /** Archive les organisations d'essai et ferme le pool d'administration. */
  fermer: () => Promise<void>;
}

/**
 * Inscrit la clôture d'exercice sur la fiche fiscale d'une société d'essai. La base ne
 * suppose plus de 31 décembre (audit de durcissement du 16 décembre 2026, R4-3 et R4-5) :
 * un essai qui constate une dotation ou liste des exercices le dit d'abord, comme le
 * cabinet le fait sur la fiche du dossier.
 */
export async function saisirLaClotureDEssai(
  admin: pg.Pool,
  societe: string,
  par: string,
  cloture: string,
  depuis = "2020-01-01",
): Promise<void> {
  // Une fiche ne se réécrit pas : la précédente se clôt le jour où la nouvelle s'ouvre.
  await admin.query(
    `update identity.fiches_fiscales set valid_to = $2::date
      where tenant_id = $1 and valid_to is null`,
    [societe, depuis],
  );
  await admin.query(
    `insert into identity.fiches_fiscales (tenant_id, cloture_exercice, source, valid_from, created_by)
     values ($1, $2, 'saisie', $4::date, $3)`,
    [societe, cloture, par, depuis],
  );
}

/**
 * La tour ouvre la relecture de nuit le temps d'une épreuve : sans elle,
 * `app.relecture_de_nuit` ne programme rien, quel que soit le réglage du dossier (audit de
 * durcissement du 16 décembre 2026, piège 3a). Rend une fonction qui redonne à la tour
 * l'état qu'elle avait. Le réglage est une suite de décisions : une ligne de plus, la
 * précédente recopiée, seul `actif` change.
 */
export async function ouvrirLaRelectureDeNuitALaTour(admin: pg.Pool): Promise<() => Promise<void>> {
  const decider = async (actif: boolean) => {
    const { rows } = await admin.query<{ avant: boolean }>(
      `insert into plateforme.reglages_relecture_nuit
         (actif, fenetre_debut, fenetre_fin, plafond_usd_24h_plateforme, plafond_usd_24h_dossier,
          relectures_max_24h_dossier, part_max_plafond_mensuel, alerte_retard_nuits, motif)
       select $1, r.fenetre_debut, r.fenetre_fin, r.plafond_usd_24h_plateforme,
              r.plafond_usd_24h_dossier, r.relectures_max_24h_dossier, r.part_max_plafond_mensuel,
              r.alerte_retard_nuits, 'épreuve : la tour ouvre la relecture de nuit'
         from plateforme.relecture_nuit_en_vigueur() r
       returning (select v.actif from plateforme.relecture_nuit_en_vigueur() v) as avant`,
      [actif],
    );
    return rows[0]!.avant;
  };
  const avant = await decider(true);
  return async () => {
    await decider(avant);
  };
}

/** Donne des questions à Malica : l'essai d'une société n'en a que quelques-unes, une comptabilité aucune. */
export async function donnerDesQuestions(admin: pg.Pool, organisation: string, nombre: number) {
  await admin.query(
    `insert into facturation.questions_donnees
       (tenant_id, licence_id, cabinet_id, nombre, chaque_mois, motif, donne_par)
     select o.id, case when o.kind <> 'cabinet' then facturation.licence_de(o.id) end,
            case when o.kind = 'cabinet' then o.id end, $2, false, 'essai', o.created_by
       from identity.organizations o where o.id = $1`,
    [organisation, nombre],
  );
}

export async function monterUneSociete(marque: string): Promise<SocieteDEssai> {
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  const gens = {} as Record<Personne, Utilisateur>;
  for (const p of Object.keys(PRENOMS) as Personne[]) {
    const u = await creerCompte(`${marque}-${p}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(u, `compte ${p}`);
    gens[p] = u;
    await sousIdentiteDuServeur(u.id, (db) => identite.ecrireMonProfil(db, PRENOMS[p], "Essai"));
  }

  const legalId = matriculeDEssai();
  const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
    sousIdentiteDuServeur(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization($1, $2, $3, $4, $5, $6) as id`,
        [kind, nom, "autonome", mf, "TN", "TND"],
      );
      return rows[0]!.id;
    });
  const nomDuCabinet = `COMPTA ${marque}`;
  const pme = await creer(gens.amel, "pme", `SOCIETE ${marque}`, legalId);
  const cabinet = await creer(gens.expert, "cabinet", nomDuCabinet, null);

  // L'offre Team ouvre les sièges ; le propriétaire y passe par la vraie porte.
  await ouvrirLOffreEnBase(gens.amel.id, pme, "team");
  for (const [p, role] of Object.entries(ROLES) as Array<[Personne, string]>) {
    await admin.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)",
      [pme, gens[p].id, role],
    );
  }

  await sousIdentiteDuServeur(gens.expert.id, (db) =>
    identite.proposerMandat(db, cabinet, legalId),
  );
  const [propose] = await sousIdentiteDuServeur(gens.amel.id, (db) =>
    identite.mandatsProposes(db, pme),
  );
  assert.ok(propose, "le mandat proposé");
  await sousIdentiteDuServeur(gens.amel.id, (db) =>
    identite.repondreAuMandat(db, propose.id, true),
  );

  const pack = (
    await admin.query<{ id: string }>(
      `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
        order by effective_from desc limit 1`,
    )
  ).rows[0]!.id;
  const motifs: Record<string, string> = {};
  for (const m of await sousIdentiteDuServeur(gens.expert.id, (db) => supervision.motifs(db, "fr")))
    motifs[m.code] = m.id;

  const fait = (qui: Personne, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentiteDuServeur(gens[qui].id, (db) =>
      executerRpc(db, { depot, methode: nom, args }),
    );
  };

  let n = 0;
  const deposer = async (qui: Personne, vis: "personnel" | "entite") => {
    n += 1;
    const p = (await fait(qui, "capture.enregistrer", {
      tenantId: pme,
      source: "photo",
      vis,
      idempotencyKey: `${marque}-${qui}-${n}`,
      contentType: "image/jpeg",
      pageCount: 1,
    })) as { id: string };
    return p.id;
  };

  const lire = async (qui: Personne, pieceId: string) => {
    await sousIdentiteDuServeur(gens[qui].id, (db) => lireLaPieceDEssai(db, pieceId));
  };

  const exoneree: LigneDEssai[] = [
    { account_code: "601", libelle: "Achat", debit: "100.000", credit: "0", tax_code: "EXO" },
    { account_code: "401", libelle: "Fournisseur", debit: "0", credit: "100.000", tax_code: null },
  ];
  const priseEnCharge = async (
    pieceId: string,
    lignes: LigneDEssai[] = exoneree,
    date = "2026-10-02",
  ) => {
    await sousIdentiteDuServeur(gens.expert.id, (db) =>
      db.query(`select public.piece_type_etabli_par_le_cabinet($1)`, [pieceId]),
    );
    const e = await sousIdentiteDuServeur(gens.expert.id, (db) =>
      office.propose(db, {
        pieceId,
        journal: "ACH",
        date,
        libelle: "Facture essai",
        packVersionId: pack,
        devise: "TND",
        lignes,
      }),
    );
    await sousIdentiteDuServeur(gens.expert.id, (db) => office.book(db, e));
    return e;
  };

  const fermer = async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme, cabinet]],
      );
    } finally {
      await admin.end();
    }
  };

  return {
    pme,
    cabinet,
    nomDuCabinet,
    pack,
    motifs,
    gens,
    admin,
    fait,
    deposer,
    lire,
    priseEnCharge,
    // Amenée par sa comptabilité : ni invitation à refaire, ni essai (20261231667300).
    inviteeParLaComptabilite: async () => {
      await inviteeParLaComptabilite(admin, pme, gens.expert.id);
      await sansEssai(admin, pme);
    },
    fermer,
  };
}
