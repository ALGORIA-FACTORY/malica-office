/**
 * Deux contrôles normatifs de `ref.entry_controls` qui se jugent au moment d'écrire, et non sur un modèle :
 *
 *   LIAISON_OBLIGATOIRE    un rôle sans compte n'en reçoit jamais un deviné. La proposition ne se
 *                          compose pas, et nomme le rôle ; le texte est celui de la base ;
 *   REVENU_NON_ANNULABLE   un avoir de vente motivé par un défaut de recouvrement (NC 03 § 25) : le
 *                          revenu ne s'annule pas, la créance devient douteuse. Signalé, jamais bloqué :
 *                          la comptabilité a le dernier mot.
 */
import { comparable } from "@malica/socle/mot-comparable";
import type { ParLangue } from "@malica/socle/phrase";
import type { PropositionDePiece } from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";

/** Le référentiel ne relie ce rôle à aucun compte pour ce dossier. */
export class LiaisonObligatoire extends Error {
  readonly role: string;
  constructor(role: string) {
    super(`LIAISON_OBLIGATOIRE: ${role}`);
    this.role = role;
  }
}

export async function refusSansLiaison(db: Requete, role: string): Promise<PropositionDePiece> {
  const { rows } = await db.query<ParLangue>(
    `select replace(k.message, '{role}', '« ' || coalesce(r.libelle, $1) || ' »') as fr,
            replace(coalesce(k.message_en, k.message), '{role}', '“' || coalesce(r.libelle, $1) || '”') as en,
            replace(coalesce(k.message_ar, k.message), '{role}', '«' || coalesce(r.libelle, $1) || '»') as ar
       from ref.entry_controls k
       left join ref.account_roles r on r.code = $1
      where k.code = 'LIAISON_OBLIGATOIRE'`,
    [role],
  );
  const dit = rows[0]!;
  return { ok: false, raison: dit.fr, dites: [dit], raisonCode: "compte_manquant" };
}

/** L'avoir dit-il, dans son motif ou ses lignes, que le client n'a pas payé ? */
export async function avoirPourDefautDeRecouvrement(
  db: Requete,
  {
    pieceId,
    pack,
    jour,
    articles,
  }: { pieceId: string; pack: string; jour: string; articles: readonly (string | null)[] },
): Promise<boolean> {
  const { rows } = await db.query<{ textes: string[]; formes: string[] }>(
    `select coalesce((select array_agg(c.valeur)
               from capture.champs_lus c
              where c.piece_id = $1 and c.grille_code = 'avoir'
                and c.champ_code in ('motif', 'designation') and c.valeur is not null
                and c.lecture_id = (select d.lecture_id from capture.champs_lus d
                                     where d.piece_id = $1 order by d.created_at desc, d.lecture_id limit 1)),
              '{}') as textes,
            coalesce((select array_agg(f.forme) from ref.formes_des_valeurs f
              where f.pack_version_id = $2 and f.domaine = 'defaut_de_recouvrement'
                and f.valid_from <= $3::date and (f.valid_to is null or f.valid_to >= $3::date)),
              '{}') as formes`,
    [pieceId, pack, jour],
  );
  const { textes, formes } = rows[0]!;
  const mots = (s: string) =>
    ` ${comparable(s)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .join(" ")} `;
  const dits = [...textes, ...articles.filter((a) => a !== null)].map(mots);
  return formes.some((f) => dits.some((d) => d.includes(mots(f))));
}
