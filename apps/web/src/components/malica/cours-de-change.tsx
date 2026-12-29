/**
 * Le cours de change d'une pièce en devise, côté cabinet (31 octobre 2026).
 *
 * Une facture en euros d'un dossier tenu en dinars ne se proposait plus,
 * faute de cours. Le cours est une donnée : importé par l'exploitation, ou
 * saisi ici par le cabinet qui supervise le dossier, en un geste depuis la
 * pièce. Le Socle rejuge aussitôt et propose l'écriture convertie.
 *
 * Deux états, un seul formulaire :
 *   — le cours manque : « Taux EUR/TND du 10/09/2026 à saisir » et le geste ;
 *   — le cours s'applique : ce qu'il vaut, sa source, sa date, et « Corriger
 *     le taux » (une correction s'ajoute, rien n'est effacé — R7).
 * Les explications sont dans le i, jamais dans la carte.
 *
 * Revue de #148 : le cours officiel importé passe devant un cours saisi. Pour
 * passer devant lui, ou pour corriger un cours, le cabinet DÉROGE : un motif,
 * et pour qui — ce dossier ou tout le cabinet. Corriger exige le motif.
 */
import type {
  CoursASaisir,
  DerogationDeCours,
  PropositionDePiece,
  PropositionDeReglement,
  ReevaluationDeCloture,
} from "@malica/socle/ports/repositories";
import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { lireUnRefus } from "@malica/socle/refus-a-dire";
import { useEffect, useState, type ReactNode } from "react";

import { Aide } from "@/components/malica/aide";
import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { useI18n } from "@/i18n";
import { coursSaisi } from "@/lib/cours-saisi";
import { direLeJugement } from "@/lib/dire-le-jugement";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/cours-de-change";

/** Un cours saisi, et la dérogation qu'il porte, s'il en porte une. */
export interface CoursAEnregistrer {
  taux: string;
  unite: number;
  derogation: DerogationDeCours | null;
  /** Le taux retapé, quand la base l'a demandé. */
  tauxConfirme?: string;
}

/** Les refus qui se lèvent en retapant le taux ; un écart demande aussi un motif. */
const ECART = "refus.cours.ecart_a_confirmer";
const A_RETAPER = ["refus.cours.a_retaper", "refus.cours.confirmation_differente", ECART];

/**
 * Le formulaire d'un cours : le taux, pour une unité de la devise, et le
 * motif d'une dérogation. Un geste. `portees` : pour qui une dérogation peut
 * valoir ici (ce dossier n'existe que depuis une pièce) ; `motifExige` : une
 * correction dit toujours pourquoi. `faitLe` : l'instant du dernier cours
 * enregistré, que le bouton confirme lui-même ; depuis la pièce, le formulaire
 * se referme sur le cours appliqué, qui le dit mieux qu'une coche. `refus` : ce que
 * la base a répondu au dernier essai ; quand elle doute du taux, il se retape ici.
 */
export function FormulaireDuCours({
  devise,
  vers,
  enCours,
  portees,
  motifExige = false,
  faitLe = 0,
  refus = null,
  onEnregistrer,
}: {
  devise: string;
  vers: string;
  enCours: boolean;
  portees: ReadonlyArray<DerogationDeCours["portee"]>;
  motifExige?: boolean;
  faitLe?: number;
  refus?: unknown;
  onEnregistrer: (c: CoursAEnregistrer) => void;
}) {
  const { t } = useI18n();
  const [taux, setTaux] = useState("");
  const [unite, setUnite] = useState("1");
  const [motif, setMotif] = useState("");
  const [portee, setPortee] = useState<DerogationDeCours["portee"]>(portees[0] ?? "cabinet");
  const [retape, setRetape] = useState("");
  const cours = coursSaisi(taux, unite);
  const cle = refus instanceof Error ? lireUnRefus(refus.message).cle : null;
  // Une fois demandée, la seconde frappe reste offerte tant que ce cours n'est pas enregistré.
  const [aRetaper, setARetaper] = useState(false);
  const [motifDemande, setMotifDemande] = useState(false);
  useEffect(() => {
    if (cle !== null && A_RETAPER.includes(cle)) setARetaper(true);
    if (cle === ECART) setMotifDemande(true);
  }, [cle]);
  useEffect(() => {
    if (faitLe === 0) return;
    setARetaper(false);
    setMotifDemande(false);
    setRetape("");
  }, [faitLe]);
  const confirme = aRetaper ? coursSaisi(retape, unite) : null;
  const motifRequis = motifExige || motifDemande;
  const motifEcrit = motif.trim();
  const pret =
    cours !== null && (!motifRequis || motifEcrit.length > 0) && (!aRetaper || confirme !== null);
  return (
    <form
      className="grid grid-cols-2 gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (cours && pret)
          onEnregistrer({
            ...cours,
            derogation: motifEcrit ? { motif: motifEcrit, portee } : null,
            ...(confirme ? { tauxConfirme: confirme.taux } : {}),
          });
      }}
    >
      <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
        {t("cab.cours.taux", { vers, unite: unite.trim() || "1", devise })}
        <input
          type="text"
          inputMode="decimal"
          dir="ltr"
          required
          value={taux}
          onChange={(e) => setTaux(e.target.value)}
          className="num h-[48px] border border-border bg-background px-2 text-end text-[14px] font-normal text-foreground"
        />
      </label>
      <label className="flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
        {t("cab.cours.unite", { devise })}
        <input
          type="text"
          inputMode="numeric"
          dir="ltr"
          required
          value={unite}
          onChange={(e) => setUnite(e.target.value)}
          className="num h-[48px] border border-border bg-background px-2 text-end text-[14px] font-normal text-foreground"
        />
      </label>
      {aRetaper ? (
        <label className="col-span-2 flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
          {t("cab.cours.retaper")}
          <input
            type="text"
            inputMode="decimal"
            dir="ltr"
            required
            autoComplete="off"
            value={retape}
            onChange={(e) => setRetape(e.target.value)}
            className="num h-[48px] border border-border bg-background px-2 text-end text-[14px] font-normal text-foreground"
          />
        </label>
      ) : null}
      <label className="col-span-2 flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
        {motifRequis ? t("cab.cours.motif.exige") : t("cab.cours.motif")}
        <input
          type="text"
          dir="auto"
          required={motifRequis}
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          className="h-[48px] border border-border bg-background px-2 text-[14px] font-normal text-foreground"
        />
      </label>
      {motifEcrit && portees.length > 1 ? (
        <label className="col-span-2 flex flex-col gap-1 text-[11px] font-semibold text-muted-foreground">
          {t("cab.cours.portee")}
          <select
            value={portee}
            onChange={(e) => setPortee(e.target.value as DerogationDeCours["portee"])}
            className="h-[48px] border border-border bg-background px-2 text-[14px] font-normal text-foreground"
          >
            {portees.map((p) => (
              <option key={p} value={p}>
                {p === "dossier"
                  ? t("tva.affectation.pourLeDossier")
                  : t("tva.affectation.pourLeCabinet")}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <BoutonDEnregistrement
        libelle={t("cab.cours.enregistrer")}
        fait={t("cab.cours.enregistre")}
        enCours={enCours}
        faitLe={faitLe}
        incomplet={!pret}
        classe="col-span-2 w-full min-h-[48px] border border-foreground bg-foreground px-4 text-[14px] font-semibold text-background hover:bg-background hover:text-foreground disabled:opacity-50"
      />
    </form>
  );
}

/** Ce qui part à la base, dans l'ordre de ses trois gestes ; la seconde frappe, si elle a eu lieu. */
function argumentsDuCours(
  c: CoursAEnregistrer,
): [string, number, DerogationDeCours | null, ...string[]] {
  return [c.taux, c.unite, c.derogation, ...(c.tauxConfirme ? [c.tauxConfirme] : [])];
}

/** Un cours appliqué : ce qu'il vaut, d'où il vient. */
interface CoursApplique {
  devise: string;
  vers: string;
  cours: { taux: string; unite: number; date: string; source: string };
}

/**
 * Le cours de la pièce : à saisir, ou appliqué et corrigeable. Rien quand la
 * pièce est dans la devise du dossier.
 */
export function CoursDeLaPiece({
  pieceId,
  proposition,
  onRejugee,
}: {
  pieceId: string;
  proposition: PropositionDePiece | undefined;
  /** Le Socle a rejugé la pièce : l'écran relit ce qui en dépend. */
  onRejugee: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const conversion = proposition?.ok ? (proposition.proposition.conversion ?? null) : null;
  return (
    <CarteDuCours
      aSaisir={
        proposition && !proposition.ok && proposition.raisonCode === "taux_de_change"
          ? (proposition.coursASaisir ?? null)
          : null
      }
      applique={
        conversion && {
          devise: conversion.devise_origine,
          vers: conversion.devise,
          cours: conversion.cours,
        }
      }
      raison={
        proposition && !proposition.ok
          ? direLeJugement(proposition.dites, proposition.raison, { t, locale })
          : null
      }
      onSaisir={async (c) => {
        await office().office.saisirLeCoursDeLaPiece(pieceId, ...argumentsDuCours(c));
        await onRejugee();
      }}
    />
  );
}

/**
 * Le cours du jour où un règlement en devise a été payé (25 décembre 2026), sous celui de la
 * facture : l'écart entre les deux est la perte ou le gain de change de l'écriture.
 */
export function CoursDuReglement({
  paiementId,
  proposition,
  onRelu,
}: {
  paiementId: string;
  proposition: PropositionDeReglement;
  onRelu: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const change = proposition.ok ? proposition.change : null;
  const aSaisir = proposition.ok ? null : (proposition.coursASaisir ?? null);
  const facture = proposition.ok ? change?.coursDeLaFacture : proposition.coursDeLaFacture;
  return (
    <CarteDuCours
      aSaisir={aSaisir}
      applique={change && { devise: change.devise, vers: change.versDevise, cours: change.cours }}
      raison={null}
      // Une écriture inscrite porte son cours : il ne se corrige plus ici.
      corrigeable={!(proposition.ok && proposition.inscrite)}
      enTete={
        facture ? (
          <p className="text-[12.5px] text-muted-foreground">
            {t(facture.date ? "cab.cours.facture" : "cab.cours.factureSansDate", {
              date: facture.date ? dateEnChiffres(facture.date, locale) : "",
              devise: aSaisir?.devise ?? change?.devise ?? "",
              taux: montant(facture.taux, locale),
              vers: aSaisir?.versDevise ?? change?.versDevise ?? "",
            })}
          </p>
        ) : null
      }
      onSaisir={async (c) => {
        await office().office.saisirLeCoursDuReglement(paiementId, ...argumentsDuCours(c));
        await onRelu();
      }}
    />
  );
}

/** Le cours du jour de la clôture, pour réévaluer une facture en devise encore ouverte. */
export function CoursDeCloture({
  pieceId,
  reevaluation: r,
  onRelu,
}: {
  pieceId: string;
  reevaluation: ReevaluationDeCloture;
  onRelu: () => Promise<unknown>;
}) {
  return (
    <CarteDuCours
      aSaisir={r.coursASaisir}
      applique={r.cours && { devise: r.devise, vers: r.versDevise, cours: r.cours }}
      raison={null}
      // Une écriture inscrite porte son cours : il ne se corrige plus ici.
      corrigeable={!r.ecritureId}
      onSaisir={async (c) => {
        await office().office.saisirLeCoursDeCloture(pieceId, ...argumentsDuCours(c));
        await onRelu();
      }}
    />
  );
}

function CarteDuCours({
  aSaisir,
  applique,
  raison,
  corrigeable = true,
  enTete = null,
  onSaisir,
}: {
  aSaisir: CoursASaisir | null;
  applique: CoursApplique | null;
  /** La raison du Socle, telle qu'il l'a posée. */
  raison: string | null;
  corrigeable?: boolean;
  enTete?: ReactNode;
  onSaisir: (c: CoursAEnregistrer) => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const [corriger, setCorriger] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const saisir = useMutation({
    mutationFn: onSaisir,
    onMutate: () => setErreur(null),
    onSuccess: () => setCorriger(false),
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  if (!aSaisir && !applique) return null;

  const devise = aSaisir?.devise ?? applique!.devise;
  const vers = aSaisir?.versDevise ?? applique!.vers;
  const source = aSaisir?.source ?? applique!.cours.source;
  const aide = (
    <Aide
      titre={t("cab.cours.titre")}
      paragraphes={[
        { texte: t("cab.cours.aide.pourquoi", { devise, vers, source }) },
        { texte: t("cab.cours.aide.regle") },
        { texte: t("cab.cours.aide.trace") },
        ...(raison ? [{ texte: raison }] : []),
      ]}
    />
  );

  return (
    <div
      className={
        aSaisir
          ? "space-y-2.5 border border-signal-warn bg-card px-3.5 py-3"
          : "space-y-2.5 border border-border bg-card px-3.5 py-3"
      }
    >
      {enTete}
      {aSaisir ? (
        <p id="cours-a-saisir" className="flex items-center text-[14px] font-semibold">
          {t("cab.cours.a_saisir", {
            devise,
            vers,
            jour: dateEnChiffres(aSaisir.jour, locale),
          })}
          {aide}
        </p>
      ) : (
        <div className={corrigeable ? "grid grid-cols-2 items-center gap-2.5" : undefined}>
          <p
            className="num flex min-w-0 items-center text-[13px] [overflow-wrap:anywhere]"
            dir="auto"
          >
            {t("cab.cours.applique", {
              unite: String(applique!.cours.unite),
              devise,
              taux: montant(applique!.cours.taux, locale),
              vers,
              source,
              date: dateEnChiffres(applique!.cours.date, locale),
            })}
            {aide}
          </p>
          {corrigeable ? (
            <button
              type="button"
              onClick={() => setCorriger((c) => !c)}
              className="min-h-[48px] border border-border bg-card px-4 text-[14px] font-semibold hover:bg-accent"
            >
              {t("cab.cours.corriger")}
            </button>
          ) : null}
        </div>
      )}
      {aSaisir || corriger ? (
        <FormulaireDuCours
          devise={devise}
          vers={vers}
          enCours={saisir.isPending}
          portees={["dossier", "cabinet"]}
          // Un cours appliqué se corrige : la correction dit pourquoi.
          motifExige={!aSaisir}
          refus={saisir.error}
          onEnregistrer={(c) => saisir.mutate(c)}
        />
      ) : null}
      <Link
        to="/cabinet/cours"
        className="inline-flex text-[12.5px] font-semibold underline-offset-4 hover:underline"
      >
        {t("cab.cours.tous")}
      </Link>
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}
