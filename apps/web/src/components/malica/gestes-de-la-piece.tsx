/**
 * LES GESTES D'UNE PIÈCE DANS LE CIRCUIT — un seul composant, pour la fiche d'une facture et pour
 * l'écran de chaque famille de document (audit du 9 décembre 2026 : l'écran par famille n'offrait
 * que ranger, transmettre, garder et supprimer ; le rappel, la demande de suppression, le renvoi et
 * la garde d'un retour du comptable, la mise au privé, le retour au siège et la carte d'après la
 * décision lui manquaient, parce que chaque écran avait réécrit son bloc).
 *
 * ================================================================== CE QU'IL TIENT
 *
 * `useGestesDeLaPiece` porte les mutations du circuit, par leurs seules portes
 * (`use-gestes-du-circuit.ts`, donc `gestesDuCircuit` du Socle), l'état des demandes, le retour du
 * comptable et la « vue » du propriétaire. Chaque bloc ci-dessous ne dessine que ce que le Socle
 * offre : un geste absent est un hook `null`, et aucun bouton n'existe sans lui.
 *
 *   - `decisionDuCircuit` + `CarteDeDecision` : la question du moment et ses gestes (envoyer au
 *     propriétaire, transmettre, garder, retourner au siège), le principal plein d'abord ;
 *   - `CarteDuCircuit` : la carte d'après la décision — « Transmise à {cabinet} » et son rappel,
 *     « Gardée… » et « La transmettre finalement », ou la décision encore à prendre ; le passage
 *     du siège ;
 *   - `SortiesDuCircuit` : la mettre au privé, demander la suppression, la supprimer (deux temps,
 *     rien ne s'annule), puis `SuiviDeLaSuppression` : où en est la demande ;
 *   - `DemandesDuCircuit`, `CarteDuRetourDuCircuit` : la demande d'un siège à trancher, la feuille
 *     « Retourner à {prénom} », la carte d'un retour du comptable (renvoyer, garder, supprimer).
 *
 * Le hook vit dans `hooks/use-gestes-de-la-piece.ts` et la logique sans dessin (décision, gestes
 * sobres, retour) dans `lib/gestes-de-la-piece.ts` : ce fichier n'exporte que des composants.
 *
 * Les textes sont ceux de la fiche d'une facture, l'écran de référence : aucun mot n'a changé.
 * La base refait chaque contrôle ; ceci décide de ce que l'écran MONTRE.
 */
import { useState, type ReactNode } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { DemandeDeSuppression } from "@/components/malica/DemandeDeSuppression";
import { DemandeDuSiege } from "@/components/malica/demande-du-siege";
import { ConfirmationSurPlace, PasEncoreParti } from "@/components/malica/envoye";
import { MalicaAvatar } from "@/components/malica/office-ui";
import { RefusSurPlace } from "@/components/malica/refus-sur-place";
import { CarteDuRetour } from "@/components/malica/retour-du-cabinet";
import { RetournerAuClient } from "@/components/malica/retourner-au-client";
import type { GestesDeLaPiece } from "@/hooks/use-gestes-de-la-piece";
import { useI18n } from "@/i18n";
import {
  decisionSelonLeJugement,
  type DecisionDeLaPiece,
  type GesteDeLaDecision,
  type GesteQuiFinit,
  type JugementDeLaLecture,
} from "@/lib/gestes-de-la-piece";
import { momentDeLEnvoi } from "@/lib/lisible";
import type { RetourDuCabinet } from "@malica/socle/ports/repositories";

/** Les gestes d'une décision, le principal plein d'abord : à gauche, à droite en arabe. */
function GestesDeLaDecision({ gestes }: { gestes: readonly GesteDeLaDecision[] }) {
  return (
    <div className={gestes.length > 1 ? "f-dec-gestes deux" : "f-dec-gestes"}>
      {[...gestes]
        .sort((a, b) => Number(Boolean(b.principal)) - Number(Boolean(a.principal)))
        .map((g) =>
          g.envoi ? (
            <BoutonDEnregistrement
              key={g.libelle}
              libelle={g.libelle}
              nomComplet={g.nomComplet}
              libelleEnCours={g.envoi.libelle}
              fait={g.libelle}
              enCours={g.envoi.enCours}
              faitLe={0}
              incomplet={g.eteint ?? false}
              classe={g.principal ? "pr" : ""}
              onClick={g.action}
            />
          ) : (
            <button
              key={g.libelle}
              type="button"
              className={g.principal ? "pr" : undefined}
              aria-label={g.nomComplet}
              disabled={g.eteint}
              onClick={g.action}
            >
              {g.libelle}
            </button>
          ),
        )}
    </div>
  );
}

/**
 * La carte de la décision : Malica, la question, ce que le moteur a établi, les gestes. `aide` :
 * l'aide de la fiche, accrochée au titre ; `sansSous` : un écran sobre ne dit pas le paragraphe.
 */
export function CarteDeDecision({
  decision,
  aide,
  sansSous = false,
}: {
  decision: DecisionDeLaPiece;
  aide?: ReactNode;
  sansSous?: boolean;
}) {
  return (
    <div className={`f-dec ${decision.ton}`} role={decision.alerte ? "alert" : undefined}>
      <div className="f-dec-tete">
        <MalicaAvatar size={44} alt="Malica" rond />
        <div>
          <p className="f-dec-titre">
            {decision.titre}
            {aide}
          </p>
          {decision.sous && decision.gestes.length === 0 && !sansSous ? (
            <p className="f-dec-sous">{decision.sous}</p>
          ) : null}
          {decision.constat ? (
            <p className="f-dec-constat" role="status">
              <span aria-hidden>✓ </span>
              {decision.constat}
            </p>
          ) : null}
        </div>
      </div>
      {decision.gestes.length > 0 ? <GestesDeLaDecision gestes={decision.gestes} /> : null}
    </div>
  );
}

/**
 * Les gestes d'un écran sobre (une famille sans lecture à relire : statuts, contrat, attestation,
 * reçu, pièce non reconnue), empilés dans l'ordre donné, sans paragraphe. Le geste fait garde sa
 * carte le temps de la coche ; ensuite, `apres` — la carte du résultat.
 */
export function GestesQuiFinissent({
  gestes,
  apres,
  sansComptable = false,
}: {
  gestes: readonly GesteQuiFinit[];
  apres: ReactNode;
  /** Aucun comptable lié à la société : l'écran le dit en une ligne (décision du 10 décembre 2026). */
  sansComptable?: boolean;
}) {
  const { t } = useI18n();
  const [instant, setInstant] = useState<{
    gestes: readonly GesteQuiFinit[];
    libelle: string;
    faitLe: number;
  } | null>(null);
  /** Le geste qui attend sa confirmation : il ne part qu'au « oui ». */
  const [aConfirmer, setAConfirmer] = useState<GesteQuiFinit | null>(null);
  const liste = instant?.gestes ?? gestes;
  const lancer = (x: GesteQuiFinit) => {
    setInstant({ gestes: liste, libelle: x.libelle, faitLe: 0 });
    x.faire({
      onSuccess: () => {
        setAConfirmer(null);
        setInstant((i) => (i ? { ...i, faitLe: Date.now() } : i));
      },
      onError: () => {
        setAConfirmer(null);
        setInstant(null);
      },
    });
  };
  const ligne = sansComptable ? (
    <p className="f-dec-sous" role="note" data-testid="aucun-comptable">
      {t("pme.famille.sansComptable")}
    </p>
  ) : null;
  if (liste.length === 0)
    return (
      <>
        {ligne}
        {apres}
      </>
    );
  if (aConfirmer?.confirmation)
    return (
      <ConfirmerLeGeste
        question={aConfirmer.confirmation.question}
        consequence={aConfirmer.confirmation.consequence}
        oui={aConfirmer.confirmation.oui}
        libelleEnCours={aConfirmer.libelleEnCours}
        fait={aConfirmer.libelle}
        enCours={instant?.libelle === aConfirmer.libelle && instant.faitLe === 0}
        onConfirmer={() => lancer(aConfirmer)}
        onAnnuler={() => setAConfirmer(null)}
        testId="confirmer-le-geste"
      />
    );
  return (
    <div className="f-dec f-dec-sobre">
      {ligne}
      <div className="f-dec-gestes pile">
        {liste.map((x) => {
          const lui = instant?.libelle === x.libelle;
          return (
            <BoutonDEnregistrement
              key={x.libelle}
              libelle={x.libelle}
              libelleEnCours={x.libelleEnCours}
              fait={x.libelle}
              enCours={lui && instant?.faitLe === 0}
              faitLe={lui ? (instant?.faitLe ?? 0) : 0}
              incomplet={instant !== null && !lui}
              classe={x.principal ? "pr" : ""}
              onClick={() => (x.confirmation ? setAConfirmer(x) : lancer(x))}
              auRepos={() => setInstant(null)}
            />
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================ LE SIÈGE, LE RETOUR */

/** La demande d'un siège à trancher, et la feuille « Retourner à {prénom} ». */
export function DemandesDuCircuit({ g }: { g: GestesDeLaPiece }) {
  return (
    <>
      {g.aTrancher ? (
        <DemandeDuSiege
          pieceId={g.pieceId}
          objet={g.aTrancher}
          auteur={g.auteurDuCircuit}
          chezLeComptable={g.faits?.vis === "partage"}
          onTranchee={g.apresLaDemandeTranchee}
        />
      ) : null}
      {g.retournerOuvert ? (
        <RetournerAuClient
          pieceId={g.pieceId}
          motifs={g.motifs}
          destinataire={g.leSiege}
          onFermer={() => g.setRetournerOuvert(false)}
          onRetournee={async () => {
            g.setRetournerOuvert(false);
            await g.invalider();
          }}
        />
      ) : null}
    </>
  );
}

/**
 * La carte d'un retour du comptable, et ses sorties : renvoyer, garder, supprimer. Avec un `jugement`,
 * « Renvoyer » attend le contrôle de la lecture, comme l'envoi (`decisionSelonLeJugement`).
 */
export function CarteDuRetourDuCircuit({
  g,
  retour,
  onGeste,
  onReprendreLaPhoto,
  onVoirLeFait,
  jugement,
}: {
  g: GestesDeLaPiece;
  retour: RetourDuCabinet;
  jugement?: JugementDeLaLecture;
  onGeste: (() => void) | null;
  onReprendreLaPhoto: () => void;
  onVoirLeFait: (() => void) | null;
}) {
  const { renvoyer, garderLeRetour, supprimer } = g;
  const nonControlee = jugement?.illisible ? decisionSelonLeJugement(null, jugement) : null;
  return (
    <>
      {renvoyer && nonControlee ? <CarteDeDecision decision={nonControlee} /> : null}
      <CarteDuRetour
        pieceId={g.pieceId}
        retour={retour}
        onGeste={onGeste}
        onReprendreLaPhoto={onReprendreLaPhoto}
        onVoirLeFait={onVoirLeFait}
        renvoyer={
          renvoyer
            ? {
                action: () => renvoyer.mutate(),
                enCours: renvoyer.isPending,
                eteint: Boolean(jugement?.illisible || jugement?.enCours),
              }
            : null
        }
        garder={
          garderLeRetour
            ? { action: () => garderLeRetour.mutate(), enCours: garderLeRetour.isPending }
            : null
        }
        supprimer={
          supprimer
            ? {
                action: () => supprimer.mutate(),
                enCours: supprimer.isPending,
                refus: g.refusDeSuppression,
                annuler: () => g.setConfirmerSuppression(false),
              }
            : null
        }
      />
    </>
  );
}

/* ========================================================= APRÈS LA DÉCISION */

/**
 * Le refus du rappel, dit UNE fois et visible quel que soit l'onglet ou l'état de la pièce.
 */
export function RefusDuRappel({ g }: { g: GestesDeLaPiece }) {
  const { t } = useI18n();
  return g.demandeDeRappel === "refusee" ? (
    <p className="f-note" role="status">
      {t("pme.transmettre.rappel.refuse", { note: g.dernierFaitDuRappel?.note ?? "" })}
    </p>
  ) : null;
}

/**
 * LA CARTE D'APRÈS LA DÉCISION. Le siège suit SON passage (chez le propriétaire, ou passée par
 * lui chez le comptable) et demande au propriétaire. Pour qui transmet : « Transmise à {cabinet} »
 * et le rappel (qui se demande, il ne se prend pas) ; gardée, la décision et son chemin de retour
 * (« La transmettre finalement », qui ne se ferme jamais tant que le circuit offre l'envoi) ; ou
 * la décision encore à prendre. `sobre` : un écran sans paragraphe d'explication. `dejaDemandee` :
 * la carte du haut pose déjà la question de l'envoi, elle ne se répète pas ici (26 décembre 2026).
 * Avec un `jugement`, l'envoi au comptable attend le contrôle de la lecture, comme la décision
 * (`decisionSelonLeJugement`) : la carte du haut dit la panne et la relance.
 */
export function CarteDuCircuit({
  g,
  sobre = false,
  dejaDemandee = false,
  jugement,
}: {
  g: GestesDeLaPiece;
  sobre?: boolean;
  dejaDemandee?: boolean;
  jugement?: JugementDeLaLecture;
}) {
  const { t, locale } = useI18n();
  const { faits, statut, cabinet, rappeler, demandeDeRappel, dernierFaitDuRappel, envoiVers } = g;
  if (!faits || !statut) return null;
  const priseEnCharge = statut.statut === "prise_en_charge";
  if (g.siege)
    return (
      <div className="f-carte f-cab">
        <p className="f-cab-etat">{g.motDuStatut(statut)}</p>
        {dernierFaitDuRappel?.transmise && dernierFaitDuRappel.fait === "demandee" ? (
          <ConfirmationSurPlace
            titre={t("circuit.demande.transmise", { cabinet: envoiVers.quiPour("cabinet") })}
            detail={t("envoi.demande.detail", {
              qui: envoiVers.quiPour("cabinet"),
              quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
            })}
          />
        ) : demandeDeRappel === "demandee" && dernierFaitDuRappel ? (
          <ConfirmationSurPlace
            titre={t("envoi.rappel.fait", { qui: envoiVers.quiPour("proprietaire") })}
            detail={t("envoi.demande.detail", {
              qui: envoiVers.quiPour("proprietaire"),
              quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
            })}
          />
        ) : demandeDeRappel === "refusee" ? null : rappeler?.a === "proprietaire" ? (
          rappeler.isError ? (
            <PasEncoreParti
              qui={envoiVers.quiPour("proprietaire")}
              reessayer={() => rappeler.mutate()}
              enCours={rappeler.isPending}
            />
          ) : (
            <button
              type="button"
              className="f-bouton"
              disabled={rappeler.isPending}
              onClick={() => rappeler.mutate()}
            >
              {rappeler.isPending ? t("common.loading") : t("envoi.rappel")}
            </button>
          )
        ) : null}
      </div>
    );
  const { versLeComptable, garderIci, resteIci } = g;
  const sansControle = Boolean(jugement?.illisible || jugement?.enCours);
  if (
    !cabinet ||
    !(faits.vis === "partage"
      ? !priseEnCharge || demandeDeRappel === "demandee" || demandeDeRappel === "refusee"
      : versLeComptable)
  )
    return null;
  if (dejaDemandee && faits.vis !== "partage" && resteIci === "cabinet") return null;
  return (
    <div className={sobre ? "f-carte f-cab f-cab-sobre" : "f-carte f-cab"}>
      {faits.vis === "partage" ? (
        <>
          <p className="f-cab-etat">{t("pme.transmettre.faite", { cabinet: cabinet.name })}</p>
          {demandeDeRappel === "demandee" && dernierFaitDuRappel ? (
            /* Un geste court : la confirmation remplace le bouton, et reste. */
            <ConfirmationSurPlace
              titre={t("envoi.rappel.fait", { qui: cabinet.name })}
              detail={t("envoi.demande.detail", {
                qui: cabinet.name,
                quand: momentDeLEnvoi(dernierFaitDuRappel.createdAt, locale).quand,
              })}
            />
          ) : demandeDeRappel === "refusee" ? null : rappeler?.a !==
            "cabinet" ? null : rappeler.isError ? (
            <PasEncoreParti
              qui={cabinet.name}
              reessayer={() => rappeler.mutate()}
              enCours={rappeler.isPending}
            />
          ) : (
            <button
              type="button"
              className="f-bouton"
              disabled={rappeler.isPending}
              onClick={() => rappeler.mutate()}
            >
              {rappeler.isPending
                ? t("common.loading")
                : t("pme.transmettre.rappeler", { cabinet: cabinet.name })}
            </button>
          )}
        </>
      ) : !versLeComptable ? null : resteIci !== "cabinet" ? (
        <>
          <p className="f-cab-etat">{t("pme.garder.faite")}</p>
          <BoutonDEnregistrement
            libelle={t("pme.garder.quandmeme", { cabinet: cabinet.name })}
            libelleEnCours={t("pme.envoi.enCours")}
            fait={t("pme.transmettre.action")}
            enCours={versLeComptable.isPending}
            faitLe={0}
            incomplet={sansControle}
            classe="f-bouton pr"
            onClick={() => versLeComptable.mutate()}
          />
        </>
      ) : (
        <>
          <p className="f-cab-etat">{t("pme.transmettre.question", { cabinet: cabinet.name })}</p>
          {sobre ? null : <p className="f-note">{t("pme.transmettre.chezvous")}</p>}
          {/* Le principal plein d'abord : à gauche, à droite en arabe. */}
          <div className={garderIci ? "f-dec-gestes deux" : "f-dec-gestes"}>
            <BoutonDEnregistrement
              libelle={t("pme.transmettre.action")}
              libelleEnCours={t("pme.envoi.enCours")}
              fait={t("pme.transmettre.action")}
              enCours={versLeComptable.isPending}
              faitLe={0}
              incomplet={sansControle || Boolean(garderIci?.isPending)}
              classe="pr"
              onClick={() => versLeComptable.mutate()}
            />
            {garderIci ? (
              <BoutonDEnregistrement
                libelle={t("pme.garder.action")}
                nomComplet={t("pme.famille.geste.classer")}
                libelleEnCours={t("pme.enregistrement.enCours")}
                fait={t("pme.garder.confirme")}
                enCours={garderIci.isPending}
                faitLe={0}
                incomplet={versLeComptable.isPending}
                classe=""
                onClick={() => garderIci.mutate()}
              />
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

/* ================================================================ LES SORTIES */

/**
 * Où en est ma demande de suppression : dite une fois, lue partout où la pièce l'offre.
 */
export function SuiviDeLaSuppression({ g }: { g: GestesDeLaPiece }) {
  const { t, locale } = useI18n();
  const { noteSuppression, dernierFaitDeSuppression, demanderSuppression, aQuiJeDemande } = g;
  return noteSuppression === "demandee" && dernierFaitDeSuppression ? (
    <ConfirmationSurPlace
      titre={
        dernierFaitDeSuppression.transmise
          ? t("circuit.demande.transmise", { cabinet: aQuiJeDemande })
          : t("envoi.suppression.fait", { qui: aQuiJeDemande })
      }
      detail={t("envoi.demande.detail", {
        qui: dernierFaitDeSuppression.transmise ? g.envoiVers.quiPour("cabinet") : aQuiJeDemande,
        quand: momentDeLEnvoi(dernierFaitDeSuppression.createdAt, locale).quand,
      })}
    />
  ) : demanderSuppression?.isError ? (
    <PasEncoreParti
      qui={aQuiJeDemande}
      reessayer={() => demanderSuppression.mutate(demanderSuppression.variables)}
      enCours={demanderSuppression.isPending}
    />
  ) : noteSuppression === "refusee" ? (
    <p className="f-note">{t("pme.piece.suppressionRefusee")}</p>
  ) : null;
}

/**
 * Revenir dessus : la remettre au privé, demander la suppression, la supprimer — chacun seulement
 * s'il est offert (`gestesDuCircuit`). `children` : les lignes propres à l'écran (imprimer,
 * reprendre la photo, changer le type), en tête de carte. La confirmation de la suppression
 * remplace la carte : deux temps, jamais un seul.
 */
export function SortiesDuCircuit({ g, children }: { g: GestesDeLaPiece; children?: ReactNode }) {
  const { t } = useI18n();
  const { supprimer, remettreAuPrive, demanderLaSuppression } = g;
  return (
    <>
      {g.confirmerSuppression && supprimer ? (
        <ConfirmerLaSuppression
          enCours={supprimer.isPending}
          refus={g.refusDeSuppression}
          onConfirmer={() => supprimer.mutate()}
          onAnnuler={() => g.setConfirmerSuppression(false)}
        />
      ) : !children && !remettreAuPrive && !demanderLaSuppression && !supprimer ? null : (
        <div className="f-carte">
          {children}
          {/* La remettre au privé n'a de sens que si elle n'y est pas. */}
          {remettreAuPrive ? (
            <button
              type="button"
              className="f-ligne"
              disabled={remettreAuPrive.isPending}
              onClick={() => remettreAuPrive.mutate()}
            >
              <span className="bd">
                <span className="lb-a">
                  {remettreAuPrive.isPending ? t("common.loading") : t("pme.piece.mettreAuPrive")}
                </span>
              </span>
            </button>
          ) : null}
          {demanderLaSuppression ? (
            <DemandeDeSuppression
              variante="dossier"
              qui={g.aQuiJeDemande}
              enCours={demanderLaSuppression.isPending}
              onConfirmer={(motif) => demanderLaSuppression.mutate(motif)}
            />
          ) : null}
          {/*
           * Effacer : tant que la pièce n'est pas partie au cabinet ni comptée, ou rendue par le
           * comptable — le Socle le dit (`gestesDuCircuit`), pas cet écran.
           */}
          {supprimer ? (
            <button
              type="button"
              className="f-ligne sup"
              onClick={() => g.setConfirmerSuppression(true)}
            >
              <span className="bd">
                <span className="lb-a">{t("pme.supprimer.action")}</span>
              </span>
            </button>
          ) : null}
        </div>
      )}
      {/* Hors partage, une vieille demande ne parle plus : le « Supprimer » ordinaire suffit. */}
      <SuiviDeLaSuppression g={g} />
    </>
  );
}

/**
 * La confirmation d'un geste qui engage : elle dit la question et sa conséquence, puis les gestes
 * empilés — le bouton qui confirme passe en Azure pendant l'écriture. `stop` : le geste efface.
 */
function ConfirmerLeGeste({
  question,
  consequence,
  oui,
  libelleEnCours,
  fait,
  enCours,
  stop = false,
  refus = null,
  onConfirmer,
  onAnnuler,
  testId,
}: {
  question: string;
  consequence: string;
  oui: string;
  libelleEnCours: string;
  fait: string;
  enCours: boolean;
  stop?: boolean;
  /** Ce que la base a répondu, dit sous la question. */
  refus?: string | null;
  onConfirmer: () => void;
  onAnnuler: () => void;
  testId: string;
}) {
  const { t } = useI18n();
  return (
    <div
      className="flex flex-col gap-2 rounded-[18px] border border-border bg-card p-4"
      role="group"
      aria-labelledby={testId}
      data-testid={testId}
    >
      <p id={testId} className="text-[15px] font-semibold leading-[1.35]">
        {question}
      </p>
      <p className="text-[13px] leading-[1.45] text-text-2">{consequence}</p>
      <RefusSurPlace refus={refus} />
      <BoutonDEnregistrement
        libelle={oui}
        libelleEnCours={libelleEnCours}
        fait={fait}
        enCours={enCours}
        faitLe={0}
        classe={
          stop
            ? "mt-1 min-h-[48px] w-full rounded-full border border-signal-stop px-4 text-[14.5px] font-semibold text-signal-stop"
            : "f-bouton pr mt-1 min-h-[48px] w-full rounded-full px-4 text-[14.5px]"
        }
        onClick={onConfirmer}
      />
      <button
        type="button"
        onClick={onAnnuler}
        disabled={enCours}
        className="min-h-[44px] text-[13.5px] font-semibold disabled:opacity-40"
      >
        {t("common.cancel")}
      </button>
    </div>
  );
}

/**
 * « Supprimer cette pièce ? » — la même confirmation partout où une pièce l'offre. Elle dit la
 * conséquence (la photo part, rien ne s'annule) ; le bouton qui supprime passe en Azure pendant
 * l'effacement (8 décembre 2026).
 */
export function ConfirmerLaSuppression({
  enCours,
  refus,
  onConfirmer,
  onAnnuler,
}: {
  enCours: boolean;
  refus: string | null;
  onConfirmer: () => void;
  onAnnuler: () => void;
}) {
  const { t } = useI18n();
  return (
    <ConfirmerLeGeste
      question={t("pme.supprimer.sur")}
      consequence={t("pme.supprimer.consequence")}
      oui={t("pme.supprimer.oui")}
      libelleEnCours={t("pme.suppression.enCours")}
      fait={t("pme.supprimee.titre")}
      enCours={enCours}
      stop
      refus={refus}
      onConfirmer={onConfirmer}
      onAnnuler={onAnnuler}
      testId="confirmer-la-suppression"
    />
  );
}
