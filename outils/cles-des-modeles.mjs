/**
 * Les clés des modèles sont-elles acceptées ? — avant l'épreuve de nuit.
 *
 * Une clé présente et refusée (401, 403) faisait échouer la lecture en « lecteur
 * indisponible » : le journal accusait la chaîne, et rien ne nommait la clé.
 * Chaque fournisseur est ici interrogé sur la liste de ses modèles, un appel sans
 * jetons, donc gratuit. Seul un refus d'accès compte : un autre code, ou un
 * réseau muet, laisse l'épreuve conclure. La clé ne s'écrit nulle part.
 *
 *   node outils/cles-des-modeles.mjs   # code 1 si une clé est absente ou refusée
 */
import { pathToFileURL } from "node:url";

/** Les fournisseurs de la chaîne de lecture ; Claude a un repli, son absence avertit. */
export function fournisseurs(env) {
  const porteur = (cle) => ({ Authorization: `Bearer ${cle}` });
  // Seule l'origine compte, comme dans l'API (`origineQwen`) : le réglage porte parfois un chemin.
  const origine = URL.parse(env.QWEN_BASE_URL ?? "")?.origin;
  return [
    {
      nom: "QWEN_API_KEY",
      url: origine && `${origine}/compatible-mode/v1/models`,
      entetes: porteur,
      requis: true,
    },
    {
      nom: "DEEPSEEK_API_KEY",
      url: "https://api.deepseek.com/models",
      entetes: porteur,
      requis: true,
    },
    {
      nom: "ANTHROPIC_API_KEY",
      url: "https://api.anthropic.com/v1/models",
      entetes: (cle) => ({ "x-api-key": cle, "anthropic-version": "2023-06-01" }),
      requis: false,
    },
  ];
}

/** « acceptee », « absente », « refusee » ou « incertaine », avec le code reçu. */
export async function eprouver(f, cle, appeler = fetch) {
  if (!cle || !f.url) return { etat: "absente" };
  try {
    const r = await appeler(f.url, {
      headers: f.entetes(cle),
      signal: AbortSignal.timeout(20_000),
    });
    if (r.status === 401 || r.status === 403) return { etat: "refusee", code: r.status };
    return r.ok ? { etat: "acceptee" } : { etat: "incertaine", code: r.status };
  } catch {
    return { etat: "incertaine" };
  }
}

const DIRE = {
  acceptee: "clé acceptée",
  absente: "clé absente",
  refusee: "clé refusée par le fournisseur",
  incertaine: "clé non vérifiée",
};

async function principal() {
  let bloquee = false;
  for (const f of fournisseurs(process.env)) {
    const { etat, code } = await eprouver(f, process.env[f.nom]);
    const phrase = `${f.nom} : ${DIRE[etat]}${code ? ` (${code})` : ""}`;
    if (etat === "absente" || etat === "refusee") {
      bloquee ||= f.requis;
      console.log(`::${f.requis ? "error" : "warning"} title=${DIRE[etat]}::${phrase}`);
    } else console.log(phrase);
  }
  process.exitCode = bloquee ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await principal();
