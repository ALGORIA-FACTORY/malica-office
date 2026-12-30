/**
 * L'accès — qui je suis dans cette organisation, et ce que j'y peux.
 *
 * Le rôle vient de l'adhésion (identity.memberships), la plateforme de
 * app.platform_operators. Aucun des deux n'est décidé ici : la base répond,
 * l'écran l'affiche, et les lectures du cabinet filtrent sur la même règle
 * (`app.mandats_visibles`).
 */
import type {
  CibleDuDroit,
  Droit,
  DroitsDuCabinet,
  MonAcces,
} from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";

export const acces = {
  async monAcces(db: Requete, tenantId: string): Promise<MonAcces> {
    const { rows } = await db.query<{
      r: { role: string | null; plateforme: boolean };
      droits: Droit[];
    }>(
      // Les droits viennent du référentiel (`ref.droits_des_roles`), par rôle
      // et type d'organisation, datés : l'écran ne déduit rien du rôle.
      `select public.mon_acces($1) as r, app.droits_dans($1) as droits`,
      [tenantId],
    );
    const r = rows[0]?.r;
    return {
      role: r?.role ?? null,
      plateforme: Boolean(r?.plateforme),
      droits: rows[0]?.droits ?? [],
    };
  },

  /**
   * Les droits réglables du cabinet, les défauts de chaque rôle et les décisions qui font foi.
   * Lu sous l'identité de l'appelant : la RLS ouvre les décisions aux membres du cabinet, et
   * les défauts viennent du référentiel (`app.droit_par_defaut`). Rien n'est recopié ici.
   */
  async droitsDuCabinet(db: Requete, cabinetId: string): Promise<DroitsDuCabinet> {
    const { rows } = await db.query<{ r: DroitsDuCabinet }>(
      `with o as (
         select o.kind, t.role_d_acces_total as total
           from identity.organizations o
           join ref.types_d_organisation t on t.code = o.kind
          where o.id = $1 and o.id in (select app.member_orgs())
       ), d as (
         select code, sort_order from app.droits_du_moment() where reglable
       ), derniere as (
         select distinct on (r.role, r.droit) r.role, r.droit, r.accorde
           from identity.droits_regles r
          where r.tenant_id = $1 and r.role is not null
          order by r.role, r.droit, r.decide_le desc
       ), du_membre as (
         select distinct on (r.membre, r.droit) r.membre, r.droit, r.accorde
           from identity.decisions_des_membres_v r
          where r.tenant_id = $1
          order by r.membre, r.droit, r.decide_le desc
       )
       select jsonb_build_object(
         'droits', coalesce((select jsonb_agg(code order by sort_order) from d), '[]'),
         'roles', coalesce((
           select jsonb_agg(jsonb_build_object(
                    'role', ro.role,
                    'droits', (select coalesce(jsonb_object_agg(d.code, jsonb_build_object(
                                 'defaut', app.droit_par_defaut(o.kind, ro.role, d.code),
                                 'regle', (select x.accorde from derniere x
                                            where x.role = ro.role and x.droit = d.code))), '{}')
                                 from d))
                  order by ro.sort_order)
             from ref.roles_d_adhesion ro, o
            where ro.org_kind = o.kind and ro.role is distinct from o.total), '[]'),
         'membres', coalesce((
           select jsonb_agg(jsonb_build_object(
                    'userId', m.membre,
                    'droits', (select jsonb_object_agg(x.droit, x.accorde) from du_membre x
                                where x.membre = m.membre)))
             from (select distinct membre from du_membre) m), '[]')
       ) as r
       from o`,
      [cabinetId],
    );
    return rows[0]?.r ?? { droits: [], roles: [], membres: [] };
  },

  async reglerUnDroit(
    db: Requete,
    cabinetId: string,
    cible: CibleDuDroit,
    droit: Droit,
    accorde: boolean | null,
  ): Promise<void> {
    await db.query(`select public.droit_regler($1, $2, $3, $4, $5)`, [
      cabinetId,
      "role" in cible ? cible.role : null,
      "membre" in cible ? cible.membre : null,
      droit,
      accorde,
    ]);
  },

  /**
   * La règle qui garde les portes du paramétrage (déclaration de TVA, règle
   * de change, réglages comptables), posée à l'appelant : l'écran n'offre une
   * portée que si la porte l'accepterait (recette H-19). Rien n'est recopié.
   */
  async peutArreterLeParametrage(
    db: Requete,
    cabinetId: string,
    portee: "dossier" | "cabinet",
    porteeId: string,
  ): Promise<boolean> {
    const { rows } = await db.query<{ peut: boolean }>(
      `select app.peut_arreter_le_parametrage($1, $2, $3) as peut`,
      [cabinetId, portee, porteeId],
    );
    return rows[0]?.peut === true;
  },

  /**
   * Puis-je valider ou retourner les écritures de ce dossier ? La règle de la porte de
   * supervision (`app.peut_superviser`), posée à l'appelant : l'écran dit « à accorder par le
   * Responsable » au lieu d'un bouton que la base refuserait. Rien n'est recopié.
   */
  async peutSuperviser(db: Requete, dossierId: string): Promise<boolean> {
    const { rows } = await db.query<{ peut: boolean }>(`select app.peut_superviser($1) as peut`, [
      dossierId,
    ]);
    return rows[0]?.peut === true;
  },
};
