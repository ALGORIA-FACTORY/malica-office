/**
 * La réconciliation des paiements (lot S1, R8 : aucun silence).
 *
 * Un lien de paiement ouvert chez le prestataire peut être payé sans que ni le retour du navigateur
 * ni la notification (le webhook) n'arrivent : le client ferme l'onglet, Flouci épuise ses relances.
 * L'argent est entré, personne ne le sait. Ce travailleur interroge, chez le prestataire qui l'a
 * créé, chaque lien ouvert que la base désigne (`fabrique.liens_a_relire`, fenêtre lue dans
 * le réglage de la tour) : s'il est payé, la relecture du serveur (`verifierPourLeServeur`)
 * l'inscrit, au nom de qui l'a préparé, même parti depuis ; sinon il reste ouvert. Un
 * prestataire qui ne répond pas donne un échec nommé, jamais un silence ; la tour liste ce que
 * personne n'a constaté
 * (`plateforme.a_traiter`, famille « lien_non_constate »).
 *
 * Un seul passage à la fois, même si deux API tournent : le verrou consultatif de session.
 */
import {
  horsRlsAuthentificationSeule,
  sousIdentiteDuServeur,
  sousVerrouDeSession,
  type Requete,
} from "../db.ts";
import { facturation } from "../depots/facturation.ts";
import { tracerUnTravail } from "../observabilite/journal.ts";

const CADENCE_MS = 15 * 60 * 1000;
const PREMIER_TOUR_MS = 2 * 60 * 1000;

/** Ce qu'un tour a fait : combien de liens regardés, et ceux qui n'ont pas pu l'être. */
export interface BilanDeLaReconciliation {
  regardes: number;
  echecs: Array<{ paiement: string; cause: string }>;
}

/** Ce qu'un tour demande à la base ; les épreuves y mettent leur transaction et leur faux prestataire. */
export interface DependancesDeLaReconciliation {
  lister: () => Promise<Array<{ paiement_id: string; payeur: string }>>;
  sousIdentite: <T>(payeur: string, travail: (db: Requete) => Promise<T>) => Promise<T>;
}

const PAR_DEFAUT: DependancesDeLaReconciliation = {
  lister: async () =>
    (
      await horsRlsAuthentificationSeule((db) =>
        db.query<{ paiement_id: string; payeur: string }>(
          "select paiement_id, payeur from fabrique.liens_a_relire()",
        ),
      )
    ).rows,
  sousIdentite: sousIdentiteDuServeur,
};

/** Un tour, sous le rôle de l'API : chaque paiement dans sa propre transaction. */
export async function tourDeReconciliation(
  d: DependancesDeLaReconciliation = PAR_DEFAUT,
): Promise<BilanDeLaReconciliation> {
  const rows = await d.lister();
  const echecs: BilanDeLaReconciliation["echecs"] = [];
  for (const p of rows) {
    try {
      await d.sousIdentite(p.payeur, (db) => facturation.verifierPourLeServeur(db, p.paiement_id));
    } catch (e) {
      const cause = e instanceof Error ? e.message : "inconnue";
      echecs.push({ paiement: p.paiement_id, cause });
      console.error(`[reconciliation] paiement ${p.paiement_id} : ${cause}`);
    }
  }
  return { regardes: rows.length, echecs };
}

/** Lancé par `server.ts` : jamais par les épreuves, qui lisent la base. */
export function demarrerLaReconciliation() {
  const tic = async () => {
    try {
      const cle = await horsRlsAuthentificationSeule(async (db) => {
        const { rows } = await db.query<{ cle: string }>(
          "select hashtextextended('reconciliation_des_paiements', 0)::text as cle",
        );
        return rows[0]!.cle;
      });
      await tracerUnTravail(
        "reconciliation_des_paiements",
        null,
        () => sousVerrouDeSession(cle, () => tourDeReconciliation()),
        {
          juger: (b) => ({
            issue: b && b.echecs.length > 0 ? "erreur" : "ok",
            resultat: b ? `${b.regardes} regardé(s), ${b.echecs.length} échec(s)` : "sans_passage",
          }),
        },
      );
    } catch (e) {
      console.error("[reconciliation] passage interrompu :", e instanceof Error ? e.message : e);
    }
  };
  setTimeout(() => void tic(), PREMIER_TOUR_MS).unref();
  setInterval(() => void tic(), CADENCE_MS).unref();
}
