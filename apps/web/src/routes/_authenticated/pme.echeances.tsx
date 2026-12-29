/**
 * Vos échéances — les dates qui viennent, annoncées à l'avance, jamais à la dernière minute.
 *
 * Écran de la PME : les échéances sont groupées en trois tranches (cette semaine, ce mois,
 * à venir) ; chaque ligne dit sa date et sa règle. La phrase de Malica passe avant la
 * liste : une échéance se prépare, elle ne se crie pas, et seule une échéance dépassée
 * prend la couleur d'alerte.
 *
 * Aucune date, aucun délai, aucun taux n'est écrit ici (R4) : chaque date vient de `dueDate`,
 * que la base dérive du pack de juridiction en vigueur. Les deux bornes du fichier ne sont
 * qu'un découpage d'affichage. Le contrat ne rend aucun montant : les montants s'affichent
 * « — ». Les lignes se lisent, elles ne mènent nulle part : aucune route n'ouvre une échéance.
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { CalendrierDesEcheances } from "@/components/malica/calendrier-des-echeances";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { OrigineDEcheance } from "@/components/malica/origine-d-echeance";
import { usePme } from "@/components/malica/pme-context";
import { useI18n, type MessageKey } from "@/i18n";
import { regrouperParJour, tranchesDesEcheances } from "@/lib/echeances-par-jour";
import { jourLocal } from "@/lib/lisible";
import { societesMontrees } from "@/lib/mes-societes";
import { office } from "@/verticals/malica-office/composition";
import { useRevenir } from "@/hooks/use-revenir";
import { jourLocal } from "@/lib/lisible";

export const Route = createFileRoute("/_authenticated/pme/echeances")({
  staticData: { titre: "pme.nav.echeances" },
  head: () => ({
    meta: [
      {
        name: "description",
        content: "Les dates qui viennent, annoncées à l'avance, jamais à la dernière minute.",
      },
      { property: "og:title", content: "Vos échéances — Malica Office" },
      {
        property: "og:description",
        content: "Les dates qui viennent, annoncées à l'avance.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PmeEcheances,
});

const JOUR_MS = 86_400_000;
const BORNE_SEMAINE = 7;
/** Ce que la dérivation reproche à la fiche, et la phrase qui le dit. */
const FICHE_A_COMPLETER: Record<string, MessageKey> = {
  "fiche.absente": "pme.echeances.fiche.absente",
  "fiche.incomplete": "pme.echeances.fiche.incomplete",
  "fiche.cloture_absente": "pme.echeances.fiche.clotureAbsente",
  "fiche.categorie_irpp_absente": "pme.echeances.fiche.categorieAbsente",
};

const OU = "routes/_authenticated/pme.echeances";

/* ===========================================================================
 *
 *   LES TROIS TRANCHES DU DESSIN — DES BORNES DE LECTURE, PAS DES DÉLAIS
 *
 * Le dessin groupe la liste en trois : « Cette semaine », « Ce mois »,
 * « À venir ». Ces deux bornes sont ce découpage, et rien d'autre : un
 * regroupement d'affichage.
 *
 * Elles ne sont PAS des constantes réglementaires, et la règle R4 n'est donc
 * pas ouverte ici : aucune date d'échéance, aucun délai légal, aucun taux
 * n'est écrit dans ce fichier. Chaque date affichée vient de `dueDate`, que la
 * base dérive du pack de juridiction en vigueur — c'est ce que dit la règle
 * sous le chiffre, et c'est vérifiable. Les dates de la maquette
 * (« 20 oct », « 28 oct », « 15 novembre ») ne sont pas recopiées.
 */

/**
 * Vos échéances — le dessin validé (`livraison/ecrans/malica-manquants.html`,
 * écran « Échéances »), porté sur la route qui portait déjà le calendrier.
 *
 * ========================================================= ANTICIPÉ, NON ANXIOGÈNE
 *
 * C'est la note du prototype, et elle commande encore la page : une échéance
 * n'est pas une alarme. Elle s'annonce, elle se prépare, et Malica dit combien
 * de temps il reste plutôt que de crier qu'il n'en reste plus.
 *
 * D'où l'ordre, inchangé : sa phrase D'ABORD — ici dans la tranche `.trd`,
 * juste sous le chiffre — la liste ensuite. Un écran qui ouvre sur une date en
 * rouge fait fermer l'application. La tranche ne prend `.am` que si quelque
 * chose est vraiment dépassé ; sinon elle reste à l'accent calme.
 *
 * ================================================ LE CSS EXISTE, ON NE L'ÉCRIT PAS
 *
 * `styles-pme.css` porte les règles du dessin sous
 * `[data-surface="pme"] [data-famille="papiers"]` — 126 règles, et c'est le
 * marqueur de famille qui les fait descendre. L'écran pose donc les DEUX
 * marqueurs : `data-famille="papiers"` pour les règles, `data-ecran="echeances"`
 * pour l'identité que l'audit recense.
 *
 * `data-ecran="echeances"` n'a aucune règle propre dans la feuille, et c'est
 * normal : tout vient de la famille. Son autre rôle est l'en-tête unique —
 * `.app:has([data-ecran] .top) > header{display:none}`. Cet écran rend son
 * `.top` (le dessin en a un), donc l'en-tête du layout s'efface tout seul. On
 * n'en ajoute pas un second.
 *
 * Classes employées, toutes relevées dans la feuille avant usage :
 * `.top .bk .ttl .ic`, `h1`, `.chiffre` + `u`, `.trd` + `.am`, `.regle`,
 * `.sec` + `h2` + `span`, `.rw` + `i` + `.am` + `.ve` + `.bd` + `b` + `span`
 * + `.acc` + `.rt` + `.vl` + `.dt`, `.card` + `p` + `.b` + `button.sec`, plus
 * `.pad` et `.g` qui sont au niveau de la surface. Aucune classe Tailwind sur
 * ces éléments : la seule exception est la racine, et ses `-mx-4 -my-5`
 * n'annulent que le `px-4 py-5` du `<main>` du layout.
 *
 * `.app` et `.nav` ne sont pas rendus — la coque et la barre du bas sont
 * tenues par le layout `pme.tsx`, une fois pour tous les écrans, et c'est lui
 * aussi qui pose `data-surface="pme"`. La rangée « Basic · Solo · Team ·
 * Premium » du dessin est une affordance de maquette : les quatre forfaits
 * rendent cet écran à l'octet près (4 611 o, même empreinte), il n'y a donc
 * aucun bloc conditionnel d'abonnement à écrire.
 *
 * =================================================== `.sec` VEUT DIRE DEUX CHOSES
 *
 * Dans cette feuille, `.sec` est à la fois le titre de section
 * (`.sec:not(button)`) et le bouton secondaire (`.card .b button.sec`). La
 * garde est `:not(button)` SEULE — pas `:not(button):not(a)`. Un `<a class="sec">`
 * recevrait donc les 28 px de marge et le `display:flex` du titre de section.
 * Le bouton secondaire de la carte est pour cette raison un vrai `<button>`
 * qui navigue, jamais un `<Link>`.
 *
 * ===================================== LES LIGNES SE LISENT, ELLES NE CLIQUENT PAS
 *
 * Le dessin fait de chaque ligne un `<button class="rw">`. Aucune route ne
 * mène à une échéance : il n'y a pas de `pme.echeance.$id`, et aucune méthode
 * du contrat n'en rend une seule. Les lignes sont donc des `<div class="rw">`,
 * comme sur `pme.regler` — un bouton qui ne mène nulle part est pire qu'une
 * ligne qui se lit. Elles redeviendront des boutons avec la route.
 *
 * ============================================= CE QUI N'EST PAS SERVI, ET POURQUOI
 *
 * - **Les montants.** `Echeance` (`packages/socle/src/ports/repositories.ts`)
 *   rend `{id, tenantId, kind, label, period, dueDate, status, faitLe, regle,
 *   texteSource, article, periodicite}`. Aucun montant. Le grand chiffre du
 *   dessin (« 4 286,000 »), le « Dont 1 486,000 cette semaine », les totaux de
 *   section (« 3 · 1 486,000 ») et chaque `.vl` de ligne affichent donc `—`.
 *   Les sections ne gardent que leur compte, qui est vrai. Un montant recopié
 *   de la maquette serait une faute, pas un exemple.
 * - **Les lignes fournisseur.** Le dessin mêle du fiscal (acompte, TVA, CNSS)
 *   et des pièces (« Ateliers Medina — solde », « Papeterie Centrale »,
 *   « SOTUMAG — solde à encaisser », « Traite BH »). `collab.echeances` ne rend
 *   que ce que la dérivation tire du pack : des obligations. Ces lignes-là ne
 *   sont pas inventées, et les deux signes du dessin qui les distinguaient (la
 *   feuille, la banque) ne sont pas rendus — toutes les lignes portent le signe
 *   de l'obligation, parce qu'elles en sont toutes une.
 * - **« Une pièce marquée “pas encore payé” arrive ici toute seule. »** La
 *   phrase de la règle promet un canal qui n'existe pas : rien ne remonte une
 *   pièce impayée dans ce calendrier. La règle ne garde donc que sa seconde
 *   moitié, qui est vraie et déjà traduite : `pme.echeances.source`.
 * - **« Je ne l'ai pas payé ».** Le second bouton de la carte voudrait
 *   `collab.marquerEcheance(id, false)`. La méthode est au contrat, mais cette
 *   route ne l'appelle pas aujourd'hui et on rhabille sans recâbler. Le bouton
 *   n'est pas rendu ; son geste reste à brancher.
 */
function PmeEcheances() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const navigate = useNavigate();
  const revenir = useRevenir();

  /*
   * LES SOCIÉTÉS MONTRÉES : celle de l'en-tête, ou toutes quand il dit « Toutes
   * les sociétés » (`pme.societeAffichee`, une seule sélection pour tous les
   * écrans — 10 novembre 2026). Le calendrier se dérive du pack à l'ouverture —
   * idempotent — puis se lit, pour chacune ; les deux appels prennent déjà une
   * liste de sociétés.
   */
  const societes = societesMontrees(pme);
  const plusieurs = societes.length > 1;
  const nomDeSociete = (id: string) => pme.dossiers.find((d) => d.id === id)?.name ?? "";
  const derivation = useQuery({
    queryKey: ["echeances-derivation", ...societes],
    queryFn: () => office().collab.deriverEcheances(societes),
    staleTime: 60_000,
  });
  const echeances = useQuery({
    queryKey: ["echeances", ...societes, locale],
    queryFn: () => office().collab.echeances(societes, locale),
    enabled: derivation.isFetched,
  });
  // La fiche ou le pack qui manque se dit pour UNE société : son lien mène à
  // la fiche du dossier ouvert, il ne se montre donc que pour celle-là.
  const raison = plusieurs ? null : (derivation.data?.[0]?.raison ?? null);

  const rows = echeances.data ?? [];
  const today = jourLocal(new Date());
  /*
   * Une ligne par jour (le dirigeant, 22 novembre 2026 : « groupée par jour, je ne
   * veux pas la composition »). Le jour dit le nombre de déclarations, jamais leur liste.
   */
  const parJour = regrouperParJour(rows, today);
  // Le retard se constate en base, à la dérivation : l'écran le lit, il ne le recalcule pas.
  const enRetard = parJour.filter((j) => !j.faites && j.premiere.status === "en_retard");
  const prochaine = parJour.find((j) => !j.faites && j.premiere.status === "a_venir") ?? null;
  const libelle = (j: (typeof parJour)[number]) =>
    j.seule ?? t("pme.home.ech.groupe", { count: j.n });
  /*
   * Le calendrier se prépare, puis se lit : quand la préparation a échoué, la relire relit aussi
   * les échéances, qui en dépendent.
   */
  const preparation = {
    ...derivation,
    refetch: () => derivation.refetch().then(() => echeances.refetch()),
  };
  /** Préparées et lues : sans cela, l'écran ne conclut ni « aucune » ni « la prochaine ». */
  const completes = derivation.isSuccess && echeances.isSuccess;
  const enPanne = derivation.isError || echeances.isError;

  const jour = (iso: string) =>
    new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short", timeZone: "UTC" }).format(
      new Date(`${iso}T00:00:00Z`),
    );

  const jours = (iso: string) =>
    Math.round(
      (new Date(`${iso}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / JOUR_MS,
    );

  /** Le jour même se dit avant l'accord : en français, zéro prendrait le singulier, « demain ». */
  const direLaProchaine = (label: string, count: number) =>
    count === 0
      ? t("pme.echeances.voice.next.aujourdhui", { label })
      : t("pme.echeances.voice.next", { label, count });

  /*
   * Rien ne se dit tant que les échéances ne sont pas lues : pilote, 24 novembre 2026,
   * « Aucune échéance dérivée du pack pour l'instant » pendant le chargement, avant
   * « 1 échéance dépassée ». En échec, la carte d'erreur parle seule.
   */
  const phrase = !completes
    ? null
    : rows.length === 0
      ? t("pme.echeances.voice.empty")
      : enRetard.length > 0
        ? t("pme.echeances.voice.late", { count: enRetard.length })
        : prochaine
          ? direLaProchaine(libelle(prochaine), jours(prochaine.dueDate))
          : t("pme.echeances.voice.empty");

  /** Le ton d'un jour : déposé, en retard, sous la semaine, ou rien. La liste et le calendrier le lisent. */
  const tonDe = (j: (typeof parJour)[number]) =>
    j.faites
      ? "acc"
      : j.premiere.status === "en_retard"
        ? "ve"
        : jours(j.dueDate) <= BORNE_SEMAINE
          ? "am"
          : "";

  /*
   * Les tranches du dessin. Toutes se comptent (les compteurs de l'ordinateur) ;
   * une tranche vide ne s'affiche pas dans la liste : un titre de section suivi
   * de rien ferait croire à une perte.
   */
  // Une échéance déposée va sous « Déposées », hors des compteurs (`tranchesDesEcheances`).
  const parTranche = tranchesDesEcheances(parJour, today);
  const toutesLesTranches = [
    { titre: t("relation.echeances.retard"), lignes: parTranche.retard, ton: "ve" },
    { titre: t("relation.echeances.semaine"), lignes: parTranche.semaine, ton: "am" },
    { titre: t("relation.echeances.mois"), lignes: parTranche.mois, ton: "" },
    { titre: t("pme.echeances.aVenir"), lignes: parTranche.suite, ton: "" },
  ];
  const deposees = { titre: t("pme.echeances.deposees"), lignes: parTranche.deposees, ton: "" };
  const tranches = [...toutesLesTranches, deposees].filter((tr) => tr.lignes.length > 0);

  return (
    <div
      data-ecran="echeances"
      data-famille="papiers"
      className="-mx-4 -my-5 flex min-h-0 flex-1 flex-col"
    >
      {/* ── la barre du haut ───────────────────────────────────────────── */}
      <div className="top">
        <button
          type="button"
          className="bk"
          aria-label={t("pme.regler.retour")}
          onClick={() => revenir("/pme")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{t("pme.echeances.title")}</span>
        <span className="ic" aria-hidden>
          <IconeCalendrier />
        </span>
      </div>

      <div className="pad">
        <h1>{t("pme.echeances.titre")}</h1>

        {/*
         * Le grand chiffre du dessin somme des dinars. Aucun montant n'est au
         * contrat : le chiffre est un `—` assumé, et le `<u>` le nomme.
         */}
        {enPanne ? null : (
          <div className="chiffre">
            —<u>{t("pme.echeances.sansMontant")}</u>
          </div>
        )}

        {/* Sa parole, dans la tranche. `.am` seulement si c'est vraiment dépassé. */}
        {phrase ? (
          <div className={enRetard.length > 0 ? "trd am" : "trd"}>
            <i aria-hidden />
            {phrase}
          </div>
        ) : null}

        {/*
         * La règle, réduite à ce qui est vrai : les dates viennent du pack, pas
         * des pièces. C'est `pme.echeances.source`, déjà traduite.
         */}
        <p className="regle">
          <IconeInfo />
          <span>{t("pme.echeances.source")}</span>
        </p>

        <LectureEnEchec lectures={[preparation, echeances]} ou={OU} surface="societe" />

        {raison && FICHE_A_COMPLETER[raison] ? (
          <div className="card">
            <p>{t(FICHE_A_COMPLETER[raison])}</p>
            <div className="b">
              <button
                type="button"
                onClick={() => {
                  // La fiche se lit sur le dossier ouvert : celui de la
                  // société montrée (revue de #211).
                  if (societes[0] && societes[0] !== pme.tenantId) pme.choisirDossier(societes[0]);
                  void navigate({ to: "/pme/fiche" });
                }}
              >
                {t("pme.echeances.fiche.lien")}
              </button>
            </div>
          </div>
        ) : raison === "pack.absent" ? (
          <div className="card" role="alert">
            <p>{t("pme.echeances.pack.absent")}</p>
          </div>
        ) : null}

        {/*
         * Les compteurs et le calendrier ne paraissent que sur ordinateur
         * (`styles-pme-bureau-chiffres.css`) : au téléphone, la liste suffit, et
         * son dessin ne change pas. La liste, elle, est enveloppée d'un bloc sans
         * style au téléphone — le tableau de l'ordinateur.
         */}
        {rows.length > 0 ? (
          <dl className="ec-compteurs">
            {toutesLesTranches.map((tr) => (
              <div key={tr.titre} data-ton={tr.lignes.length > 0 ? tr.ton || undefined : undefined}>
                <dt>{tr.titre}</dt>
                <dd>{tr.lignes.length}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <div className="ec-liste">
          {echeances.isPending ? (
            <p className="regle">
              <span>{t("common.loading")}</span>
            </p>
          ) : rows.length === 0 && !completes ? null : rows.length === 0 ? (
            <div className="card">
              <p>{t("pme.echeances.empty")}</p>
            </div>
          ) : (
            tranches.map((tr) => (
              <div key={tr.titre}>
                <div className="sec">
                  <h2>{tr.titre}</h2>
                  {/* Le compte, et lui seul : le total en dinars n'est pas servi. */}
                  <span>{tr.lignes.length}</span>
                </div>
                {tr.lignes.map((j) => {
                  const retard = !j.faites && j.premiere.status === "en_retard";
                  const deposee = j.faites;
                  const reste = jours(j.dueDate);
                  const ton = tonDe(j);
                  return (
                    <div className="rw" key={j.cle}>
                      <i className={ton === "acc" ? undefined : ton || undefined}>
                        <IconeObligation />
                      </i>
                      <span className="bd">
                        <b>{libelle(j)}</b>
                        <span className={ton || undefined}>
                          {deposee
                            ? t("pme.echeances.sous.deposee")
                            : retard
                              ? t("pme.echeances.sous.retard", { count: Math.abs(reste) })
                              : reste === 0
                                ? t("pme.home.ech.aujourdhui")
                                : t("pme.echeances.sous.avenir", { count: reste })}
                        </span>
                        <OrigineDEcheance echeance={j.premiere} />
                        {/* Toutes les sociétés : chaque jour dit la sienne. */}
                        {plusieurs ? <span>{nomDeSociete(j.tenantId)}</span> : null}
                      </span>
                      <span className="rt">
                        {/*
                         * `.vl` porte le montant dans le dessin. Faute de
                         * montant : `—`, ou l'état quand il y en a un à dire.
                         */}
                        <span className="vl">{deposee ? t("pme.echeances.reglee") : "—"}</span>
                        <span className="dt">{jour(j.dueDate)}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {rows.length > 0 ? (
          <CalendrierDesEcheances
            aujourdHui={today}
            jours={parJour.map((j) => ({ date: j.dueDate, ton: tonDe(j), libelle: libelle(j) }))}
          />
        ) : null}

        {/*
         * La carte du bas du dessin. Elle ne paraît que s'il y a vraiment un
         * retard — sinon elle inquiéterait pour rien, et l'écran est « non
         * anxiogène ». Son geste principal mène à la capture, qui existe ; le
         * « Je ne l'ai pas payé » du dessin attend `collab.marquerEcheance`.
         */}
        {enRetard.length > 0 ? (
          <div className="card" style={{ marginTop: "1.25rem" }}>
            <p>
              <b style={{ color: "var(--tx)" }}>
                {t("pme.echeances.retardTitre", { count: enRetard.length })}
              </b>{" "}
              {t("pme.echeances.retardTexte", { count: enRetard.length })}
            </p>
            <div className="b">
              <button
                type="button"
                onClick={() =>
                  void navigate({ to: "/pme/capturer", search: { depuis: "echeance" } })
                }
              >
                {t("pme.echeances.retardGeste")}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ===========================================================================
 *
 *   LES SIGNES DU DESSIN
 *
 * Repris trait pour trait de `malica-manquants.html`. Ils portent `class="g"`,
 * la règle d'icône commune à la surface : `stroke:currentColor`, `fill:none`,
 * bouts arrondis. La taille vient toujours du contexte (`.top .ic svg`,
 * `.rw i svg`, `.regle svg`), jamais de l'icône.
 */

/** Le calendrier — le signe de la barre du haut. */
function IconeCalendrier() {
  return (
    <svg viewBox="0 0 24 24" className="g">
      <rect x="3.5" y="4.5" width="17" height="16" rx="2" />
      <path d="M3.5 9.5h17M8 2.5v4M16 2.5v4" />
    </svg>
  );
}

/**
 * L'obligation — les barres. Le dessin alternait trois signes (barres,
 * feuille, banque) pour trois origines ; `collab.echeances` n'en rend qu'une,
 * l'obligation dérivée du pack. Un seul signe, donc, et il est honnête.
 */
function IconeObligation() {
  return (
    <svg viewBox="0 0 24 24" className="g">
      <path d="M4 20h16" />
      <path d="M7 16v-4M12 16V7M17 16v-6" />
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
