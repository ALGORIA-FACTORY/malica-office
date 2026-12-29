/**
 * L'activité d'une société dans la nomenclature de son pays, et ce que la loi en fait dépendre.
 *
 * La recherche propose des codes depuis les mots de la carte fiscale ou de la
 * personne, le moteur (@malica/socle) décide. Rien ici ne suppose : un fait inconnu devient une
 * question, une activité que le texte ne nomme pas n'a pas de règle.
 */
import {
  reglesApplicables,
  type ConditionDeRegle,
  type CritereDActivite,
  type RegleDActivite,
} from "@malica/socle/engines/regles-d-activite";
import type { Locale } from "@malica/socle/messages-langues";

import type { Requete } from "../db.ts";
import { enDate } from "./dates.ts";
import { identite } from "./identite.ts";
import { refusMetier } from "./refus-metier.ts";

export interface ActiviteProposee {
  code: string;
  libelle: string;
  comprend: string | null;
  neComprendPas: string | null;
}

export interface Activite {
  code: string;
  libelle: string;
  nomenclature: string;
}

/** Une classe que des mots de la carte ou d'une discussion désignent. */
export interface ActiviteReliee {
  code: string;
  libelle: string;
  origine: "carte" | "discussion";
  mots: string;
  depuis: string;
}

export interface ActiviteDuDossier {
  carte: { mots: string } | null;
  /** Ce que la personne a dit d'abord, puis la carte. */
  relevees: ActiviteReliee[];
}

export interface RegleDite {
  code: string;
  effet: string;
  reference: string;
  phrase: string;
  /** Le paramètre daté qui porte le taux ; `valeur` nulle : aucun n'est daté à ce jour. */
  parametre: { code: string; valeur: string | null } | null;
  /** Les articles du corpus qui la portent ; vide : le corpus ne les a pas. */
  textes: { corpus: string; numero: string }[];
}

export interface GroupeDeDroit {
  groupe: string;
  libelle: string;
  retenue: RegleDite | null;
  /** Les règles qui passeraient devant, et ce qu'il faut demander pour le savoir. */
  enAttente: { regle: RegleDite; faits: { code: string; question: string }[] }[];
  /** Rien n'est retenu parce que le texte exclut lui-même l'activité : ses mots et sa référence. */
  exclusion: { phrase: string; reference: string } | null;
}

interface ZoneDeDeveloppement {
  delegation: string;
  gouvernorat: string;
  groupe: number;
}

export interface DroitDeLActivite {
  activite: Activite;
  /** La délégation dite, lue dans l'annexe du décret ; nulle : la personne n'en a pas dit. */
  zone: { trouvee: ZoneDeDeveloppement | null; proches: ZoneDeDeveloppement[] } | null;
  groupes: GroupeDeDroit[];
}

const PROPOSITIONS = 8;

/** Une valeur dite dans la forme de son type ; tout le reste se refuse, rien ne se devine. */
const FORMES: Readonly<Record<string, RegExp>> = {
  booleen: /^(?:oui|non)$/,
  nombre: /^\d+(?:\.\d+)?$/,
  date: /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/,
};

interface CritereEnBase extends CritereDActivite {
  phrase: string;
}

interface RegleEnBase extends RegleDActivite {
  effet: string;
  reference: string;
  phrase: string;
  parametre: string | null;
  valeur: string | null;
  textes: RegleDite["textes"];
  criteres: CritereEnBase[];
}

/** La classe, dans l'édition en vigueur au jour dit, avec ses parents jusqu'à la section. */
async function classeAu(
  db: Requete,
  jurisdiction: string,
  code: string,
  jour: string,
): Promise<{ activite: Activite; chaine: string[] } | null> {
  const { rows } = await db.query<Activite & { chaine: string[] }>(
    `with recursive montee as (
       select a.nomenclature, a.code, a.parent, a.libelle, 0 as n
         from ref.activites a
         join ref.nomenclatures_d_activite e
           on e.jurisdiction = a.jurisdiction and e.code = a.nomenclature
          and e.valid_from <= $3::date and (e.valid_to is null or e.valid_to > $3::date)
        where a.jurisdiction = $1 and a.code = $2 and a.niveau = 'classe'
       union all
       select p.nomenclature, p.code, p.parent, p.libelle, m.n + 1
         from montee m
         join ref.activites p on p.jurisdiction = $1 and p.nomenclature = m.nomenclature
                             and p.code = m.parent)
     select (array_agg(code order by n))[1] as code, (array_agg(libelle order by n))[1] as libelle,
            nomenclature, array_agg(code order by n) as chaine
       from montee group by nomenclature`,
    [jurisdiction, code, jour],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    activite: { code: r.code, libelle: r.libelle, nomenclature: r.nomenclature },
    chaine: r.chaine,
  };
}

async function juridictionDe(db: Requete, tenantId: string): Promise<string> {
  const { rows } = await db.query<{ jurisdiction: string }>(
    "select jurisdiction from identity.organizations where id = $1",
    [tenantId],
  );
  if (!rows[0]) throw refusMetier("refus.activite.societe_introuvable");
  return rows[0].jurisdiction;
}

/** Un nom de lieu sans accent, sans casse et sans ponctuation : « Béja Nord » se lit « beja nord ». */
const nomDeLieu = (texte: string): string =>
  texte
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Le même nom, ou rien : un nom approchant se montre à la personne, il ne décide pas. */
async function zoneAu(
  db: Requete,
  jurisdiction: string,
  delegation: string,
  jour: string,
): Promise<NonNullable<DroitDeLActivite["zone"]>> {
  const { rows } = await db.query<ZoneDeDeveloppement>(
    `select delegation, gouvernorat, groupe from ref.zones_de_developpement_regional
      where jurisdiction = $1 and valid_from <= $2::date and (valid_to is null or valid_to > $2::date)
      order by gouvernorat, delegation`,
    [jurisdiction, jour],
  );
  const dit = nomDeLieu(delegation);
  const trouvee = rows.find((z) => nomDeLieu(z.delegation) === dit) ?? null;
  const contient = (nom: string) => ` ${nomDeLieu(nom)} `.includes(` ${dit} `);
  const proches =
    trouvee || dit === ""
      ? []
      : rows.filter((z) => contient(z.delegation) || contient(z.gouvernorat));
  return { trouvee, proches };
}

async function reglesAu(db: Requete, jurisdiction: string, jour: string): Promise<RegleEnBase[]> {
  const { rows } = await db.query<
    Omit<RegleEnBase, "validFrom" | "validTo"> & { valid_from: unknown; valid_to: unknown }
  >(
    `with parametres as (
       select code, valeur_num::text as valeur from ref.fiscal_parameters
        where jurisdiction = $1 and valid_from <= $2::date and (valid_to is null or valid_to > $2::date))
     select r.code, r.groupe, r.rang, r.toutes_activites as "toutesActivites", r.effet, r.reference,
            r.phrase, r.parametre, p.valeur, r.valid_from, r.valid_to,
            coalesce((select jsonb_agg(jsonb_build_object(
                        'activite', c.activite_code, 'sens', c.sens, 'niveau', c.niveau,
                        'fait', c.fait, 'attendu', c.attendu, 'phrase', c.phrase))
                        from legal.criteres_d_activite c
                       where c.jurisdiction = r.jurisdiction
                         and c.regle = coalesce(r.criteres_de, r.code)), '[]') as criteres,
            coalesce((select jsonb_agg(jsonb_build_object(
                        'fait', k.fait, 'operateur', k.operateur,
                        'valeur', coalesce(k.valeur, s.valeur)) order by k.fait, k.operateur)
                        from legal.conditions_de_regle k
                        left join parametres s on s.code = k.parametre
                       where k.jurisdiction = r.jurisdiction and k.regle = r.code), '[]') as conditions,
            coalesce((select jsonb_agg(jsonb_build_object('corpus', t.corpus, 'numero', t.numero)
                                       order by t.corpus, t.numero)
                        from legal.textes_de_regle t
                       where t.jurisdiction = r.jurisdiction and t.regle = r.code), '[]') as textes
       from legal.regles_d_activite r
       join ref.groupes_de_regles g on g.code = r.groupe
       left join parametres p on p.code = r.parametre
      where r.jurisdiction = $1 and r.valid_from <= $2::date
        and (r.valid_to is null or r.valid_to > $2::date)
      order by g.ordre, r.rang`,
    [jurisdiction, jour],
  );
  return (
    rows
      .map(({ valid_from, valid_to, ...r }) => ({
        ...r,
        criteres: r.criteres,
        conditions: r.conditions as ConditionDeRegle[],
        validFrom: enDate(valid_from) ?? "",
        validTo: enDate(valid_to),
      }))
      // Un seuil que la base ne date pas à ce jour ne se remplace pas : la règle se tait.
      .filter((r) => r.conditions.every((c) => c.valeur !== null))
  );
}

/** Les questions et les noms de groupes, dans la langue de la personne. */
async function libelles(
  db: Requete,
  langue: Locale,
): Promise<{ questions: Map<string, string>; noms: Map<string, string> }> {
  const { rows } = await db.query<{ question: boolean; key: string; value: string }>(
    `select ns = 'fait_d_activite' as question, key, value from ref.labels
      where (ns = 'fait_d_activite' or ns = 'groupe_de_regles') and locale = $1`,
    [langue],
  );
  const de = (question: boolean) =>
    new Map(rows.filter((r) => r.question === question).map((r) => [r.key, r.value]));
  return { questions: de(true), noms: de(false) };
}

export const activites = {
  /**
   * Les classes que ces mots, ou ce code, désignent. Une proposition, jamais un choix. Un mot rare
   * pèse plus qu'un mot courant (« commerce »), et le libellé plus que la note.
   */
  async proposer(db: Requete, tenantId: string, texte: string): Promise<ActiviteProposee[]> {
    const { rows } = await db.query<ActiviteProposee>(
      `with classes as (
         select a.code, a.libelle, a.comprend, a.ne_comprend_pas, a.recherche
           from identity.organizations o
           join ref.nomenclatures_d_activite n
             on n.jurisdiction = o.jurisdiction and n.valid_from <= current_date
            and (n.valid_to is null or n.valid_to > current_date)
           join ref.activites a on a.jurisdiction = n.jurisdiction and a.nomenclature = n.code
          where o.id = $1 and a.niveau = 'classe'),
       trouves as (
         select c.code, t.lexeme, case when 'A' = any(t.weights) then 3 else 1 end as place
           from classes c, unnest(c.recherche) t
          where t.lexeme in (select lexeme from unnest(to_tsvector('french',
                  translate(lower($2), 'àâäçéèêëîïôöùûüÿœ', 'aaaceeeeiioouuuyo'))))),
       rarete as (
         select lexeme, ln((select count(*) from classes)::numeric / count(*)) as poids
           from trouves group by lexeme),
       notes as (
         select t.code, sum(t.place * r.poids) as note
           from trouves t join rarete r using (lexeme) group by t.code)
       select c.code, c.libelle, c.comprend, c.ne_comprend_pas as "neComprendPas"
         from classes c left join notes n using (code)
        where n.code is not null or c.code = btrim($2)
        order by (c.code = btrim($2)) desc, n.note desc, length(c.libelle), c.code
        limit $3`,
      [tenantId, texte, PROPOSITIONS],
    );
    return rows;
  },

  /** L'activité telle que la fiche la porte, et les classes déjà reliées. */
  async duDossier(db: Requete, tenantId: string): Promise<ActiviteDuDossier> {
    const fiche = await identite.ficheCourante(db, tenantId);
    const { rows } = await db.query<Omit<ActiviteReliee, "depuis"> & { valid_from: unknown }>(
      `select d.activite_code as code, a.libelle, d.origine, d.mots, d.valid_from
         from identity.activites_du_dossier d
         join ref.activites a on a.jurisdiction = d.jurisdiction and a.nomenclature = d.nomenclature
                             and a.code = d.activite_code
        where d.tenant_id = $1 and d.valid_to is null
        order by d.origine desc, d.created_at desc`,
      [tenantId],
    );
    const mots = fiche?.secteur?.trim();
    return {
      carte: mots ? { mots } : null,
      relevees: rows.map(({ valid_from, ...r }) => ({ ...r, depuis: enDate(valid_from) ?? "" })),
    };
  },

  /** Relie des mots à une classe ; la base vérifie qu'ils ont été écrits. Faux : rien de nouveau. */
  async relever(
    db: Requete,
    input: {
      tenantId: string;
      code: string;
      origine: "carte" | "discussion";
      mots: string | null;
      conversationId: string;
    },
  ): Promise<boolean> {
    const { rows } = await db.query<{ ecrit: boolean }>(
      "select public.activite_du_dossier_relever($1, $2, $3, $4, $5) as ecrit",
      [input.tenantId, input.code, input.origine, input.mots, input.conversationId],
    );
    return rows[0]!.ecrit;
  },

  /**
   * Ce que la loi dit de cette activité, au jour de l'opération. `faits` : ce que la personne a dit ;
   * la forme juridique vient de la fiche.
   */
  async droit(
    db: Requete,
    input: {
      tenantId: string;
      activite: string;
      jour: string;
      faits: Record<string, string>;
      /** La délégation de l'investissement ; trouvée dans l'annexe, elle établit le groupe de zones. */
      delegation?: string;
      langue?: Locale;
    },
  ): Promise<DroitDeLActivite> {
    const { rows: connus } = await db.query<{ code: string; type: string }>(
      "select code, type from ref.faits_d_activite",
    );
    const types = new Map(connus.map((f) => [f.code, f.type]));
    for (const [code, valeur] of Object.entries(input.faits)) {
      const forme = FORMES[types.get(code) ?? ""];
      if (!forme?.test(valeur)) throw refusMetier("refus.activite.fait_inconnu");
    }
    const jurisdiction = await juridictionDe(db, input.tenantId);
    const classe = await classeAu(db, jurisdiction, input.activite, input.jour);
    if (!classe) throw refusMetier("refus.activite.classe_attendue");
    const langue = input.langue ?? "fr";
    const fiche = await identite.ficheCourante(db, input.tenantId);
    const regles = await reglesAu(db, jurisdiction, input.jour);
    const { questions, noms } = await libelles(db, langue);
    const zone =
      input.delegation === undefined
        ? null
        : await zoneAu(db, jurisdiction, input.delegation, input.jour);
    const faits = {
      ...(fiche?.formeJuridique
        ? { personne_morale: fiche.formeJuridique === "morale" ? "oui" : "non" }
        : {}),
      ...input.faits,
      ...(zone?.trouvee ? { zone_developpement_groupe: String(zone.trouvee.groupe) } : {}),
    };
    const parCode = new Map(regles.map((r) => [r.code, dite(r)]));
    const motsQuiExcluent = (x: { regle: string; activite: string }) => {
      const r = regles.find((y) => y.code === x.regle)!;
      const critere = r.criteres.find((c) => c.activite === x.activite && c.sens === "exclu")!;
      return { phrase: critere.phrase, reference: r.reference };
    };
    return {
      activite: classe.activite,
      zone,
      groupes: reglesApplicables({ regles, chaine: classe.chaine, faits, jour: input.jour }).map(
        (c) => ({
          groupe: c.groupe,
          libelle: noms.get(c.groupe) ?? c.groupe,
          retenue: c.retenue === null ? null : parCode.get(c.retenue)!,
          enAttente: c.enAttente.map((e) => ({
            regle: parCode.get(e.regle)!,
            faits: e.faits.map((code) => ({ code, question: questions.get(code) ?? code })),
          })),
          exclusion: c.exclusion ? motsQuiExcluent(c.exclusion) : null,
        }),
      ),
    };
  },
};

const dite = (r: RegleEnBase): RegleDite => ({
  code: r.code,
  effet: r.effet,
  reference: r.reference,
  phrase: r.phrase,
  parametre: r.parametre === null ? null : { code: r.parametre, valeur: r.valeur },
  textes: r.textes,
});
