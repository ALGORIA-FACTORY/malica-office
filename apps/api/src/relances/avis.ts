/**
 * Les avis qui sonnent sur le téléphone : la base décide, ce travailleur porte.
 *
 * Un tour réserve des avis (`notif.reserver_avis`, qui juge l'heure de la personne et regroupe), les
 * remet à Firebase Cloud Messaging pour chacun des téléphones de la personne, puis inscrit le résultat
 * (`notif.remettre`). Comme pour les courriels, l'envoi se fait hors de toute transaction.
 *
 * Aucune clé : l'API s'appelle avec l'identité de la machine (`jetonDeLaMachine`), dont le compte de
 * service porte le rôle d'envoi. Une variable l'ouvre, `FIREBASE_PROJET` ; absente, rien n'est réservé.
 */
import type { Requete } from "../db.ts";
import { jetonDeLaMachine } from "../malica/lecture/acces-fournisseur.ts";
import { consigner } from "../observabilite/journal.ts";

interface AvisARemettre {
  envois: string[];
  code: string;
  titre: string;
  corps: string;
  chemin: string;
  appareils: Array<{ id: string; adresse: string }>;
}

/** Combien d'avis un tour remet au plus. */
const PAR_TOUR = 100;
/** Un avis échoué, ou réservé par un processus tombé, repart après ce délai. */
const DUREE_RESERVATION = "10 minutes";
/** Plus vieux, un avis ne sonne plus : il se lit dans l'application. */
const FRAICHEUR = "2 days";
/** Un téléphone éteint plus longtemps ne sonnera pas au rallumage. */
const VIE_CHEZ_GOOGLE = "86400s";
const DELAI_MS = 10_000;

/** L'identifiant d'un projet Google Cloud. */
const FORME_DU_PROJET = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

export function projetDesAvis(env: Record<string, string | undefined>): string | null {
  const projet = env["FIREBASE_PROJET"]?.trim() ?? "";
  return FORME_DU_PROJET.test(projet) ? projet : null;
}

export interface DependancesDesAvis {
  executer: <T>(travail: (db: Requete) => Promise<T>) => Promise<T>;
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  jeton?: (url: string) => Promise<string | undefined>;
}

/** `perdu` : cette adresse ne vaudra plus jamais, l'application a été retirée ou son adresse changée. */
type Issue = { sorte: "remis" } | { sorte: "perdu" } | { sorte: "echec"; erreur: string };

/** Google nomme la cause dans `details` ; le code HTTP seul ne distingue pas un projet mal réglé. */
function lireLeRefus(statut: number, corps: unknown): Issue {
  const erreur = (corps as { error?: { status?: string; details?: unknown[] } } | null)?.error;
  const details = (erreur?.details ?? []) as Array<{
    errorCode?: string;
    fieldViolations?: Array<{ field?: string }>;
  }>;
  const code = details.find((d) => d.errorCode)?.errorCode ?? erreur?.status ?? "";
  const surLAdresse = details.some((d) =>
    d.fieldViolations?.some((v) => v.field === "message.token"),
  );
  if (code === "UNREGISTERED" || code === "SENDER_ID_MISMATCH" || surLAdresse)
    return { sorte: "perdu" };
  return { sorte: "echec", erreur: `fcm ${statut} ${code}`.trim() };
}

export async function tourDesAvis(d: DependancesDesAvis) {
  const bilan = { remis: 0, echecs: 0, appareilsPerdus: 0, ferme: false };
  const projet = projetDesAvis(d.env);
  if (!projet) return { ...bilan, ferme: true };

  const avis = await d.executer(async (db) => {
    const { rows } = await db.query<AvisARemettre>(
      "select * from notif.reserver_avis($1, $2::interval, $3::interval)",
      [PAR_TOUR, DUREE_RESERVATION, FRAICHEUR],
    );
    return rows;
  });
  if (avis.length === 0) return bilan;

  const url = `https://fcm.googleapis.com/v1/projects/${projet}/messages:send`;
  const jeton = await (d.jeton ?? jetonDeLaMachine)(url);
  const envoyer = d.fetchImpl ?? fetch;

  const remettre = async (a: AvisARemettre, adresse: string): Promise<Issue> => {
    if (!jeton) return { sorte: "echec", erreur: "la machine n'a pas d'identité Google" };
    try {
      const r = await envoyer(url, {
        method: "POST",
        headers: { authorization: `Bearer ${jeton}`, "content-type": "application/json" },
        body: JSON.stringify({
          message: {
            token: adresse,
            notification: { title: a.titre, body: a.corps },
            data: { chemin: a.chemin },
            android: {
              priority: "HIGH",
              ttl: VIE_CHEZ_GOOGLE,
              // Un avis du même genre remplace le précédent, il ne s'empile pas.
              notification: { tag: a.code },
            },
          },
        }),
        signal: AbortSignal.timeout(DELAI_MS),
      });
      if (r.ok) return { sorte: "remis" };
      return lireLeRefus(r.status, await r.json().catch(() => null));
    } catch (e) {
      return { sorte: "echec", erreur: e instanceof Error ? e.name : "échec" };
    }
  };

  for (const a of avis) {
    const issues = await Promise.all(
      a.appareils.map(async (appareil) => ({
        appareil,
        issue: await remettre(a, appareil.adresse),
      })),
    );
    const perdus = issues.filter((i) => i.issue.sorte === "perdu");
    const echec = issues.map((i) => i.issue).find((i) => i.sorte === "echec");
    // Un téléphone a sonné : la personne est prévenue, on ne la dérange pas deux fois.
    const remis = issues.some((i) => i.issue.sorte === "remis");
    const resultat = remis ? "remis" : echec ? "echoue" : "refuse";
    const erreur = remis ? null : (echec?.erreur ?? "aucun téléphone ne répond à son adresse");
    await d.executer(async (db) => {
      for (const { appareil } of perdus)
        await db.query("select notif.appareil_perdu($1, $2)", [appareil.id, appareil.adresse]);
      await db.query("select notif.remettre(e, $2, $3) from unnest($1::uuid[]) e", [
        a.envois,
        resultat,
        erreur,
      ]);
    });
    // Ni l'adresse du téléphone, ni le texte.
    consigner("envoi", remis ? "ok" : "erreur", {
      cle: a.envois[0]!,
      detail: { canal: "telephone", resultat },
    });
    bilan.appareilsPerdus += perdus.length;
    if (remis) bilan.remis += 1;
    else bilan.echecs += 1;
  }
  return bilan;
}
