/**
 * Les courriels du compte. Trois portent un lien secret : rendre l'accès à un
 * compte dont le mot de passe est perdu (`reinitialisation`), souhaiter la bienvenue
 * et la rappeler (`confirmation`, `rappel` : leur bouton prouve l'adresse). Les autres
 * mènent à une page ouverte à tous : des connexions ont échoué (`essais`), une
 * inscription a été demandée pour une adresse qui a déjà un accès (`inscription`).
 *
 * Le cadre commun (`cadre.ts`, maquette E03 du 13 novembre 2026), une version
 * texte qui dit la même chose. Le lien porte le secret dans le FRAGMENT
 * (`/reinitialiser#<secret>`, `/confirmer-adresse#<secret>`) : il n'est jamais
 * envoyé à un serveur, ni dans un journal d'accès, ni dans un en-tête Referer.
 * Les textes viennent de la base (`notif.libelles_courriel`), par famille.
 */

import { LOCALES, type Locale } from "@malica/socle/messages";

import { envoyerParBrevo, type ConfigurationCourriel } from "./brevo.ts";
import { cadreDeCourriel } from "./cadre.ts";
import { echapper } from "./charte.ts";
import { libelle, type Libelles } from "./libelles.ts";
import { consigner } from "../observabilite/journal.ts";
import { fuseauDeLaPlateforme } from "../horloge.ts";

/** L'heure de la plateforme, lisible dans la langue : « 16 nov. 2026 · 11:42 » ou « 12:42 ». */
function heure(d: Date, avecJour: boolean, locale: Locale): string {
  const f = new Intl.DateTimeFormat(locale, {
    ...(avecJour ? { day: "numeric", month: "short", year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    numberingSystem: "latn",
    timeZone: fuseauDeLaPlateforme(),
  }).formatToParts(d);
  const v = (t: string) => f.find((p) => p.type === t)?.value ?? "";
  const hm = `${v("hour")}:${v("minute")}`;
  return avecJour ? `${v("day")} ${v("month")} ${v("year")} · ${hm}` : hm;
}

/** Les familles de courriel, et le chemin de la page où mène leur bouton. */
const FAMILLES = {
  reinitialisation: "/reinitialiser",
  confirmation: "/confirmer-adresse",
  rappel: "/confirmer-adresse",
  essais: "/auth?mode=forgot",
  inscription: "/auth",
} as const;
type Famille = keyof typeof FAMILLES;

/** Les courriels qui accueillent. Leur bouton ouvre Malica, et prouve l'adresse au passage. */
const ACCUEIL: ReadonlySet<Famille> = new Set(["confirmation", "rappel"]);

/** « Ce n'est pas moi » : la même page, avec le même secret, mais elle n'arrête que les rappels. */
function lienPasMoi(lienBrut: string): string {
  const lien = new URL(lienBrut);
  lien.searchParams.set("arret", "1");
  return lien.toString();
}

/**
 * `quand` : quand la demande a été faite et jusqu'à quand le lien vaut
 * (maquette E03, « Demandé le » et « Valable jusqu'à »). Absent, le bloc ne s'affiche pas.
 * `libelles` : les textes du courriel dans la langue de la personne.
 */
export function courrielReinitialisation(
  lienBrut: string,
  libelles: Libelles,
  locale: string,
  quand?: { demandeLe: Date; expireLe: Date },
) {
  return courrielALien("reinitialisation", lienBrut, libelles, locale, quand);
}

function courrielALien(
  famille: Famille,
  lienBrut: string,
  libelles: Libelles,
  locale: string,
  quand?: { demandeLe: Date; expireLe: Date },
): {
  sujet: string;
  html: string;
  texte: string;
} {
  if (!/^https?:\/\//i.test(lienBrut)) throw new Error(`lien de ${famille} invalide`);
  const loc: Locale = (LOCALES as readonly string[]).includes(locale) ? (locale as Locale) : "fr";
  const l = libelles;
  const t = (cle: string) => libelle(l, `${famille}.${cle}`);
  const pasMoi = ACCUEIL.has(famille)
    ? { libelle: libelle(l, "adresse.pasMoi"), url: lienPasMoi(lienBrut) }
    : null;

  const texte = [
    libelle(l, "cadre.bonjour"),
    "",
    t("corps"),
    "",
    t("bouton"),
    lienBrut,
    "",
    t("note"),
    ...(pasMoi ? [`${pasMoi.libelle}\n${pasMoi.url}`] : []),
    "",
    libelle(l, "cadre.signatureTexte"),
  ].join("\n");

  const html = cadreDeCourriel({
    locale: loc,
    libelles: l,
    // Le repère et le lien des réglages partent de l'adresse publique, celle du lien.
    urlPublique: new URL(lienBrut).origin,
    apercu: t("apercu"),
    etiquette: { texte: libelle(l, "etiquette.securite"), signal: "info" },
    titre: t("titre"),
    paragraphesHtml: [echapper(t("corps"))],
    donnees: quand
      ? [
          {
            libelle: libelle(l, "donnee.demandeLe"),
            valeur: heure(quand.demandeLe, true, loc),
            mono: true,
          },
          {
            libelle: libelle(l, "donnee.valableJusqua"),
            // Le jour aussi, dès que le lien vaut au-delà du jour de la demande.
            valeur: heure(
              quand.expireLe,
              quand.expireLe.getTime() - quand.demandeLe.getTime() > 12 * 60 * 60 * 1000,
              loc,
            ),
            mono: true,
          },
        ]
      : [],
    action: { libelle: t("bouton"), url: lienBrut },
    noteHtml:
      echapper(t("note")) +
      (pasMoi
        ? ` <a class="m-t2" href="${echapper(pasMoi.url)}" style="color:inherit;text-decoration:underline;">${echapper(pasMoi.libelle)}</a>`
        : ""),
    raison: t("raison"),
  });

  return { sujet: t("sujet"), html, texte };
}

/** Envoie le lien de réinitialisation si Brevo est configuré. Ne lève jamais. */
export function envoyerReinitialisation(
  i: { email: string; secret: string; expireLe?: Date; locale: string; libelles: Libelles },
  config: ConfigurationCourriel | null,
  fetchImpl: typeof fetch = fetch,
) {
  return envoyerUnLien("reinitialisation", i, config, fetchImpl);
}

/** Souhaite la bienvenue ; le bouton prouve l'adresse. Ne lève jamais. */
export function envoyerConfirmationAdresse(
  i: { email: string; secret: string; locale: string; libelles: Libelles },
  config: ConfigurationCourriel | null,
  fetchImpl: typeof fetch = fetch,
) {
  return envoyerUnLien("confirmation", i, config, fetchImpl);
}

/** Rappelle un espace dont l'adresse attend encore sa preuve. Ne lève jamais. */
export function envoyerLeRappel(
  i: { email: string; secret: string; locale: string; libelles: Libelles },
  config: ConfigurationCourriel | null,
  fetchImpl: typeof fetch = fetch,
) {
  return envoyerUnLien("rappel", i, config, fetchImpl);
}

/** Dit au titulaire que des connexions à son compte ont échoué. Aucun secret. Ne lève jamais. */
export function envoyerLEssaiManque(
  i: { email: string; locale: string; libelles: Libelles },
  config: ConfigurationCourriel | null,
  fetchImpl: typeof fetch = fetch,
) {
  return envoyerUnLien("essais", i, config, fetchImpl);
}

/** Dit à une personne qui a déjà un accès qu'une inscription a été demandée. Ne lève jamais. */
export function envoyerLAccesExistant(
  i: { email: string; locale: string; libelles: Libelles },
  config: ConfigurationCourriel | null,
  fetchImpl: typeof fetch = fetch,
) {
  return envoyerUnLien("inscription", i, config, fetchImpl);
}

/** Envoie le lien si Brevo est configuré. Ne lève jamais : la réponse de l'API ne doit rien trahir. */
async function envoyerUnLien(
  famille: Famille,
  i: { email: string; secret?: string; expireLe?: Date; locale: string; libelles: Libelles },
  config: ConfigurationCourriel | null,
  fetchImpl: typeof fetch,
): Promise<"envoye" | "non_configure" | "echec"> {
  if (!config) {
    console.warn(`[${famille}] courriel non configuré : aucun lien envoyé`);
    return "non_configure";
  }
  try {
    const c = courrielALien(
      famille,
      `${config.urlPublique}${FAMILLES[famille]}${i.secret ? `#${i.secret}` : ""}`,
      i.libelles,
      i.locale,
      i.expireLe ? { demandeLe: new Date(), expireLe: i.expireLe } : undefined,
    );
    await envoyerParBrevo(
      {
        cle: config.cle,
        expediteur: config.expediteur,
        destinataire: i.email,
        sujet: c.sujet,
        html: c.html,
        texte: c.texte,
      },
      fetchImpl,
    );
    return "envoye";
  } catch (e) {
    console.error(`[${famille}] courriel non envoyé : ${(e as Error).message}`);
    // S27 : l'échec est une étape du journal (famille et cause), jamais l'adresse ni le lien.
    consigner("courriel", "erreur", {
      detail: { famille: famille, cause: (e as Error).message.slice(0, 200) },
    });
    return "echec";
  }
}
