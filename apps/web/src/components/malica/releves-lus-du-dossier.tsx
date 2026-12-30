/**
 * « Relevés lus par Malica » : l'onglet de « Importer un relevé » (Livres > Banque) qui propose
 * les relevés que Malica a déjà lus dans le dossier (maquette du 23 décembre 2026, validée le
 * 25 décembre 2026).
 *
 * Rien n'est jugé ici : `banque.relevesLus` dit, pour chaque relevé, s'il se ferme et s'importe,
 * où il ne se ferme pas, ou que ses lignes sont déjà au compte ; l'import passe par
 * `banque.importerLeReleveLu`, que le serveur rejuge (relevé fermé et prouvé, RIB du compte).
 * L'écran ne fait que choisir le relevé et le compte, et montrer ce qui partira.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { Fleche } from "@/components/malica/fleche";
import { useI18n, type MessageKey } from "@/i18n";
import { deposerUnReleveLu, type CompteDuDepot } from "@/lib/deposer-un-releve-lu";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourEtMois, montant, montantSigne } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { BankAccount, ReleveDuDossier } from "@malica/socle/ports/repositories";
import { ribDuCompte, type MotifDeRefus } from "@malica/socle/engines/banque/releve-a-importer";
import { sommeDecimale } from "@malica/socle/somme-decimale";

import "@/styles-releves-lus.css";

/** La valeur du choix « ouvrir un compte », dans la liste des comptes. */
const NOUVEAU = "__nouveau";

export function RelevesLusDuDossier({
  tenantId,
  devise,
  comptes,
  onImporte,
  onFichier,
}: {
  tenantId: string;
  /** La devise d'un compte à ouvrir : celle du dossier. */
  devise: string;
  comptes: readonly Pick<BankAccount, "id" | "label" | "iban">[];
  /** Les lignes sont au compte : le livre se recharge. */
  onImporte: () => void;
  /** Un relevé qui ne se ferme pas : la personne importe le fichier de la banque. */
  onFichier: () => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const releves = useQuery({
    queryKey: ["releves-lus", tenantId],
    queryFn: () => office().banque.relevesLus(tenantId),
  });
  const [choisi, setChoisi] = useState<string | null>(null);
  const [compteChoisi, setCompteChoisi] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const releve = releves.data?.find((r) => r.pieceId === choisi) ?? null;
  const compte = comptes.find((c) => c.id === compteChoisi) ?? null;

  const importer = useMutation({
    mutationFn: ({ releve: r, vers }: { releve: ReleveDuDossier; vers: CompteDuDepot }) =>
      deposerUnReleveLu(tenantId, r.pieceId, vers),
    onSuccess: (r, { vers }) => {
      setErreur(null);
      setInfo(
        t("cab.banque.lus.importe", {
          count: r.added,
          skipped: r.skipped,
          compte: "label" in vers ? vers.label : (compte?.label ?? ""),
        }),
      );
      onImporte();
    },
    onError: (e: unknown, { vers }) => {
      setErreur(texteDeLErreur(e, "components/malica/releves-lus-du-dossier", t("common.error")));
      // Le compte a pu s'ouvrir avant la panne : la personne le choisit dans la liste relue.
      if ("label" in vers) setCompteChoisi(null);
    },
    onSettled: (_r, _e, { vers }) => {
      void qc.invalidateQueries({ queryKey: ["releves-lus", tenantId] });
      if ("label" in vers) void qc.invalidateQueries({ queryKey: ["banque-comptes"] });
    },
  });

  const choisir = (r: ReleveDuDossier) => {
    setChoisi(r.pieceId);
    // Le compte que le RIB lu désigne, sinon la personne le choisit.
    setCompteChoisi(r.compteId ?? (comptes.length === 0 && r.compteAOuvrir ? NOUVEAU : null));
    setInfo(null);
    setErreur(null);
  };

  if (releves.isPending) return <p className="cb-fen-note">{t("common.loading")}</p>;
  if (releves.isError)
    return (
      <p role="alert" className="cb-fen-alerte">
        {texteDeLErreur(
          releves.error,
          "components/malica/releves-lus-du-dossier",
          t("common.error"),
        )}
      </p>
    );
  if (releves.data.length === 0) return <p className="cb-fen-note">{t("cab.banque.lus.aucun")}</p>;

  return (
    <div className="rl-corps">
      {info ? (
        <p className="rl-info" role="status">
          {info}
        </p>
      ) : null}
      <ul className="rl-releves">
        {releves.data.map((r) => {
          const etat = etatDuReleve(r);
          return (
            <li key={r.pieceId}>
              <button
                type="button"
                className="rl-releve"
                aria-pressed={r.pieceId === choisi}
                onClick={() => choisir(r)}
              >
                <strong dir="auto">{titreDuReleve(r, t, locale)}</strong>
                <small>{sousTitreDuReleve(r, t, locale)}</small>
                <span className="rl-etat" data-ton={etat.ton}>
                  {t(etat.cle, etat.valeurs)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {releve ? (
        <DetailDuReleve
          releve={releve}
          comptes={comptes}
          compte={compte}
          aOuvrir={compteChoisi === NOUVEAU}
          onCompte={setCompteChoisi}
          enCours={importer.isPending}
          onImporter={() =>
            importer.mutate({
              releve,
              vers:
                compteChoisi === NOUVEAU
                  ? {
                      label:
                        [releve.entete.banque, releve.rib].filter(Boolean).join(" ") ||
                        t("cab.revue.compte"),
                      iban: releve.rib,
                      devise,
                      code: releve.compteAOuvrir!.code,
                    }
                  : { compteId: compte!.id },
            })
          }
          onAnnuler={() => setChoisi(null)}
          onFichier={onFichier}
        />
      ) : (
        <p className="rl-note">{t("cab.banque.lus.choisir")}</p>
      )}
      {erreur ? (
        <p role="alert" className="cb-fen-alerte">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}

type T = ReturnType<typeof useI18n>["t"];

/** Pourquoi un relevé sans ligne en cause ne s'importe pas, tel que le Socle le dit. */
const MOTIFS: Record<MotifDeRefus, MessageKey> = {
  pas_un_releve: "cab.banque.lus.motif.pas_un_releve",
  solde_non_prouve: "cab.banque.lus.motif.solde_non_prouve",
  ligne_signalee: "cab.banque.lus.motif.ligne_signalee",
  ligne_incomplete: "cab.banque.lus.motif.ligne_incomplete",
  aucune_ligne: "cab.banque.lus.motif.aucune_ligne",
};

/** L'état d'un relevé tel que le serveur l'a jugé : déjà au compte, se ferme, ou ne se ferme pas. */
function etatDuReleve(r: ReleveDuDossier): {
  ton: "ok" | "am" | "nu";
  cle: MessageKey;
  valeurs: Record<string, number>;
} {
  if (r.importees.length > 0)
    return {
      ton: "nu",
      cle: "cab.banque.lus.etat.importe",
      valeurs: { count: r.importees.length },
    };
  if (r.importable)
    return { ton: "ok", cle: "cab.banque.lus.etat.ferme", valeurs: { count: r.lignes.length } };
  return r.rang === null
    ? { ton: "am", cle: "cab.banque.lus.etat.ouvert", valeurs: {} }
    : { ton: "am", cle: "cab.banque.lus.etat.ouvertA", valeurs: { rang: r.rang } };
}

/** « Banque · avril 2026 » : la banque lue et le mois de la période, sinon « Relevé ». */
function titreDuReleve(r: ReleveDuDossier, t: T, locale: string): string {
  const banque = r.entete.banque ?? t("cab.banque.lus.releve");
  const jour = r.entete.fin ?? r.entete.debut;
  if (!jour) return banque;
  const mois = new Date(`${jour}T00:00:00Z`).toLocaleDateString(langueDesNombres(locale), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return `${banque} · ${mois}`;
}

function sousTitreDuReleve(r: ReleveDuDossier, t: T, locale: string): ReactNode {
  const tete = [
    t("cab.banque.lus.recu", { jour: jourEtMois(r.recueLe, locale) }),
    t(r.source === "photo" ? "cab.ind.source.photo" : "cab.ind.source.pdf"),
  ].join(" · ");
  if (!r.entete.debut || !r.entete.fin) return tete;
  return (
    <>
      {tete} · {jourEtMois(r.entete.debut, locale)} <Fleche /> {jourEtMois(r.entete.fin, locale)}
    </>
  );
}

function DetailDuReleve({
  releve: r,
  comptes,
  compte,
  aOuvrir,
  onCompte,
  enCours,
  onImporter,
  onAnnuler,
  onFichier,
}: {
  releve: ReleveDuDossier;
  comptes: readonly Pick<BankAccount, "id" | "label" | "iban">[];
  compte: Pick<BankAccount, "id" | "label" | "iban"> | null;
  /** Les lignes vont à un compte qui s'ouvre avec elles. */
  aOuvrir: boolean;
  onCompte: (id: string | null) => void;
  enCours: boolean;
  onImporter: () => void;
  onAnnuler: () => void;
  onFichier: () => void;
}) {
  const { t, locale } = useI18n();

  if (r.importees.length > 0)
    return (
      <>
        <p className="cb-fen-rubrique">{t("cab.banque.lus.dejaTitre")}</p>
        <p className="rl-note">{t("cab.banque.lus.deja")}</p>
      </>
    );

  if (!r.importable)
    return (
      <>
        <p className="cb-fen-rubrique">{t("cab.banque.lus.neSImportePas")}</p>
        <p className="rl-note" data-ton="am">
          {r.rang === null ? t(MOTIFS[r.motif]) : t("cab.banque.lus.motif.ligne", { rang: r.rang })}
        </p>
        <div className="rl-pied">
          <Link className="cb-bouton" to="/cabinet/piece/$pieceId" params={{ pieceId: r.pieceId }}>
            {t("cab.banque.lus.verifier")}
          </Link>
          <button type="button" className="cb-bouton" data-plein="" onClick={onFichier}>
            {t("cab.banque.lus.fichier")}
          </button>
        </div>
      </>
    );

  // Le RIB lu n'est pas celui du compte : rien ne s'importe ici (le serveur refuse aussi).
  const autre = compte !== null && ribDuCompte(r.rib, compte.iban) === false;
  const note = aOuvrir
    ? { ton: undefined, texte: t("cab.banque.lus.compte.nouveau") }
    : !compte
      ? { ton: undefined, texte: t("cab.banque.lus.compte.choisir") }
      : autre
        ? { ton: "am", texte: t("cab.banque.lus.compte.autre") }
        : ribDuCompte(r.rib, compte.iban) === true
          ? { ton: "ok", texte: t("cab.banque.lus.compte.designe") }
          : { ton: undefined, texte: t("cab.banque.lus.compte.confirmer") };
  const mouvements = sommeDecimale(r.lignes.map((l) => l.montant));
  const valeur = (v: string | null) => (v === null ? "—" : montant(v, locale));

  return (
    <>
      <div className="rl-recap">
        <div>
          <span>{t("cab.banque.lus.soldeInitial")}</span>
          <strong className="num">{valeur(r.entete.soldeInitial)}</strong>
        </div>
        <div>
          <span>{t("cab.banque.lus.mouvements")}</span>
          <strong className="num">{montantSigne(mouvements, locale)}</strong>
        </div>
        <div>
          <span>{t("cab.banque.lus.soldeFinal")}</span>
          <strong className="num">{valeur(r.entete.soldeFinal)}</strong>
        </div>
      </div>
      <label className="rl-compte">
        <span>{t("cab.banque.account")}</span>
        <select
          value={aOuvrir ? NOUVEAU : (compte?.id ?? "")}
          onChange={(e) => onCompte(e.target.value || null)}
        >
          <option value="">—</option>
          {comptes.map((c) => (
            <option key={c.id} value={c.id}>
              {[c.label, c.iban].filter(Boolean).join(" · ")}
            </option>
          ))}
          {r.compteAOuvrir && r.compteId === null ? (
            <option value={NOUVEAU}>
              {[t("cab.banque.newaccount"), r.compteAOuvrir.code, r.compteAOuvrir.libelle].join(
                " · ",
              )}
            </option>
          ) : null}
        </select>
        <span className="rl-note" data-ton={note.ton} aria-live="polite">
          {note.texte}
        </span>
      </label>
      <div className="rl-lignes">
        <table>
          <thead>
            <tr>
              <th>{t("cab.banque.lus.date")}</th>
              <th>{t("cab.banque.label")}</th>
              <th className="n">{t("cab.banque.lus.debit")}</th>
              <th className="n">{t("cab.banque.lus.credit")}</th>
            </tr>
          </thead>
          <tbody>
            {r.lignes.map((l) => {
              const sortie = l.montant.startsWith("-");
              return (
                <tr key={l.rang}>
                  <td className="n">{jourEtMois(l.at, locale)}</td>
                  <td dir="auto">{l.label}</td>
                  <td className="n">{sortie ? montant(l.montant.slice(1), locale) : ""}</td>
                  <td className="n">{sortie ? "" : montant(l.montant, locale)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="rl-pied">
        <span className="rl-note">{t("cab.banque.lus.jamaisDeux")}</span>
        <button type="button" className="cb-bouton" onClick={onAnnuler}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="cb-bouton"
          data-plein=""
          disabled={(!compte && !aOuvrir) || autre || enCours}
          onClick={onImporter}
        >
          {t("cab.banque.lus.importer", { count: r.lignes.length })}
        </button>
      </div>
    </>
  );
}
