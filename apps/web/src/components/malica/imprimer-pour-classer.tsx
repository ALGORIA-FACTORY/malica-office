/**
 * « Imprimer pour classer » — maquette validée de la bibliothèque (14 décembre 2026).
 *
 * Les pièces comptabilisées que le cabinet n'a pas encore rangées sur papier, dans le
 * périmètre ouvert (le client, ou le mois) : une copie tamponnée de chacune, inscrite au
 * journal des sorties, et les pièces passent « imprimées » dans la même transaction
 * (`POST /impressions`, `pourClasser`). Une fois rangées, le comptable les marque
 * « classées sur papier » (`supervision.marquerClasseesSurPapier`). Le statut comptable
 * ne change pas.
 */
import { Check, Printer, X } from "lucide-react";
import { useRef, useState } from "react";

import { useMarquerClassees } from "@/components/malica/bibliotheque/marquer-classees";
import { useImpression } from "@/hooks/use-impression";
import { useNomDeLaDeclaration } from "@/hooks/use-nom-de-la-piece";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { DocumentComptable } from "@malica/socle/ports/repositories";

const OU = "components/malica/imprimer-pour-classer";

export function ImprimerPourClasser({
  cabinetId,
  pieces,
  perimetre,
  nom,
  complet,
  onMarquees,
}: {
  cabinetId: string;
  /** Les pièces du périmètre ouvert ; seules celles « à classer » s'impriment. */
  pieces: readonly DocumentComptable[];
  /** Ce que couvre l'impression : « Toute la bibliothèque », ou le mois. */
  perimetre: string;
  /** Pour nommer le PDF. */
  nom: string;
  /** Faux : les pièces du dossier ne sont pas toutes chargées (un dossier volumineux). */
  complet: boolean;
  /** Ce que l'écran dit une fois les pièces marquées. */
  onMarquees: (n: number) => void;
}) {
  const { t, locale } = useI18n();
  const nomDeLaDeclaration = useNomDeLaDeclaration();
  const dialogue = useRef<HTMLDialogElement>(null);
  const aClasser = pieces.filter((d) => d.papier === "a_classer");
  // Ce qui a été imprimé reste la liste de la fenêtre, même relue entre-temps.
  const [imprimees, setImprimees] = useState<string[] | null>(null);
  const liste = imprimees ? pieces.filter((d) => imprimees.includes(d.id)) : aClasser;
  const impression = useImpression({
    cabinetId,
    pieces: aClasser.map((d) => d.id),
    portee: "selection",
    nom,
    pourClasser: true,
  });
  const marquer = useMarquerClassees(cabinetId, (n) => {
    dialogue.current?.close();
    onMarquees(n);
  });
  const issue = impression.issue;
  const fini = issue?.genre === "pret" && imprimees !== null;
  const ouvrir = () => {
    impression.oublier();
    marquer.reset();
    setImprimees(null);
    dialogue.current?.showModal();
  };
  const fermer = () => dialogue.current?.close();
  const generer = (confirme = false) => {
    if (aClasser.length === 0) return;
    setImprimees(aClasser.map((d) => d.id));
    impression.lancer(confirme);
  };
  const erreur = impression.erreur ?? marquer.error;
  const exemple = liste[0];
  const jour = new Date().toLocaleDateString(langueDesNombres(locale), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return (
    <>
      <button
        type="button"
        className="cb-panneau-bouton"
        data-plein
        data-attenue={complet && aClasser.length === 0 ? "" : undefined}
        onClick={ouvrir}
      >
        <Printer aria-hidden />
        {t("cab.biblio.classer.bouton")}
        {complet ? <span className="cb-panneau-n">{aClasser.length}</span> : null}
      </button>
      <dialog
        ref={dialogue}
        className="cb-fen"
        aria-label={t("cab.biblio.classer.bouton")}
        onCancel={fermer}
      >
        <div className="cb-fen-tete">
          <h2>{t("cab.biblio.classer.bouton")}</h2>
          <button
            type="button"
            className="cb-fen-x"
            onClick={fermer}
            aria-label={t("cab.biblio.fermer")}
          >
            <X aria-hidden />
          </button>
        </div>
        <div className="cb-fen-corps">
          <p>{t("cab.biblio.classer.perimetre", { perimetre })}</p>
          {!complet ? (
            <p role="status" className="cb-fen-note">
              {t("cab.biblio.volumineux")}
            </p>
          ) : liste.length === 0 ? (
            <p role="status" className="cb-fen-note">
              {t("cab.biblio.classer.vide")}
            </p>
          ) : (
            <>
              <ul className="cb-fen-liste">
                {liste.map((d) => (
                  <li key={d.id}>
                    <Check aria-hidden />
                    <span>
                      {nomDeLaDeclaration({ ...d, typeDeDocument: d.type }) ??
                        d.tiers ??
                        d.reference ??
                        t("cab.biblio.document")}
                    </span>
                    <span className="num">{d.reference}</span>
                  </li>
                ))}
              </ul>
              <p className="cb-fen-rubrique">{t("cab.biblio.classer.tampon")}</p>
              {/* Le tampon que porte chaque copie (`impression-pdf.ts`), sur la première pièce. */}
              <div className="cb-tampon" aria-hidden>
                <b>{t("cab.biblio.classer.tampon.imprimee")}</b>
                <span>
                  {t("cab.biblio.classer.tampon.piece", { reference: exemple?.reference ?? "—" })}
                </span>
                <span>{[issue?.genre === "pret" ? issue.sortie : "S-····", jour].join(" · ")}</span>
                <span>{t("cab.biblio.classer.tampon.comptabilisee")}</span>
              </div>
            </>
          )}
          {impression.enCours ? <p role="status">{t("cab.biblio.imprimer.enCours")}</p> : null}
          {issue?.genre === "a_confirmer" ? (
            <p role="alert" className="cb-fen-alerte">
              {t("cab.biblio.imprimer.volume", {
                pages: issue.pages,
                taille: (issue.octets / (1024 * 1024)).toLocaleString(langueDesNombres(locale), {
                  maximumFractionDigits: 1,
                }),
              })}
            </p>
          ) : null}
          {issue?.genre === "trop_volumineuse" ? (
            <p role="alert" className="cb-fen-alerte">
              {t("cab.biblio.imprimer.trop", { pages: issue.pages, max: issue.pagesMax })}
            </p>
          ) : null}
          {fini ? (
            <div role="status" className="cb-fen-pret">
              <b>
                {t("cab.biblio.classer.pret", {
                  count: liste.length,
                  reference: issue.genre === "pret" ? (issue.sortie ?? "") : "",
                })}
              </b>
              <span>{t("cab.biblio.classer.ensuite")}</span>
            </div>
          ) : null}
          {erreur ? (
            <p role="alert" className="cb-fen-alerte">
              {texteDeLErreur(erreur, OU, t("cab.biblio.imprimer.erreur"))}
            </p>
          ) : null}
        </div>
        <div className="cb-fen-pied">
          <button type="button" className="cb-panneau-bouton" onClick={fermer}>
            {t("cab.biblio.fermer")}
          </button>
          {fini ? (
            <>
              <button type="button" className="cb-panneau-bouton" onClick={impression.rouvrir}>
                {t("cab.biblio.classer.ouvrirPdf")}
              </button>
              <button
                type="button"
                className="cb-panneau-bouton"
                data-plein
                disabled={marquer.isPending}
                onClick={() => marquer.mutate(imprimees ?? [])}
              >
                {t("cab.biblio.classer.marquer", { count: liste.length })}
              </button>
            </>
          ) : issue?.genre === "a_confirmer" ? (
            <button
              type="button"
              className="cb-panneau-bouton"
              data-plein
              onClick={() => generer(true)}
            >
              {t("cab.biblio.imprimer.quandMeme")}
            </button>
          ) : (
            <button
              type="button"
              className="cb-panneau-bouton"
              data-plein
              data-attenue={aClasser.length === 0 ? "" : undefined}
              disabled={impression.enCours || !complet}
              onClick={() => generer()}
            >
              {t("cab.biblio.classer.generer", { n: aClasser.length })}
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
