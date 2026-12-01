/**
 * Une base se monte en UTF-8, ou ne se monte pas.
 *
 * ================================================================== POURQUOI
 *
 * Les règles de famille de charge (`ref.charge_famille_rules`) sont des expressions régulières
 * écrites en UTF-8 : `op[eé]rateur`, `min[eé]rale`. Dans une base en `SQL_ASCII` — ce que donne
 * `initdb` dans un conteneur sans locale —, PostgreSQL lit ce `[eé]` octet par octet : « opérateur »
 * ne correspond plus, et « Bureau opérateur… » comme « Eau minérale… » retombent sur NON_CLASSE,
 * sans une erreur. Relevé le 1er décembre 2026 : deux épreuves (`le-non-classe-des-vraies-factures`,
 * `le-vocabulaire-du-12-octobre`) échouaient sur une base montée ainsi, et passaient sur une base
 * UTF-8 ; la cause n'était ni un service absent ni le code, c'était l'encodage de la base.
 *
 * Un référentiel silencieusement faux est la pire erreur (R4) : le montage s'arrête avant de le
 * produire, et dit comment monter la base.
 */

/** Le message de refus pour cet encodage, ou `null` s'il convient. */
export function encodageDeLaBaseRefuse(encodage) {
  if (encodage === "UTF8") return null;
  return (
    `La base est en ${encodage ?? "encodage inconnu"}, pas en UTF8 : les règles du référentiel ` +
    "(accents des motifs de famille, libellés) s'y liraient octet par octet et classeraient mal, " +
    "sans erreur. Créez la base en UTF-8 : " +
    "create database <nom> template template0 encoding 'UTF8' lc_collate 'C.UTF-8' lc_ctype 'C.UTF-8' " +
    "(ou la locale UTF-8 du serveur)."
  );
}

/** Lit l'encodage de la base connectée ; rend le message de refus ou `null`. */
export async function verifierLEncodageDeLaBase(client) {
  const { rows } = await client.query("show server_encoding");
  return encodageDeLaBaseRefuse(rows[0]?.["server_encoding"]);
}
