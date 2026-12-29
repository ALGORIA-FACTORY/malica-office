/**
 * La signature des mises à jour en vol — ce qui doit être vrai avant l'envoi.
 *
 *   node --experimental-strip-types outils/signature-en-vol.mjs coherence
 *   node --experimental-strip-types outils/signature-en-vol.mjs canal <cible>
 *
 * Un canal « …-signe » (`VITE_CANAL_OTA`, `apps/web/.env.coque-<cible>`) ne
 * reçoit que des envois signés. Trois pièces vont ensemble :
 *
 *   - la clé PRIVÉE, secret CAPGO_CLE_SIGNATURE de l'environnement GitHub
 *     `mise-a-jour-en-vol` : une seule personne la crée et la garde. Ni ce
 *     dépôt, ni ce script ne la créent ;
 *   - la clé PUBLIQUE, `plugins.CapacitorUpdater.publicKey` dans
 *     `apps/web/capacitor.config.ts` : elle n'est pas secrète, elle est cuite
 *     dans l'application par `cap sync`, donc livrée par le magasin seul ;
 *   - le canal signé, cuit dans le bundle web.
 *
 * La clé publique et les canaux signés se posent dans le même changement, et
 * l'application du magasin passe avant le premier envoi signé : une application
 * sans la clé ne sait pas ouvrir un envoi signé, une application avec la clé
 * refuse un envoi en clair. `coherence` refuse l'un sans l'autre.
 *
 * `canal` écrit pour `$GITHUB_ENV` le canal de la cible et s'il est signé ; s'il
 * l'est, il exige que la clé privée du secret soit celle de la clé publique.
 * Aucun message ne montre une clé.
 */
import { createPrivateKey, createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** La cible de l'envoi (le choix de `ota.yml`) et son fichier de build. */
export const CIBLES = {
  pilote: "coque-pilote",
  production: "coque-prod",
  staging: "coque-staging",
};

const WEB = new URL("../apps/web/", import.meta.url);
/** Le format de `capgo key create`, le seul que l'outil d'envoi et le greffon lisent. */
const enTete = (genre) => `-----BEGIN RSA ${genre} KEY-----`;
const estSigne = (canal) => canal.endsWith("-signe");

/** Le canal cuit dans le bundle de cette cible : l'envoi va là, et nulle part ailleurs. */
export function canalDeLaCible(cible) {
  const mode = Object.hasOwn(CIBLES, cible) ? CIBLES[cible] : null;
  if (!mode) throw new Error(`cible inconnue : ${cible}`);
  const env = readFileSync(new URL(`.env.${mode}`, WEB), "utf8");
  const canal = /^VITE_CANAL_OTA=(\S+)\s*$/m.exec(env)?.[1];
  if (!canal) throw new Error(`VITE_CANAL_OTA manque dans apps/web/.env.${mode}`);
  return canal;
}

/** La clé publique de l'application, telle que `cap sync` la cuira. */
export async function clePublique() {
  const { default: config } = await import(new URL("capacitor.config.ts", WEB));
  return config.plugins?.CapacitorUpdater?.publicKey;
}

/** Pourquoi ces canaux et cette clé publique ne vont pas ensemble, ou `null`. */
export function defautDeCoherence(canaux, publique) {
  const signes = canaux.filter(estSigne);
  if (!publique) {
    return signes.length === 0
      ? null
      : `canal signé sans clé publique (${signes.join(", ")}) : l'application ne vérifierait rien. ` +
          "Poser plugins.CapacitorUpdater.publicKey dans apps/web/capacitor.config.ts.";
  }
  const anciens = canaux.filter((c) => !estSigne(c));
  return anciens.length === 0
    ? null
    : `la clé publique est posée, mais une cible suit encore un ancien canal (${anciens.join(", ")}) : ` +
        "la nouvelle application y refuserait les envois en clair. Passer VITE_CANAL_OTA au canal signé.";
}

/** Pourquoi cette clé privée ne peut pas signer pour cette application, ou `null`. */
export function defautDeLaCle(privee, publique) {
  if (!privee?.trim()) {
    return "le secret CAPGO_CLE_SIGNATURE est absent de l'environnement GitHub mise-a-jour-en-vol : rien n'est envoyé.";
  }
  if (!publique?.trim()) {
    return "publicKey est absente de apps/web/capacitor.config.ts : l'application ne saurait pas vérifier cet envoi.";
  }
  if (!privee.trim().startsWith(enTete("PRIVATE"))) {
    return "CAPGO_CLE_SIGNATURE n'est pas une clé privée créée par « capgo key create ».";
  }
  if (!publique.trim().startsWith(enTete("PUBLIC"))) {
    return "publicKey n'est pas une clé publique créée par « capgo key create ».";
  }
  let cle;
  try {
    cle = createPrivateKey(privee.trim());
  } catch {
    return "CAPGO_CLE_SIGNATURE n'est pas une clé privée lisible : le secret a été coupé ou mal collé.";
  }
  if (cle.asymmetricKeyDetails?.modulusLength !== 2048) {
    return "CAPGO_CLE_SIGNATURE doit être une clé RSA de 2048 bits, la taille que le greffon attend.";
  }
  let attendue;
  try {
    attendue = createPublicKey(publique.trim());
  } catch {
    return "publicKey n'est pas une clé publique lisible.";
  }
  return createPublicKey(cle).equals(attendue)
    ? null
    : "la clé privée du secret et la clé publique de l'application ne vont pas ensemble : les téléphones refuseraient cet envoi.";
}

async function principal([commande, cible]) {
  const publique = await clePublique();
  const incoherence = defautDeCoherence(Object.keys(CIBLES).map(canalDeLaCible), publique);
  if (incoherence) return incoherence;
  if (commande === "coherence") {
    console.log(
      publique ? "Envois signés, clé publique posée." : "Envois en clair, sans clé publique.",
    );
    return null;
  }
  if (commande !== "canal") return "Usage : signature-en-vol.mjs coherence | canal <cible>";
  const canal = canalDeLaCible(cible);
  const signe = estSigne(canal);
  if (signe) {
    const defaut = defautDeLaCle(process.env["CAPGO_CLE_SIGNATURE"], publique);
    if (defaut) return defaut;
  }
  console.log(`CANAL=${canal}\nSIGNE=${signe ? "oui" : "non"}`);
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const defaut = await principal(process.argv.slice(2)).catch((e) => e.message);
  if (defaut) {
    console.error(`::error::${defaut}`);
    process.exit(1);
  }
}
