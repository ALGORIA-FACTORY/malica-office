/**
 * Une ligne du relevé face au journal : l'écriture que Malica propose, ou celle que la personne
 * choisit parmi les écritures de la banque qui attendent encore leur ligne. Un écart s'explique
 * avant de rapprocher ; le serveur refait le calcul.
 */
import type { BankBookLine, BankStatementLine } from "@malica/socle/ports/repositories";
import { estNul } from "@malica/socle/somme-decimale";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { useI18n } from "@/i18n";
import { dateEnChiffres, montant, sansSigne } from "@/lib/lisible";
import type { PaireProposee } from "@/lib/releve-a-rapprocher";

/** La ligne du relevé face à l'écriture du journal, et ce qui les sépare. */
function Paire({
  ligne,
  ecriture,
  ecartMontant,
  ecartJours,
  decimales,
}: {
  ligne: BankStatementLine;
  ecriture: BankBookLine;
  ecartMontant: string;
  ecartJours: number;
  decimales: number;
}) {
  const { t, locale } = useI18n();
  const cote = (titre: string, libelle: ReactNode, date: string, valeur: string) => (
    <div className="cb-paire-cote">
      <span className="cb-paire-titre">{titre}</span>
      <span className="cb-paire-libelle" dir="auto">
        {libelle || "—"}
      </span>
      <span className="num cb-paire-date">{dateEnChiffres(date, locale)}</span>
      <strong className="num">{montant(valeur, locale)}</strong>
    </div>
  );
  return (
    <div className="cb-paire">
      <div className="cb-paire-face">
        {cote(t("cab.banque.line"), ligne.label, ligne.at, ligne.montant)}
        {cote(
          t("cab.banque.book"),
          ecriture.pieceId ? (
            <Link
              to="/cabinet/piece/$pieceId"
              params={{ pieceId: ecriture.pieceId }}
              className="underline decoration-dotted underline-offset-4"
              title={t("cab.banque.openpiece")}
            >
              {ecriture.label || "—"}
            </Link>
          ) : (
            ecriture.label
          ),
          ecriture.at,
          ecriture.montant,
        )}
      </div>
      {estNul(ecartMontant, decimales) && ecartJours === 0 ? null : (
        <p className="num cb-paire-date">
          {t("cab.banque.pair.ecart", {
            days: Math.abs(ecartJours),
            amount: montant(sansSigne(ecartMontant), locale),
          })}
        </p>
      )}
    </div>
  );
}

/** La ligne et son écriture, l'écart à expliquer s'il y en a un, et de quoi les rapprocher. */
export function RapprocherDeLEcriture({
  ligne,
  ecriture,
  paire,
  decimales,
  enCours,
  autreGeste,
  onRapprocher,
}: {
  ligne: BankStatementLine;
  ecriture: BankBookLine;
  paire: PaireProposee;
  decimales: number;
  enCours: boolean;
  autreGeste: ReactNode;
  onRapprocher: (note: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const [note, setNote] = useState("");
  const ecart = !estNul(paire.ecart_montant, decimales);
  return (
    <>
      <Paire
        ligne={ligne}
        ecriture={ecriture}
        ecartMontant={paire.ecart_montant}
        ecartJours={paire.ecart_jours}
        decimales={decimales}
      />
      {ecart ? (
        <label className="cb-champ-bloc">
          {t("cab.banque.ecart.expliquer", {
            montant: montant(sansSigne(paire.ecart_montant), locale),
          })}
          <input aria-required="true" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      ) : null}
      <div className="cb-saisie-pied">
        {autreGeste}
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          disabled={enCours || (ecart && !note.trim())}
          onClick={() => onRapprocher(ecart ? note.trim() : null)}
        >
          {t("cab.banque.valider")}
        </button>
      </div>
    </>
  );
}

/** Les écritures que la personne peut choisir ; rien de choisi : la ligne suit son cours. */
export function EcrituresDuJournal({
  ligne,
  paires,
  ecritures,
  ouvertes,
  decimales,
  enCours,
  autreGeste,
  onRapprocher,
  children,
}: {
  ligne: BankStatementLine;
  paires: readonly PaireProposee[];
  ecritures: ReadonlyMap<string, BankBookLine>;
  /** Le journal répond peut-être : la liste s'ouvre d'elle-même. */
  ouvertes: boolean;
  decimales: number;
  enCours: boolean;
  autreGeste: ReactNode;
  onRapprocher: (ecritureId: string, note: string | null) => void;
  /** Ce que la fenêtre propose quand aucune écriture n'est choisie. */
  children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const [montrees, setMontrees] = useState(ouvertes);
  const [choisie, setChoisie] = useState<string | null>(null);
  const paire = paires.find((p) => p.book_id === choisie);
  const ecriture = paire && ecritures.get(paire.book_id);
  if (!montrees)
    return (
      <>
        <div>
          <button
            type="button"
            className="cb-bouton"
            data-petit=""
            onClick={() => setMontrees(true)}
          >
            {t("cab.banque.journal.choisir")}
          </button>
        </div>
        {children}
      </>
    );
  return (
    <>
      <fieldset className="cb-fam-factures">
        <legend className="cb-fen-rubrique">{t("cab.banque.journal.choisir")}</legend>
        <div>
          {paires.map((p) => {
            const b = ecritures.get(p.book_id);
            return b ? (
              <label key={b.id}>
                {/* Une case, pas un bouton radio : se décocher rend la ligne à son cours. */}
                <input
                  type="checkbox"
                  checked={choisie === b.id}
                  onChange={(e) => setChoisie(e.target.checked ? b.id : null)}
                />
                <span>
                  <strong>
                    <bdi>{b.label || "—"}</bdi>
                  </strong>
                  <small className="num">
                    {[dateEnChiffres(b.at, locale), b.reference].filter(Boolean).join(" · ")}
                  </small>
                </span>
                <span className="num">{montant(sansSigne(b.montant), locale)}</span>
              </label>
            ) : null;
          })}
        </div>
      </fieldset>
      {paire && ecriture ? (
        <RapprocherDeLEcriture
          key={paire.book_id}
          ligne={ligne}
          ecriture={ecriture}
          paire={paire}
          decimales={decimales}
          enCours={enCours}
          autreGeste={autreGeste}
          onRapprocher={(note) => onRapprocher(paire.book_id, note)}
        />
      ) : (
        children
      )}
    </>
  );
}
