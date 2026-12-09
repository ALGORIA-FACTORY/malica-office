/**
 * L'écran d'une pièce par famille de document : carte fiscale, déclaration CNSS, PV d'AGO, relevé
 * bancaire (maquettes validées par le dirigeant le 8 décembre 2026, planche A) ; statuts, extrait
 * RNE, attestation CNSS, contrat, bail, reçu, et la pièce lue sans grille (audit du 9 décembre 2026).
 *
 * ================================================================= CE QU'IL EST
 *
 * Pas de TTC, pas d'onglet Règlement, pas de carte « charges et TVA » : ces pièces n'en ont pas.
 * L'information clé passe en tête (le matricule comparé à la fiche, la masse salariale, l'affectation
 * du résultat, les soldes), avec le contrôle que le MOTEUR a établi — jamais l'IA, et jamais un
 * verdict juridique (« Malica ne dit pas si une décision est valable »). Chaque valeur garde sa
 * citation : la toucher ouvre la pièce sur sa zone.
 *
 * ============================================================ PILOTÉ PAR LA BASE
 *
 * Aucune famille n'est écrite ici. La vue (`capture.vueDeLaLecture`) porte `ref.grille_vue` (les
 * rôles, les groupes, ce qui se masque — masqué AVANT de quitter le serveur) et `ref.grille_ecran`
 * (la pastille, le groupe clé, le contrôle, les onglets, l'échéance posée par le comptable). Ce qui
 * s'en dérive vit dans `lib/ecran-de-la-famille.ts`.
 *
 * =========================================================== CE QUI N'EST PAS ICI
 *
 * Lecture seule : rien ne se corrige au crayon sur ces familles. Le seul geste qui écrit une donnée
 * est la correction du matricule de la société d'après la carte, par sa porte auditée
 * (`organisation_corriger_matricule`). Aucune échéance n'est calculée : elle est posée par le
 * comptable ou la Tour. Les gestes du circuit (ranger, transmettre, garder, supprimer) sont ceux de
 * `use-gestes-du-circuit.ts`, par leurs seules portes.
 *
 * Le vocabulaire des états et des gestes est celui de l'écran commun : `MotDuChamp` (lu, prouvé,
 * à vérifier), `BoutonDEnregistrement` (la roue, puis la coche, jamais « Enregistré. »),
 * `useRetourDuGeste` (la ligne touchée revient sous les yeux, avec son halo).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { DocumentView } from "@/components/malica/document-view";
import { MotDuChamp } from "@/components/malica/mot-du-champ";
import { MalicaAvatar } from "@/components/malica/office-ui";
import { QuestionDuType } from "@/components/malica/question-du-type";
import { usePme } from "@/components/malica/pme-context";
import { useDossiers } from "@/hooks/use-dossiers";
import {
  useEnvoyer,
  useGarder,
  useResteAEnvoyer,
  useSupprimer,
} from "@/hooks/use-gestes-du-circuit";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useRetourDuGeste } from "@/hooks/use-retour-du-geste";
import { useRevenir } from "@/hooks/use-revenir";
import { useI18n, type MessageKey } from "@/i18n";
import { dossierDeLaPiece } from "@/lib/dossiers";
import {
  aRapprocher,
  controleDeLaFamille,
  etatDeLaTete,
  etatDeLaValeur,
  montantAVerifier,
  groupesDeLaLecture,
  ligneDeRangee,
  ongletsDeLaFamille,
  rendreLaValeur,
  teteDeLaFamille,
  valeursDuGroupe,
  type MiseEnForme,
} from "@/lib/ecran-de-la-famille";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { etatDuMatricule } from "@/lib/etat-du-matricule";
import { ouEnEstLaPiece } from "@/lib/fiche-de-la-piece";
import { isoleEnLtr, jourOuInstant, momentDeLEnvoi } from "@/lib/lisible";
import { motDuStatut } from "@/lib/statut";
import { office } from "@/verticals/malica-office/composition";
import type { Citation } from "@malica/socle/ports/repositories";
import type { ValeurDeLaVue, VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";

import "@/styles-pme-famille.css";

const cle = (c: string) => c as MessageKey;
const OU = "components/malica/piece-par-famille";

/**
 * L'aiguillage de l'écran d'une pièce : une pièce lue sous une grille qui a son écran de famille
 * (`vue.ecran`) prend cet écran ; toute autre — une facture, une pièce non lue, une vue qui ne
 * répond pas — garde l'écran commun, inchangé.
 */
export function EcranSelonLaFamille({ pieceId, commun }: { pieceId: string; commun: ReactNode }) {
  const vue = useQuery({
    queryKey: ["vue-de-la-lecture", pieceId],
    queryFn: () => office().capture.vueDeLaLecture(pieceId),
  });
  if (vue.isPending) return null;
  // Une relecture peut changer la grille (le type choisi) : l'écran repart de zéro.
  return vue.data?.ecran ? (
    <PieceParFamille key={vue.data.grille} pieceId={pieceId} vue={vue.data} />
  ) : (
    <>{commun}</>
  );
}

function PieceParFamille({ pieceId, vue }: { pieceId: string; vue: VueDeLaLecture }) {
  const { t, locale } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const revenir = useRevenir();
  const sept = useDossiers();
  const cabinet = useMonCabinet(pme.tenantId);
  const { signaler, region } = useRetourDuGeste();
  const ecran = vue.ecran!;
  const onglets = ongletsDeLaFamille(vue);
  const [onglet, setOnglet] = useState(onglets[0]?.code ?? "piece");
  const [zone, setZone] = useState<Citation | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [matriculeGarde, setMatriculeGarde] = useState(false);
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const [supprimerOuvert, setSupprimerOuvert] = useState(false);
  const [choisirLeType, setChoisirLeType] = useState(false);

  const dossier = useQuery({
    queryKey: ["piece", pieceId],
    queryFn: () => office().capture.dossier(pieceId),
  });
  const piece = dossier.data?.piece ?? null;

  const jour = useCallback(
    (iso: string | null) =>
      iso
        ? jourOuInstant(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric" })
        : null,
    [locale],
  );
  const mise: MiseEnForme = { t, locale, devise: pme.currency, jour };
  const tete = teteDeLaFamille(vue, mise);
  const etat = etatDeLaTete(vue);

  /* ---------------------------------------------------- le matricule, comparé à la fiche */
  const cles = ecran.groupeCle ? valeursDuGroupe(vue, ecran.groupeCle) : [];
  const lu = cles[0];
  const formatDuMatricule = useQuery({
    queryKey: ["format-du-matricule", pme.jurisdiction],
    queryFn: () => office().identity.formatDuMatricule(pme.jurisdiction),
    enabled: ecran.controle === "matricule",
    staleTime: Infinity,
  });
  const etatMatricule =
    ecran.controle === "matricule"
      ? etatDuMatricule(pme.matricule, lu?.valeur ?? null, formatDuMatricule.data)
      : null;
  const controle = controleDeLaFamille(vue, mise, {
    etat: etatMatricule,
    inscrit: pme.matricule,
  });
  const correction = useMutation({
    mutationFn: (matricule: string) =>
      office().identity.corrigerMatricule({ tenantId: pme.tenantId, matricule, pieceId }),
    onSuccess: async (r) => {
      setErreur(null);
      setAConfirmer(null);
      await qc.invalidateQueries({ queryKey: ["my-organizations"] });
      signaler(
        "cle",
        [t("fiche.mf.corrige"), r.avertissement === "lettre" ? t("fiche.mf.lettre") : ""]
          .filter(Boolean)
          .join(" "),
        r.avertissement === "lettre" ? "attente" : "ok",
      );
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  /* ------------------------------------------------------------- les gestes du circuit */
  const faits = piece
    ? {
        id: pieceId,
        vis: piece.vis,
        status: piece.status,
        gardeeLe: piece.gardeeLe ?? null,
        suivi: dossier.data!.suivi,
        circuit: dossier.data!.circuit,
        // Une pièce typée lue n'est ni un reçu qui accompagne, ni refusée à la lecture.
        accompagne: false,
        lectureRefusee: dossier.data!.lectureRefusee ?? null,
      }
    : null;
  const invalider = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["piece", pieceId] }),
      qc.invalidateQueries({ queryKey: ["pieces", pme.tenantId] }),
      qc.invalidateQueries({ queryKey: clePiecesLues(pme.tenantId) }),
    ]);
  };
  const resteAEnvoyerDe = useResteAEnvoyer(pme.tenantId);
  const envoyer = useEnvoyer(pme.tenantId, faits, {
    onSuccess: async () => {
      await invalider();
      signaler("statut", t("pme.transmettre.faite", { cabinet: cabinet.data?.name ?? "" }), "ok");
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const garder = useGarder(pme.tenantId, faits, {
    onSuccess: async () => {
      await invalider();
      signaler("statut", t("pme.garder.confirme"), "ok");
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const supprimer = useSupprimer(pme.tenantId, faits, {
    onSuccess: async () => {
      await invalider();
      revenir("/pme/list");
    },
    onError: (e: unknown) => {
      setSupprimerOuvert(false);
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });
  /**
   * Ranger : la sortie de l'espace privé vers la bibliothèque de la société (`entite`). Ce n'est
   * pas une transmission — seul `partage` prévient le cabinet ; la porte est celle de l'écran commun.
   */
  const ranger = useMutation({
    mutationFn: () => office().collab.setPieceVis(pieceId, "entite"),
    onSuccess: async () => {
      setErreur(null);
      await invalider();
      signaler("statut", t("pme.famille.suivi.bibliotheque"), "ok");
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  /**
   * LE TYPE NON RECONNU (contrôle `type`) : la personne choisit le type, par la feuille et la porte
   * de l'écran commun (`QuestionDuType`, `capture.preciser`), et le jugement suit (`analyser`). La
   * pièce se range au dossier choisi. Elle n'est PAS relue : une pièce ne se lit qu'une fois
   * (`lecture_autorisee` refuse `piece_deja_lue`). Rien n'est affirmé sur son contenu.
   */
  const retyper = useMutation({
    mutationFn: async (code: string) => {
      if (code !== piece?.documentKind)
        await office().capture.preciser(pieceId, "document_kind", code);
      await office().capture.analyser(pieceId);
    },
    onSuccess: async () => {
      setErreur(null);
      await invalider();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const typeChoisi = Boolean(dossier.data?.precisions?.["document_kind"]);
  const libelleDuDossier = piece
    ? (sept.parCode(
        dossierDeLaPiece({ typeDeDocument: piece.documentKind, kind: null }, sept.types),
      )?.libelle ?? null)
    : null;

  /* ------------------------------------------------------------- une valeur et sa zone */
  const voir = (x: ValeurDeLaVue) =>
    x.citation && onglets.some((o) => o.code === "piece")
      ? () => {
          setZone({ field: x.role, page: x.citation!.page, bbox: x.citation!.bbox, zone: null });
          setOnglet("piece");
        }
      : undefined;

  const ligne = (x: ValeurDeLaVue) => {
    const cache = montantAVerifier(x);
    const rendu = cache ? null : rendreLaValeur(x, mise);
    const libelle = t(cle(`pme.vue.role.${x.role}`));
    const action = voir(x);
    const contenu = (
      <>
        <span className="bd">
          <span className="lb">{libelle}</span>
          {cache ? (
            <MotDuChamp etat={etatDeLaValeur("signale")} />
          ) : rendu === null ? null : (
            <MotDuChamp etat={etatDeLaValeur(x.statut)} />
          )}
          {x.masquee ? <span className="rs">{t("pme.famille.masquee")}</span> : null}
        </span>
        <span
          className={rendu === null ? "vl am" : x.type === "montant" ? "vl" : "vl fam-texte"}
          data-type={x.type}
        >
          {cache ? (
            t("pme.famille.montantSurLaPiece")
          ) : rendu === null ? (
            t("pme.capture.lu.nonLu")
          ) : (
            <bdi>{rendu}</bdi>
          )}
        </span>
      </>
    );
    return action ? (
      <button
        key={x.role}
        type="button"
        className="f-ligne"
        onClick={action}
        aria-label={t("pme.famille.voir", { champ: libelle })}
      >
        {contenu}
      </button>
    ) : (
      <div key={x.role} className="f-ligne">
        {contenu}
      </div>
    );
  };

  /* ------------------------------------------------------------------ la décision */
  const proposition = etatMatricule?.proposition ?? null;
  const decision: ReactNode = (() => {
    if (ecran.controle === "type")
      return (
        <div className="f-dec am" data-retour-cle="type">
          <div className="f-dec-tete">
            <MalicaAvatar size={44} alt="Malica" rond />
            <div>
              <p className="f-dec-titre">{t("pme.famille.nonReconnu.question")}</p>
              <p className="f-dec-sous">
                {typeChoisi && libelleDuDossier
                  ? t("pme.famille.nonReconnu.choisi", { dossier: libelleDuDossier })
                  : t("pme.famille.nonReconnu.aide")}
              </p>
            </div>
          </div>
          <div className="f-dec-gestes">
            <BoutonDEnregistrement
              libelle={t(
                typeChoisi ? "pme.famille.nonReconnu.changer" : "pme.famille.nonReconnu.choisir",
              )}
              libelleEnCours={t("pme.enregistrement.enCours")}
              fait={t("pme.retour.type")}
              enCours={retyper.isPending}
              faitLe={0}
              classe="pr"
              onClick={() => setChoisirLeType(true)}
            />
          </div>
        </div>
      );
    if (proposition && !matriculeGarde)
      return (
        <div className="f-dec am">
          <div className="f-dec-tete">
            <MalicaAvatar size={44} alt="Malica" rond />
            <div>
              <p className="f-dec-titre">{t("pme.famille.matricule.question")}</p>
              {aConfirmer ? (
                <p className="f-dec-sous" role="status">
                  {pme.matricule
                    ? t("fiche.mf.confirmer", {
                        avant: isoleEnLtr(pme.matricule),
                        apres: isoleEnLtr(aConfirmer),
                      })
                    : t("fiche.mf.confirmerInscrire", { apres: isoleEnLtr(aConfirmer) })}
                </p>
              ) : null}
            </div>
          </div>
          <div className="f-dec-gestes deux">
            {aConfirmer ? (
              <>
                <BoutonDEnregistrement
                  libelle={t("fiche.mf.oui")}
                  libelleEnCours={t("pme.enregistrement.enCours")}
                  fait={t("fiche.mf.corrige")}
                  enCours={correction.isPending}
                  faitLe={0}
                  classe="pr"
                  onClick={() => correction.mutate(aConfirmer)}
                />
                <button type="button" onClick={() => setAConfirmer(null)}>
                  {t("fiche.mf.non")}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="pr" onClick={() => setAConfirmer(proposition)}>
                  {t("pme.famille.matricule.corriger")}
                </button>
                <button type="button" onClick={() => setMatriculeGarde(true)}>
                  {t("pme.famille.matricule.garder")}
                </button>
              </>
            )}
          </div>
        </div>
      );
    if (!piece) return null;
    const gestes = (question: string, principal: ReactNode, second: ReactNode) => (
      <div className="f-dec">
        <div className="f-dec-tete">
          <MalicaAvatar size={44} alt="Malica" rond />
          <p className="f-dec-titre">{question}</p>
        </div>
        <div className={second ? "f-dec-gestes deux" : "f-dec-gestes"}>
          {principal}
          {second}
        </div>
      </div>
    );
    const garderChezMoi = garder ? (
      <BoutonDEnregistrement
        libelle={t("pme.garder.action")}
        libelleEnCours={t("pme.enregistrement.enCours")}
        fait={t("pme.garder.confirme")}
        enCours={garder.isPending}
        faitLe={0}
        classe=""
        onClick={() => garder.mutate()}
      />
    ) : null;
    if (piece.vis === "personnel")
      return gestes(
        libelleDuDossier
          ? t("pme.famille.ranger.question", { dossier: libelleDuDossier })
          : t("pme.famille.ranger.bibliotheque"),
        <BoutonDEnregistrement
          libelle={t("pme.prive.ranger")}
          libelleEnCours={t("pme.enregistrement.enCours")}
          fait={t("pme.famille.suivi.bibliotheque")}
          enCours={ranger.isPending}
          faitLe={0}
          classe="pr"
          onClick={() => ranger.mutate()}
        />,
        null,
      );
    if (envoyer && faits && resteAEnvoyerDe(faits) === "cabinet" && cabinet.data)
      return gestes(
        t("pme.transmettre.question", { cabinet: cabinet.data.name }),
        <BoutonDEnregistrement
          libelle={t("pme.transmettre.action")}
          libelleEnCours={t("pme.envoi.enCours")}
          fait={t("pme.transmettre.action")}
          enCours={envoyer.isPending}
          faitLe={0}
          incomplet={Boolean(garder?.isPending)}
          classe="pr"
          onClick={() => envoyer.mutate()}
        />,
        garderChezMoi,
      );
    return null;
  })();

  /* ------------------------------------------------------------------ les panneaux */
  const [principale, ...autres] = cles;
  const principalCache = principale ? montantAVerifier(principale) : false;
  const renduPrincipal = principale && !principalCache ? rendreLaValeur(principale, mise) : null;

  const panneauDesGroupes = (groupes: VueDeLaLecture["groupes"], avecEcheance: boolean) => (
    <>
      {groupes.map((g) => (
        <section
          key={g.code}
          className="fam-groupe"
          aria-label={t(cle(`pme.vue.groupe.${g.code}`))}
        >
          {groupes.length > 1 ? <h2>{t(cle(`pme.vue.groupe.${g.code}`))}</h2> : null}
          <div className="f-carte">
            {avecEcheance && g === groupes[0] ? <LigneDEcheance /> : null}
            {g.valeurs.map(ligne)}
          </div>
        </section>
      ))}
      {avecEcheance && groupes.length === 0 ? (
        <div className="f-carte">
          <LigneDEcheance />
        </div>
      ) : null}
    </>
  );

  const panneau = (() => {
    const o = onglets.find((x) => x.code === onglet);
    if (!o) return null;
    if (o.groupe)
      return panneauDesGroupes(
        vue.groupes.filter((g) => g.code === o.groupe),
        false,
      );
    if (o.code === "lecture")
      return panneauDesGroupes(groupesDeLaLecture(vue), ecran.echeancePosee);
    if (o.code === "rangees")
      return (
        <>
          {vue.rangees.length === 0 ? (
            <p className="fam-note">{t("pme.capture.lu.nonLu")}</p>
          ) : (
            <div className="f-carte">
              {vue.rangees.map((r) => {
                const l = ligneDeRangee(vue, r, mise);
                return (
                  <div key={r.rang} className="f-ligne fam-rangee" data-statut={r.statut}>
                    <span className="bd">
                      <span className="lb-a">
                        {l.titre ?? t(cle(`pme.vue.rangee.${vue.grille}`), { n: r.rang })}
                      </span>
                      {l.details.length > 0 ? (
                        <span className="rs">{l.details.join(" · ")}</span>
                      ) : null}
                      {aRapprocher(vue) ? (
                        <span className="fam-az">
                          {l.facture
                            ? `${t("pme.famille.aRapprocher")} · ${t("pme.famille.factureCitee", { ref: l.facture })}`
                            : t("pme.famille.aRapprocher")}
                        </span>
                      ) : r.statut === "signale" ? (
                        <MotDuChamp etat={etatDeLaValeur("signale")} />
                      ) : r.statut === "prouve" ? (
                        <MotDuChamp etat={etatDeLaValeur("prouve")} />
                      ) : null}
                    </span>
                    {l.montant ? (
                      <span className="vl">
                        <bdi>{l.montant}</bdi>
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
          <p className="fam-note">{t(cle(`pme.vue.note.${vue.grille}`))}</p>
        </>
      );
    if (o.code === "piece")
      return dossier.data?.contenu ? (
        <DocumentView
          contenu={dossier.data.contenu}
          highlight={zone}
          label={t(cle(`pme.famille.titre.${vue.grille}`))}
        />
      ) : (
        <p className="fam-note">{t("pme.doc.error")}</p>
      );
    return piece ? (
      <Suivi
        piece={piece}
        suivi={dossier.data!.suivi}
        nomDuCabinet={dossier.data!.suivi?.vuePar ?? cabinet.data?.name ?? null}
        supprimer={
          supprimer
            ? {
                ouvert: supprimerOuvert,
                ouvrir: () => setSupprimerOuvert(true),
                fermer: () => setSupprimerOuvert(false),
                confirmer: () => supprimer.mutate(),
                enCours: supprimer.isPending,
              }
            : null
        }
      />
    ) : null;
  })();

  return (
    <div data-ecran="dossier" className="fam">
      <div className="top">
        <button
          type="button"
          className="bk"
          aria-label={t("pme.regler.retour")}
          onClick={() => revenir("/pme/list")}
        >
          <svg viewBox="0 0 24 24" className="g" aria-hidden>
            <path d="M14.5 5.5L8 12l6.5 6.5" />
          </svg>
        </button>
        <span className="ttl">{t(cle(`pme.famille.titre.${vue.grille}`))}</span>
        <span className="fam-pastille">{t(cle(`pme.famille.${ecran.famille}`))}</span>
      </div>

      <div className="fam-tete">
        <span className={`f-etat ${etat.ton}`} data-retour-cle="statut">
          <i />
          {etat.count === undefined ? t(etat.cle) : t(etat.cle, { count: etat.count })}
        </span>
        <h1>
          {ecran.controle === "type"
            ? t("pme.famille.nonReconnu.titre")
            : (tete.titre ?? t(cle(`pme.famille.titre.${vue.grille}`)))}
        </h1>
        {tete.sous ? <p className="fam-sous">{tete.sous}</p> : null}
      </div>

      {principale ? (
        <div className="fam-cle" data-retour-cle="cle">
          <span className="fam-cle-lb">{t(cle(`pme.vue.role.${principale.role}`))}</span>
          <button
            type="button"
            className={renduPrincipal === null ? "fam-cle-v am" : "fam-cle-v"}
            onClick={voir(principale)}
            disabled={!voir(principale)}
            aria-label={t("pme.famille.voir", { champ: t(cle(`pme.vue.role.${principale.role}`)) })}
          >
            <bdi>
              {principalCache
                ? t("pme.famille.montantSurLaPiece")
                : (renduPrincipal ?? t("pme.capture.lu.nonLu"))}
            </bdi>
          </button>
          {autres.length > 0 ? <div className="fam-cle-autres">{autres.map(ligne)}</div> : null}
          {controle ? (
            <p className="fam-controle" data-ton={controle.ton}>
              <span aria-hidden className="ic">
                {controle.ton === "ok" ? "✓" : controle.ton === "am" ? "!" : "·"}
              </span>
              <span>{controle.texte}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {decision}
      {choisirLeType && piece ? (
        <QuestionDuType
          documents={[t(cle(`pme.famille.titre.${vue.grille}`))]}
          actuel={{ typeDeDocument: piece.documentKind, kind: null }}
          sensAuCabinet={cabinet.data?.tientLesLivres ?? false}
          mode="correction"
          onRepondre={(code) => {
            setChoisirLeType(false);
            retyper.mutate(code);
          }}
          onAnnuler={() => setChoisirLeType(false)}
        />
      ) : null}

      {erreur ? (
        <div className="rev">
          <span className="q lock">
            <i />
            {t("common.error")}
          </span>
          <p>{erreur}</p>
        </div>
      ) : null}

      <div
        className={onglets.length > 3 ? "f-ong fam-ong serre" : "f-ong fam-ong"}
        role="tablist"
        aria-label={t("pme.piece.onglets")}
        style={{ "--n": onglets.length } as CSSProperties}
      >
        {onglets.map((o) => (
          <button
            key={o.code}
            type="button"
            role="tab"
            id={`onglet-${o.code}`}
            aria-controls={`panneau-${o.code}`}
            aria-selected={onglet === o.code}
            onClick={() => setOnglet(o.code)}
          >
            {t(o.libelle)}
          </button>
        ))}
      </div>
      <div
        className="f-pan"
        role="tabpanel"
        id={`panneau-${onglet}`}
        aria-labelledby={`onglet-${onglet}`}
      >
        {panneau}
      </div>
      {region}
    </div>
  );
}

/** L'échéance d'une famille qui en porte une : posée par le comptable, jamais calculée par Malica. */
function LigneDEcheance() {
  const { t } = useI18n();
  return (
    <div className="f-ligne">
      <span className="bd">
        <span className="lb">{t("pme.famille.echeance")}</span>
        <span className="fam-az">{t("pme.famille.echeance.posee")}</span>
      </span>
      <span className="vl" aria-label={t("pme.famille.echeance.posee")}>
        —
      </span>
    </div>
  );
}

/** Où en est la pièce : où elle est rangée, son passage chez le cabinet, et sa suppression. */
function Suivi({
  piece,
  suivi,
  nomDuCabinet,
  supprimer,
}: {
  piece: { vis: string; createdAt: string };
  suivi: Parameters<typeof ouEnEstLaPiece>[0];
  nomDuCabinet: string | null;
  supprimer: {
    ouvert: boolean;
    ouvrir: () => void;
    fermer: () => void;
    confirmer: () => void;
    enCours: boolean;
  } | null;
}) {
  const { t, locale } = useI18n();
  const etapes = ouEnEstLaPiece(suivi);
  return (
    <>
      <div className="f-carte f-cab">
        <p className="f-cab-etat">
          {piece.vis === "personnel"
            ? t("pme.famille.suivi.privee")
            : piece.vis === "partage"
              ? t("pme.piece.ou")
              : t("pme.famille.suivi.bibliotheque")}
        </p>
        <p className="fam-note">
          {t("pme.famille.suivi.deposee", { date: momentDeLEnvoi(piece.createdAt, locale).quand })}
        </p>
      </div>
      {piece.vis === "partage" ? (
        <div className="f-carte f-jr">
          {etapes.map((e) => (
            <div key={e.cle} className={e.le !== null ? "faite" : "attente"}>
              <i />
              <span>
                {motDuStatut({ statut: e.cle, chez: "cabinet", qui: null }, nomDuCabinet, t)}
              </span>
              <u>{e.le ? momentDeLEnvoi(e.le, locale).quand : t("pme.piece.ou.avenir")}</u>
            </div>
          ))}
        </div>
      ) : null}
      {supprimer ? (
        supprimer.ouvert ? (
          <div className="f-dec ve" role="alertdialog" aria-label={t("pme.supprimer.action")}>
            <p className="f-dec-titre">{t("pme.supprimer.sur")}</p>
            <div className="f-dec-gestes deux">
              <BoutonDEnregistrement
                libelle={t("pme.supprimer.oui")}
                libelleEnCours={t("pme.suppression.enCours")}
                fait={t("pme.supprimer.oui")}
                enCours={supprimer.enCours}
                faitLe={0}
                classe="sup"
                onClick={supprimer.confirmer}
              />
              <button type="button" onClick={supprimer.fermer}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        ) : (
          <div className="f-carte">
            <button type="button" className="f-ligne sup" onClick={supprimer.ouvrir}>
              <span className="bd">
                <span className="lb-a">{t("pme.supprimer.action")}</span>
              </span>
            </button>
          </div>
        )
      ) : null}
    </>
  );
}
