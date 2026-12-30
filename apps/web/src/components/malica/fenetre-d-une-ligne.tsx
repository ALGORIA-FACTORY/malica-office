/**
 * Une ligne du relevé, dans sa fenêtre (maquette « Rapprochement bancaire », 28 décembre 2026).
 *
 * Malica a une réponse : elle se lit et se valide, ou « Ce n'est pas ça » rouvre le choix. Malica
 * n'en a pas : la famille se choisit d'abord, l'écriture suit. La ligne est terminée : son écriture
 * se lit, se corrige ou se délettre, et une ligne ignorée se remet à traiter.
 *
 * Rien ne se décide ici : chaque écriture vient du serveur, qui refait chaque contrôle.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ComponentProps, type ReactNode } from "react";

import { CasesDeLaLigne, ChoixDeFamille } from "@/components/malica/choix-de-famille";
import { EcritureDUneLigne } from "@/components/malica/ecriture-d-une-ligne";
import {
  EcrituresDuJournal,
  RapprocherDeLEcriture,
} from "@/components/malica/ecritures-du-journal";
import { FacturesACocher } from "@/components/malica/factures-a-cocher";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { LignesDeLEcriture, ReglementsDeLaLigne } from "@/components/malica/reglements-de-la-ligne";
import { EtatDuLivre } from "@/components/malica/page-de-livre";
import { useI18n } from "@/i18n";
import { dateEnChiffres, montant, sansSigne } from "@/lib/lisible";
import {
  facturesACocher,
  type ChoixDansSaFamille,
  type LigneARapprocher,
  tvaInscriteAvec,
} from "@/lib/releve-a-rapprocher";
import { ceQueLaLigneRegle } from "@/lib/reglements-de-la-ligne";
import { office } from "@/verticals/malica-office/composition";
import { sensDeLaLigne } from "@malica/socle/engines/banque/ecriture-de-ligne";
import {
  facturesQueLaLigneRegle,
  type FactureOuverte,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import type {
  BankBookLine,
  BankStatementLine,
  FamilleBancaire,
  LettrageRow,
  LigneInscrite,
  RejetMotif,
  ReglementAInscrire,
} from "@malica/socle/ports/repositories";

/** Le lien vers une facture : ce qui ne se règle pas d'ici se règle depuis sa pièce. */
function OuvrirLaFacture({ facture: { pieceId, avoir } }: { facture: FactureOuverte }) {
  const { t } = useI18n();
  return (
    <Link to="/cabinet/piece/$pieceId" params={{ pieceId }} className="cb-bouton">
      {t(avoir ? "cab.jdj.ouvrirLaPiece" : "cab.banque.reglement.ouvrir")}
    </Link>
  );
}

export interface ContexteDuReleve {
  tenantId: string;
  jurisdiction: string;
  compte: { id: string; accountCode: string };
  devise: string;
  decimales: number;
  packVersionId: string | null;
  familles: readonly FamilleBancaire[];
  motifs: ReadonlyMap<string, ChoixDansSaFamille>;
  operations: ReadonlyMap<string, ChoixDansSaFamille>;
  factures: readonly FactureOuverte[];
  /** Les lignes du relevé, et les écritures du journal de cette banque. */
  lignes: ReadonlyMap<string, BankStatementLine>;
  ecritures: ReadonlyMap<string, BankBookLine>;
}

/** Ce que la comptabilité a déjà fait de la ligne. */
export interface PasseDeLaLigne {
  /** Les écritures lettrées à la ligne. */
  lettrees: readonly string[];
  /** Les écritures inscrites depuis la ligne, contre-passées comprises. */
  inscrites: readonly LigneInscrite[];
  journal: readonly LettrageRow[];
}

/** Un motif choisi, et ce que la personne y ajoute. */
interface MotifChoisi {
  motifId: string;
  note: string;
}

const demandeUneNote = (motifs: readonly RejetMotif[], choix: MotifChoisi) =>
  !!motifs.find((m) => m.id === choix.motifId)?.requiresNote;
const motifComplet = (motifs: readonly RejetMotif[], choix: MotifChoisi) =>
  choix.motifId !== "" && (!demandeUneNote(motifs, choix) || choix.note.trim() !== "");

function ChoixDuMotif({
  motifs,
  choix,
  noteRequise,
  onChoix,
}: {
  motifs: readonly RejetMotif[];
  choix: MotifChoisi;
  /** Le bouton reste inactif sans note : ce qui le dit. */
  noteRequise: string;
  onChoix: (choix: MotifChoisi) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <label className="cb-champ-bloc">
        {t("cab.banque.motif")}
        <select
          value={choix.motifId}
          onChange={(ev) => onChoix({ ...choix, motifId: ev.target.value })}
        >
          <option value="">—</option>
          {motifs.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      {demandeUneNote(motifs, choix) ? (
        <label className="cb-champ-bloc">
          {t("cab.banque.note")}
          <input
            aria-required="true"
            aria-describedby="note-requise"
            value={choix.note}
            onChange={(ev) => onChoix({ ...choix, note: ev.target.value })}
          />
        </label>
      ) : null}
      {choix.motifId !== "" && !motifComplet(motifs, choix) ? (
        <p id="note-requise" className="cb-fen-note">
          {noteRequise}
        </p>
      ) : null}
    </>
  );
}

export function FenetreDUneLigne({
  vue,
  passe,
  contexte,
  lectures,
  motifsDuDelettrage,
  motifsPourIgnorer,
  nomDuMotif,
  erreur,
  enCours,
  lectureSeule,
  onFaire,
  onFermer,
}: {
  vue: LigneARapprocher;
  passe: PasseDeLaLigne;
  contexte: ContexteDuReleve;
  /** Ce que l'écran a lu du passé de la ligne : une panne se dit ici aussi. */
  lectures: ComponentProps<typeof LectureEnEchec>["lectures"];
  motifsDuDelettrage: readonly RejetMotif[];
  motifsPourIgnorer: readonly RejetMotif[];
  /** Le nom d'un motif du journal, ceux d'avant compris. */
  nomDuMotif: (id: string) => string | undefined;
  erreur: string | null;
  enCours: boolean;
  /** Mandat terminé : la ligne se relit, sans aucun geste. */
  lectureSeule: boolean;
  /** Fait un geste, et dit les lignes du relevé qu'il change. */
  onFaire: (ligneIds: readonly string[], geste: () => Promise<unknown>) => void;
  onFermer: () => void;
}) {
  const { t, locale } = useI18n();
  const { ligne, reponse } = vue;
  const { devise, decimales, motifs, operations } = contexte;
  const ouverte = ligne.status === "ouverte";
  const sens = sensDeLaLigne(ligne.montant);

  /** La comptabilité a écarté la réponse de Malica, ou corrige l'écriture inscrite. */
  const [ecartee, setEcartee] = useState(false);
  const [corrige, setCorrige] = useState(false);
  const [natureDite, setNatureDite] = useState<string | null>(null);
  const [operationDite, setOperationDite] = useState<string | null>(null);
  const [axeOuvert, setAxeOuvert] = useState<FamilleBancaire["axe"] | null>(null);
  /** Le motif qu'on choisit pour délettrer la ligne, ou pour l'ignorer. */
  const [delettrage, setDelettrage] = useState<MotifChoisi | null>(null);
  const [mise, setMise] = useState<MotifChoisi | null>(null);

  const saSaisie =
    corrige || (ouverte && (ecartee || reponse === null || reponse.type === "ecriture"));
  const seRelit = natureDite !== null || !ouverte || vue.ecriture === null;
  const relue = useQuery({
    queryKey: ["banque-ecriture", ligne.id, natureDite],
    queryFn: () => office().banque.ecritureDeLigne(ligne.id, natureDite),
    // Une ligne terminée se relit pour savoir si elle se corrige.
    enabled: seRelit && (saSaisie || ligne.status === "rapprochee"),
    staleTime: 0,
  });
  const ecriture = seRelit ? (relue.data ?? null) : vue.ecriture;
  const nature = ecriture?.nature ?? null;
  const operation = operationDite ?? ecriture?.operation ?? null;
  const motif = nature ? motifs.get(nature.code) : undefined;

  const plan = useQuery({
    queryKey: ["plan-du-dossier", contexte.tenantId],
    queryFn: () => office().parametrage.plan(contexte.tenantId, null),
    enabled: saSaisie,
    staleTime: 5 * 60 * 1000,
  });
  const codesDeTaxe = useQuery({
    queryKey: ["tax-rates", "traitements", ecriture?.packVersionId, locale],
    queryFn: () =>
      office().referential.taxRates(ecriture!.packVersionId, contexte.jurisdiction, locale, true),
    enabled: saSaisie && !!ecriture,
    select: (taux) => [...new Map(taux.map((r) => [r.code, r])).values()],
  });
  const motifsDeTva = useQuery({
    queryKey: ["motifs-de-tva-non-deductible", locale],
    queryFn: () => office().office.motifsDeTvaNonDeductible(locale),
    enabled: codesDeTaxe.data?.some((c) => c.motifRequis) ?? false,
  });
  const lettrees = useQuery({
    queryKey: ["banque-ecritures-lettrees", ...passe.lettrees],
    queryFn: () => office().office.ecrituresByIds([...passe.lettrees]),
    enabled: passe.lettrees.length > 0,
  });

  const mariee = ecriture && saSaisie ? tvaInscriteAvec(ecriture, nature) : null;
  // La TVA d'une commission s'ouvre sur la commission : les deux s'inscrivent ensemble.
  const ligneDeLEcriture = (saSaisie && ecriture && contexte.lignes.get(ecriture.ligneId)) || ligne;
  const nomDuChoix = (code: string) => {
    const c = motifs.get(code);
    return c ? `${c.famille.libelle} › ${c.libelle}` : code;
  };
  const choisir = (code: string) => {
    if (axeOuvert === "operation") setOperationDite(code);
    else setNatureDite(code);
    setAxeOuvert(null);
  };
  const reglerLesFactures = (reglements: ReglementAInscrire[]) =>
    onFaire([ligne.id], () =>
      office().banque.reglerLesFactures({ ligneId: ligne.id, operation, corrige, reglements }),
    );

  const bouton = (texte: string, onClick: () => void, plein = false, inactif = false) => (
    <button
      type="button"
      className="cb-bouton"
      data-plein={plein ? "" : undefined}
      disabled={enCours || inactif}
      onClick={onClick}
    >
      {texte}
    </button>
  );
  const pasCa = bouton(t("cab.banque.pas_ca"), () => setEcartee(true));
  const autreGeste = corrige
    ? bouton(t("common.cancel"), () => {
        setCorrige(false);
        setNatureDite(null);
        setOperationDite(null);
      })
    : bouton(t("cab.banque.ignore"), () => setMise({ motifId: "", note: "" }));
  const chargement = (
    <p role="status" className="cb-fen-note">
      {t("common.loading")}
    </p>
  );

  const rapprocher = (ecritureId: string, note: string | null) =>
    onFaire([ligne.id], () =>
      office().banque.lettrer({ ligneId: ligne.id, ecritureId, ...(note ? { note } : {}) }),
    );
  const reponseALire = () => {
    if (reponse?.type === "livre") {
      const { paire } = reponse;
      const auJournal = contexte.ecritures.get(paire.book_id);
      return (
        <>
          <p className="cb-fam-question">{t("cab.banque.deja.question")}</p>
          {auJournal ? (
            <RapprocherDeLEcriture
              ligne={ligne}
              ecriture={auJournal}
              paire={paire}
              decimales={decimales}
              enCours={enCours || contexte.packVersionId === null}
              autreGeste={pasCa}
              onRapprocher={(note) => rapprocher(auJournal.id, note)}
            />
          ) : (
            <div className="cb-saisie-pied">{pasCa}</div>
          )}
        </>
      );
    }
    if (reponse?.type !== "facture") return null;
    const { facture, reglements } = reponse;
    const gestes = (
      <>
        {pasCa}
        <OuvrirLaFacture facture={facture} />
      </>
    );
    return (
      <>
        <p className="cb-fam-question">{ceQueLaLigneRegle(facture, locale, t)}</p>
        {reglements.length > 0 ? (
          <ReglementsDeLaLigne
            ligne={ligne}
            factures={[facture]}
            operation={operation}
            decimales={decimales}
            corrige={false}
            enCours={enCours}
            autreGeste={gestes}
            onValider={reglerLesFactures}
          />
        ) : (
          <div className="cb-saisie-pied">{gestes}</div>
        )}
      </>
    );
  };

  const inscrite = [...passe.inscrites]
    .reverse()
    .find((e) => passe.lettrees.includes(e.ecritureId));

  const saisie = () => {
    if (seRelit && relue.isPending) return chargement;
    if (seRelit && relue.isError) return <div className="cb-saisie-pied">{autreGeste}</div>;
    if (!ecriture)
      return (
        <>
          <p className="cb-fen-note">{t("refus.banque.ecriture_impossible")}</p>
          <div className="cb-saisie-pied">{autreGeste}</div>
        </>
      );
    if (axeOuvert || !nature) {
      const axe = axeOuvert ?? "motif";
      return (
        <>
          {nature ? null : <p className="cb-fam-question">{t(`cab.banque.pourquoi.${sens}`)}</p>}
          <ChoixDeFamille
            key={axe}
            axe={axe}
            familles={contexte.familles}
            sens={sens}
            choisi={axe === "motif" ? (nature?.code ?? null) : operation}
            onChoisir={choisir}
          />
          <div className="cb-saisie-pied">
            {nature ? bouton(t("common.retour"), () => setAxeOuvert(null)) : autreGeste}
          </div>
        </>
      );
    }
    // Une facture ouverte que cette charge doublerait se montre, quelle que soit la famille.
    const aCocher =
      motif?.regleFactures || (!corrige && vue.factures.length > 0)
        ? facturesACocher(ligne, contexte.factures, devise, decimales, vue.factures)
        : [];
    const modifiee =
      (natureDite !== null && natureDite !== vue.ecriture?.nature?.code) || operationDite !== null;
    const grille = (
      <EcritureDUneLigne
        key={`${ecriture.ligneId}|${nature.code}|${corrige}`}
        ecriture={ecriture}
        nature={nature}
        montantDeLaLigne={sansSigne(ligneDeLEcriture.montant)}
        plan={plan.data ?? []}
        codesDeTaxe={codesDeTaxe.data ?? []}
        motifsDeTva={motifsDeTva.data ?? []}
        modifiee={modifiee}
        corrige={corrige}
        enCours={enCours}
        autreGeste={autreGeste}
        doubleUneFacture={(comptes) =>
          // Corriger un règlement rouvre sa facture : elle porte peut-être cette charge.
          (corrige && !!inscrite && !!motifs.get(inscrite.nature)?.regleFactures) ||
          facturesQueLaLigneRegle(ligneDeLEcriture, comptes, contexte.factures).length > 0
        }
        onValider={(lignes, retenir, sansFacture) =>
          onFaire([ecriture.ligneId, ...(mariee ? [mariee.ligneId] : [])], () =>
            office().banque[corrige ? "corrigerLaLigne" : "inscrireLaLigne"]({
              ligneId: ecriture.ligneId,
              nature: nature.code,
              operation,
              lignes,
              retenir,
              sansFacture,
            }),
          )
        }
      />
    );
    return (
      <>
        <CasesDeLaLigne
          motif={motif}
          operation={operation ? operations.get(operation) : undefined}
          onChoisir={setAxeOuvert}
        />
        {!corrige && vue.factures.length > 0 ? (
          <p className="cb-fen-note">{t("cab.banque.factures.deja")}</p>
        ) : null}
        {aCocher.length > 0 ? (
          <FacturesACocher
            factures={aCocher}
            ligne={ligne}
            operation={operation}
            decimales={decimales}
            enCours={enCours}
            corrige={corrige}
            onValider={reglerLesFactures}
            autreGeste={autreGeste}
            sansFacture={grille}
          />
        ) : (
          grille
        )}
        {ecriture.appris && ecriture.cle && !corrige ? (
          <div className="cb-fam-retenir">
            <span>
              <strong>{t("cab.banque.appris")}</strong>
              <small>
                {t("cab.banque.appris.le", {
                  jour: dateEnChiffres(ecriture.appris.slice(0, 10), locale),
                })}
              </small>
            </span>
            {bouton(t("cab.banque.oublier"), () =>
              onFaire([ligne.id], () =>
                office().banque.oublierLeChoix({
                  tenantId: contexte.tenantId,
                  sens,
                  cle: ecriture.cle!,
                }),
              ),
            )}
          </div>
        ) : null}
      </>
    );
  };

  /** Pourquoi la ligne est ignorée : le motif reste avec elle. */
  const miseDeCote = (choix: MotifChoisi) => (
    <>
      <p className="cb-fam-question">{t("cab.banque.ignorer.pourquoi")}</p>
      <ChoixDuMotif
        motifs={motifsPourIgnorer}
        choix={choix}
        noteRequise={t("refus.motif.note_requise")}
        onChoix={setMise}
      />
      <div className="cb-saisie-pied">
        {bouton(t("common.cancel"), () => setMise(null))}
        {bouton(
          t("cab.banque.ignore"),
          () =>
            onFaire([ligne.id], () =>
              office().banque.setLineStatus(ligne.id, "ignoree", {
                motifId: choix.motifId,
                note: choix.note.trim() || null,
              }),
            ),
          true,
          !motifComplet(motifsPourIgnorer, choix),
        )}
      </div>
    </>
  );
  /** Une ligne ouverte, et les écritures du journal qui la disent peut-être déjà. */
  const faceAuJournal = (suite: ReactNode) =>
    vue.auJournal.length === 0 ? (
      suite
    ) : (
      <EcrituresDuJournal
        ligne={ligne}
        paires={vue.auJournal}
        ecritures={contexte.ecritures}
        ouvertes={vue.doute !== null}
        decimales={decimales}
        enCours={enCours}
        autreGeste={autreGeste}
        onRapprocher={rapprocher}
      >
        {suite}
      </EcrituresDuJournal>
    );
  const terminee = () => (
    <>
      <div>
        <EtatDuLivre ton={ligne.status === "rapprochee" ? "ok" : "az"}>
          {t(`cab.banque.status.${ligne.status}`)}
        </EtatDuLivre>
      </div>
      {ligne.status === "ignoree" ? (
        <p className="cb-fen-note">
          {ligne.motifId
            ? t("cab.banque.ignoree.motif", {
                motif: [nomDuMotif(ligne.motifId), ligne.note].filter(Boolean).join(" · "),
              })
            : t("cab.banque.ignoree.sans_motif")}
        </p>
      ) : null}
      {inscrite ? (
        <CasesDeLaLigne
          motif={motifs.get(inscrite.nature)}
          operation={inscrite.operation ? operations.get(inscrite.operation) : undefined}
        />
      ) : null}
      {(lettrees.data ?? []).map((e) => (
        <div key={e.id} className="flex flex-col gap-2">
          <p className="cb-fen-rubrique">
            {e.pieceId ? (
              <Link
                to="/cabinet/piece/$pieceId"
                params={{ pieceId: e.pieceId }}
                className="underline decoration-dotted underline-offset-4"
                title={t("cab.banque.openpiece")}
              >
                {e.libelle}
              </Link>
            ) : (
              t("cab.banque.ecriture")
            )}
          </p>
          <LignesDeLEcriture
            lignes={e.lines.map((l) => ({
              account_code: l.accountCode,
              libelle: l.libelle,
              debit: l.debit,
              credit: l.credit,
            }))}
          />
        </div>
      ))}
      {passe.inscrites.some((e) => !e.vivante) ? (
        <>
          <p className="cb-fen-rubrique">{t("cab.banque.historique")}</p>
          <ul className="cb-fam-effets">
            {passe.inscrites.map((e) => (
              <li key={e.ecritureId}>
                {t(e.vivante ? "cab.banque.historique.inscrite" : "cab.banque.historique.annulee", {
                  famille: nomDuChoix(e.nature),
                })}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {delettrage ? (
        <>
          {/* Un règlement né de la ligne ne tient que par elle. */}
          {inscrite && motifs.get(inscrite.nature)?.regleFactures ? (
            <p className="cb-fen-note">{t("cab.banque.delettrer.reglement")}</p>
          ) : null}
          <ChoixDuMotif
            motifs={motifsDuDelettrage}
            choix={delettrage}
            noteRequise={t("cab.banque.note.requise")}
            onChoix={setDelettrage}
          />
        </>
      ) : null}
      <div className="cb-saisie-pied">
        {lectureSeule ? null : ligne.status === "ignoree" ? (
          bouton(
            t("cab.banque.remettre"),
            () => onFaire([ligne.id], () => office().banque.setLineStatus(ligne.id, "ouverte")),
            true,
          )
        ) : delettrage ? (
          <>
            {bouton(t("common.cancel"), () => setDelettrage(null))}
            {bouton(
              t("cab.banque.unmatch"),
              () =>
                onFaire([ligne.id], () =>
                  office().banque.delettrer({
                    ligneId: ligne.id,
                    motifId: delettrage.motifId,
                    note: delettrage.note.trim() || null,
                  }),
                ),
              true,
              !motifComplet(motifsDuDelettrage, delettrage),
            )}
          </>
        ) : passe.lettrees.length > 0 ? (
          <>
            {bouton(t("cab.banque.unmatch"), () => setDelettrage({ motifId: "", note: "" }))}
            {inscrite && ecriture
              ? bouton(t("cab.banque.corriger"), () => setCorrige(true), true)
              : null}
          </>
        ) : null}
      </div>
    </>
  );

  const horodatage = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
      new Date(iso),
    );

  return (
    <FenetreDuGeste
      large
      titre={ligneDeLEcriture.label}
      sousTitre={
        <span className="num">
          {[
            dateEnChiffres(ligneDeLEcriture.at, locale),
            ligneDeLEcriture.reference
              ? t("cab.banque.pair.ref", { ref: ligneDeLEcriture.reference })
              : null,
            `${montant(ligneDeLEcriture.montant, locale)} ${devise}`,
            mariee ? t("cab.banque.avec_tva", { montant: montant(mariee.montant, locale) }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      }
      onFermer={onFermer}
    >
      <div className="flex flex-col gap-4">
        <LectureEnEchec
          lectures={[
            relue,
            plan,
            codesDeTaxe,
            motifsDeTva,
            lettrees,
            ...(ouverte && !mise ? [] : lectures),
          ]}
          ou="components/malica/fenetre-d-une-ligne"
        />
        {mise
          ? miseDeCote(mise)
          : !ouverte
            ? corrige
              ? saisie()
              : terminee()
            : reponse?.type === "livre" && !ecartee
              ? reponseALire()
              : faceAuJournal(saSaisie ? saisie() : reponseALire())}
        {!saSaisie && passe.journal.length > 0 ? (
          <>
            <p className="cb-fen-rubrique">{t("cab.banque.journal")}</p>
            <ul className="cb-fen-liste">
              {passe.journal.map((j) => (
                <li key={j.id}>
                  <span className="min-w-0">
                    {[
                      t(`cab.banque.action.${j.action}`),
                      j.motifId ? nomDuMotif(j.motifId) : null,
                      j.note,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <span className="num">{horodatage(j.createdAt)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {erreur ? (
          <p role="alert" className="cb-fen-alerte">
            {erreur}
          </p>
        ) : null}
      </div>
    </FenetreDuGeste>
  );
}
