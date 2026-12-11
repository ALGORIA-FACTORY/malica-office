/**
 * L'arrivée — le premier écran du dirigeant : sa société, et son matricule fiscal à confirmer.
 *
 * Écran de la PME : la carte d'identification de la société, telle que Malica l'a lue. Le
 * dirigeant vérifie le matricule et la raison sociale, puis confirme (il entre dans le
 * produit) ou corrige (il va à la fiche, seul écran qui écrit ces champs).
 *
 * L'écran ne fait aucun appel : les valeurs descendent de la coque PME, qui les a déjà.
 * Un champ vide s'affiche « — », jamais une valeur inventée. Il porte son propre bandeau
 * du haut, qui efface celui de la mise en page.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ChampDuMatricule } from "@/components/malica/champ-du-matricule";
import portraitMalica from "@/assets/malica.webp";
import { HorsDeLArchive } from "@/components/malica/bandeau-societe-archivee";
import { EtapesDuDepart } from "@/components/malica/etapes-du-depart";
import { usePme } from "@/components/malica/pme-context";
import { useArriveeVue } from "@/hooks/use-arrivee-vue";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/pme/bienvenue")({
  head: () => ({
    meta: [
      { title: "Votre société — Malica Office" },
      {
        name: "description",
        content: "Votre matricule fiscal, à confirmer avant qu'il ne bouge plus.",
      },
      { property: "og:title", content: "Votre société — Malica Office" },
      {
        property: "og:description",
        content: "Votre matricule fiscal. Vérifiez-le maintenant.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  // Une société archivée ne se voit pas offrir l'arrivée (re-test F-21).
  component: () => (
    <HorsDeLArchive>
      <Bienvenue />
    </HorsDeLArchive>
  ),
});

/**
 * L'absence, dite d'un signe.
 *
 * Trois états et pas deux (`MEMOIRE-DU-PROJET.md`) : la valeur, le vide, et
 * l'absence. Un champ que rien ne sert porte ce trait — il ne porte jamais
 * une valeur de maquette.
 */
const ABSENT = "—";

/** La valeur, ou le trait — une chaîne blanche n'est pas une valeur. */
function ouAbsent(valeur: string | null): string {
  return valeur !== null && valeur.trim().length > 0 ? valeur : ABSENT;
}

/**
 * L'arrivée — le premier écran qu'un dirigeant voit, porté sur le dessin
 * validé (`malica-manquants.html`, vue « arr »).
 *
 * ====================================================== CE QUI A CHANGÉ ICI
 *
 * Cette route portait la présentation en pleine encre — « Je m'appelle
 * Malica », trois promesses, fond noir. Le dessin la remplace par la carte
 * d'identification fiscale : le dirigeant arrive, voit ce que Malica a lu de
 * sa carte, et l'arrête. On remplace le balisage, pas le câblage.
 *
 * ================================================= `.top` EST DEHORS, ET POURQUOI
 *
 * Dans la maquette, `.top` est DEDANS `.pad` — sur les six vues rendues, sans
 * exception. Dans le produit il est dehors, en frère de `.pad`, comme sur
 * `pme.regler`. Ce n'est pas un écart de confort : la feuille donne une
 * gouttière à CHACUN des deux (`[data-surface="pme"] .pad` et les deux
 * déclarations de `.top`, à 1.25rem). Imbriqués, la flèche de retour part à
 * 2.5rem quand la carte part à 1.25rem — le dirigeant verrait sa barre du
 * haut décalée de vingt pixels vers l'intérieur. La feuille n'est pas à
 * nous ; c'est le balisage qui s'aligne sur elle.
 *
 * `.app` n'est pas rendu non plus : la coque et la barre du bas sont tenues
 * par le layout `pme.tsx`, qui pose aussi `data-surface="pme"` sur un
 * ancêtre. Les marges négatives annulent son `px-4 py-5`.
 *
 * ===================================================== ELLE A SON PROPRE `.top`
 *
 * Donc l'en-tête du layout s'efface tout seul, par
 * `.app:has([data-ecran] .top) > header { display: none }`. Rien à ajouter,
 * et surtout rien d'autre : un second en-tête donnerait les deux barres
 * empilées.
 *
 * ============================================ CE QUI N'EST PAS BRANCHÉ, ET POURQUOI
 *
 * Cet écran ne fait AUCUN appel, et c'est voulu : c'est un écran d'accueil,
 * il n'en faisait aucun avant, et on ne lui en ajoute pas. Les deux valeurs
 * qu'il montre descendent du shell, qui les a déjà — `pme.matricule` et
 * `pme.orgName` ne coûtent pas une requête.
 *
 * - « Adresse du siège » : elle descend du shell avec le dossier (la vue des
 *   organisations la porte depuis la recette du 8 novembre 2026). Le cabinet
 *   la saisit en ouvrant le dossier ; sans elle, le champ dit `—`, et la
 *   rangée mène à l'écran qui l'écrira.
 * - « créer la société » ne crée rien ici, et ne peut pas : le dossier est
 *   déjà ouvert AVANT que cet écran ne s'affiche — c'est son `tenantId` et
 *   son `orgName` qui remplissent la carte qu'on voit. `identite.
 *   createOrganization` et `identite.ouvrirDossier` sont au contrat, mais
 *   les appeler ici créerait un doublon du dossier courant. Le geste garde
 *   donc ce qu'il faisait : il acquitte l'arrivée et entre dans le produit,
 *   l'obturateur ouvert.
 * - « Corriger · saisie au clavier » mène à `pme.fiche`, le seul écran qui
 *   écrit ces champs (`identite.etablirFiche`) et qui accepte la frappe.
 *   Le matricule s'y corrige aussi, d'après la carte lue et sur confirmation
 *   (`identite.corrigerMatricule`, 7 décembre 2026) : la rangée du matricule
 *   mène donc à un écran qui peut le changer. Naviguer n'est pas appeler :
 *   rien n'est ajouté au câblage.
 * - Les quatre forfaits rendent cette vue à l'octet près (2507 pour les
 *   quatre, mesuré). Aucun bloc conditionnel d'abonnement n'est donc écrit.
 *
 * ==================================================== ET ELLE NE REVIENT PAS
 *
 * `pme.index` renvoie ici tant que `dossierNeuf` et que le COMPTE n'a pas vu
 * l'arrivée (lu sur le serveur : ni reconnexion ni autre appareil ne la
 * rejouent). Les TROIS sorties — la flèche, « c'est exact », « corriger » — marquent donc
 * l'arrivée vue. Sans cela l'écran serait un écran dont on ne peut pas
 * sortir : on en part, et l'accueil y renvoie aussitôt.
 */
function Bienvenue() {
  const { t } = useI18n();
  const pme = usePme();
  const navigate = useNavigate();
  const arrivee = useArriveeVue();

  /** La flèche : on s'en va, et l'arrivée a eu son tour. */
  const plusTard = () => {
    arrivee.marquerVue();
    void navigate({ to: "/pme" });
  };

  /**
   * « C'est exact » : on entre dans le produit. Qui a promis la suite (forfait, puis
   * comptabilité) la voit d'abord ; les autres entrent par « Ajouter des pièces » (C1).
   */
  const commencer = async () => {
    // Le matricule saisi s'écrit AVANT d'entrer : il est enregistré, pas seulement affiché.
    if (!pme.matricule && saisie.trim() !== "") {
      try {
        await enregistrer.mutateAsync();
      } catch {
        return; // le message est déjà à l'écran ; l'arrivée n'est pas marquée vue
      }
    }
    arrivee.marquerVue();
    void navigate({ to: promettreLaSuite ? "/pme/suite" : "/pme/capturer" });
  };

  /** « Corriger » : la fiche, seul écran qui écrit ces champs — matricule compris, d'après la carte. */
  const corriger = () => {
    arrivee.marquerVue();
    void navigate({ to: "/pme/fiche" });
  };

  // Le matricule se saisit ici quand il manque : une fois, il ne se change plus (recette du 14 novembre).
  const [saisie, setSaisie] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const qc = useQueryClient();
  const enregistrer = useMutation({
    mutationFn: () =>
      office().identity.definirOrganisation({
        tenantId: pme.tenantId,
        name: pme.orgName,
        legalId: saisie.trim(),
        jurisdiction: pme.jurisdiction,
      }),
    onSuccess: async () => {
      setErreur(null);
      await qc.invalidateQueries({ queryKey: ["my-organizations"] });
    },
    onError: (e: unknown) =>
      setErreur(texteDeLErreur(e, "routes/_authenticated/pme.bienvenue", t("common.error"))),
  });

  const matricule = ouAbsent(pme.matricule);
  const raison = ouAbsent(pme.orgName);
  const adresse = ouAbsent(pme.adresse);
  // « Choisir votre forfait, puis inviter votre comptabilité » ne se promet
  // qu'à qui peut les faire : le propriétaire principal d'une société qui paie
  // seule. Un dirigeant dont la comptabilité a choisi l'abonnement, ou un
  // co-propriétaire, ne touche ni à l'un ni à l'autre (recette du 11 novembre).
  const ligne = pme.forfait.ligne;
  const promettreLaSuite = ligne?.titulaire === true && !ligne.pris_en_charge_par;

  return (
    <div
      data-ecran="bienvenue"
      data-famille="papiers"
      className="-mx-4 -my-5 flex min-h-0 flex-1 flex-col"
    >
      {/* ── la barre du haut ───────────────────────────────────────────── */}
      <div className="top">
        {/* `pme.regler.retour` est « Retour » dans les trois langues, et c'est
            la clé que portent maintenant les DIX `.bk` du produit — la
            bibliothèque, la TVA et le dossier l'ont rejointe le 19 octobre
            2026, quand le retour est passé à une seule forme. */}
        <button type="button" className="bk" aria-label={t("pme.regler.retour")} onClick={plusTard}>
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{t("pme.bienvenue.barre")}</span>
        <EtapesDuDepart courante="verifier" />
      </div>

      {/* Sur poste de bureau, deux colonnes : la carte lue à gauche, les champs à droite. */}
      <div className="pad bp-deux">
        <div className="bp-colonne">
          {/*
           * La carte, dessinée. `aria-hidden` : c'est la DÉPICTION d'un carton,
           * et ce qu'elle porte est redit juste dessous, en rangées étiquetées.
           * Lue par une synthèse, elle dirait deux fois le même matricule sans
           * dire ce qu'il est.
           */}
          <div className="carte" aria-hidden>
            <span className="ban" />
            <span className="t">{t("pme.bienvenue.carteBandeau")}</span>
            <span className="mf">{matricule}</span>
            <span className="nm">{raison}</span>
            <span className="ln" style={{ top: "74%", width: "44%" }} />
            <span className="ln" style={{ top: "84%", width: "30%" }} />
            <span className="sc" />
          </div>

          {/* ── elle se nomme, puis elle dit ce qu'elle a fait ──────────── */}
          <div className="sgn">
            <span className="ph">
              <img src={portraitMalica} alt="Malica" width={620} height={620} />
            </span>
            <b>{t("malica.chat.her")}</b>
          </div>
          {/* « Voici votre matricule » n'est dit que quand on le montre (recette du 14 novembre). */}
          <div className="dit">
            {pme.matricule ? t("pme.bienvenue.ditTitre") : t("pme.bienvenue.ditSansMatricule")}
            <em>
              {pme.matricule ? t("pme.bienvenue.ditSous") : t("pme.bienvenue.ditSousSansMatricule")}
            </em>
          </div>
        </div>

        <div className="bp-colonne">
          {/* ── les trois champs lus, chacun corrigeable ────────────────── */}
          <div className="sec">
            <h2>{t("pme.bienvenue.barre")}</h2>
            <span>{t("pme.bienvenue.secEtat")}</span>
          </div>

          {pme.matricule ? (
            <button type="button" className="rw" onClick={corriger}>
              <i aria-hidden>
                <IconeCarte />
              </i>
              <span className="bd">
                <b>{matricule}</b>
                <span>{t("pme.recu.matricule")}</span>
              </span>
            </button>
          ) : (
            <div className="rw">
              <i aria-hidden>
                <IconeCarte />
              </i>
              <span className="bd">
                <label htmlFor="matricule-saisie">
                  <b>{t("pme.bienvenue.matricule.saisir")}</b>
                  <span>{t("pme.bienvenue.matricule.aide")}</span>
                </label>
                <ChampDuMatricule
                  id="matricule-saisie"
                  className="num"
                  jurisdiction={pme.jurisdiction}
                  value={saisie}
                  onChange={setSaisie}
                />
                {erreur ? <span role="alert">{erreur}</span> : null}
              </span>
            </div>
          )}

          <button type="button" className="rw" onClick={corriger}>
            <i aria-hidden>
              <IconePiece />
            </i>
            <span className="bd">
              <b>{raison}</b>
              <span>{t("onboarding.name")}</span>
            </span>
          </button>

          {/* L'adresse que le cabinet a saisie ; le trait seulement quand personne ne l'a donnée. */}
          <button type="button" className="rw" onClick={corriger}>
            <i aria-hidden>
              <IconeSiege />
            </i>
            <span className="bd">
              <b>{adresse}</b>
              <span>{t("pme.bienvenue.champAdresse")}</span>
            </span>
          </button>

          <div className="regle">
            <IconeInfo />
            <span>{t("pme.bienvenue.regle")}</span>
          </div>

          {/* ── les deux départs ───────────────────────────────────────── */}
          <div className="go">
            <button type="button" className="pr" onClick={() => void commencer()}>
              {t("pme.bienvenue.exact")}
            </button>
            <button type="button" className="sc2" onClick={corriger}>
              {t("pme.bienvenue.corriger")}
            </button>
          </div>

          {promettreLaSuite ? <p className="foot">{t("pme.bienvenue.pied")}</p> : null}
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 *
 *   LES SIGNES DU DESSIN
 *
 * Repris trait pour trait de la vue rendue. Ils portent `class="g"`, la seule
 * règle d'icône commune aux dix écrans : `stroke:currentColor`, `fill:none`,
 * bouts arrondis. La taille vient toujours du contexte (`.rw i svg`,
 * `.regle svg`), jamais de l'icône.
 */

/** Le carton d'identification : un rectangle, un portrait, deux lignes. */
function IconeCarte() {
  return (
    <svg viewBox="0 0 24 24" className="g">
      <rect x="2.5" y="5.5" width="19" height="13" rx="2" />
      <circle cx="8.5" cy="11" r="2.2" />
      <path d="M5 16a3.6 3.6 0 0 1 7 0M14.5 10h4M14.5 13.5h4" />
    </svg>
  );
}

/** Une pièce — la feuille au coin plié. Ici, la raison sociale. */
function IconePiece() {
  return (
    <svg viewBox="0 0 24 24" className="g">
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9 12h6M9 15.5h6" />
    </svg>
  );
}

/** Le siège — un toit et une porte. */
function IconeSiege() {
  return (
    <svg viewBox="0 0 24 24" className="g">
      <path d="M4 11.5L12 4.5l8 7V20H4z" />
      <path d="M10 20v-5h4v5" />
    </svg>
  );
}

/** Le cercle d'information — il ouvre une règle, jamais une alerte. */
function IconeInfo() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8v.3" />
    </svg>
  );
}
