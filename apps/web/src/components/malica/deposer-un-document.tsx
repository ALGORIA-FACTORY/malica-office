/**
 * Déposer un document dans le dossier d'un client — la fenêtre de la maquette validée
 * (13 décembre 2026, Livres › Échéances › « Déposer la déclaration »).
 *
 * Le comptable choisit le client, l'échéance s'il y en a une, le type, le PDF et la
 * visibilité. Visible, le document rejoint le dossier du client et son dirigeant est prévenu ;
 * interne, il reste à l'équipe comptable. Déposé sur une échéance, celle-ci passe à « Déposée ».
 *
 * Une déclaration fiscale (maquette du 27 décembre 2026) a un seul type, celui de son échéance, et
 * la société la voit : la fenêtre ne demande que le PDF et les autres impôts qu'il couvre, cochés
 * d'avance, que la comptabilité décoche. La TVA y porte aussi ses montants (`montants-de-tva.tsx`) ;
 * déjà déposée, elle se rectifie. Rien n'est « Déposée » avant que le PDF soit enregistré.
 *
 * La pièce naît par la porte (`collab.deposerDocument`), puis ses octets suivent par la route
 * de dépôt, qui scelle leur empreinte. En « Écriture libre » sans justificatif externe (choix
 * « A » du 14 décembre 2026), le comptable écrit l'objet et Malica établit la note
 * justificative : la pièce naît du type que la base marque `etabli_par_malica`, et le serveur
 * compose et scelle sa page. Une clé par fenêtre : un second toucher, ou une reprise
 * après une coupure, rend le même dépôt.
 */
import type { Echeance } from "@malica/socle/ports/repositories";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";

import { CHAMP, ETIQUETTE } from "@/components/malica/dessin-de-fenetre";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import {
  MontantsDeLaDeclaration,
  PiecesDeLaDeclaration,
} from "@/components/malica/montants-de-tva";
import { useDossiers } from "@/hooks/use-dossiers";
import { useNomDeLaPeriode } from "@/hooks/use-nom-de-la-piece";
import { useI18n } from "@/i18n";
import { typesDeLaChemise, type Dossier } from "@/lib/dossiers";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { echeanceEtPeriode } from "@/lib/lisible";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import { useMontantsDeTva } from "@/hooks/use-montants-de-tva";

const OU = "components/malica/deposer-un-document";
const PDF = "application/pdf";

export function DeposerUnDocument({
  clients,
  echeances,
  clientId: clientInitial,
  echeanceId: echeanceInitiale = null,
  onFermer,
  onDepose,
  aSaisir = false,
  chemise,
}: {
  /**
   * « Écriture libre » (décision du 14 décembre 2026) : le justificatif d'abord. Un type
   * comptable, visible, hors échéance ; la pièce entre dans la file et sa revue s'ouvre.
   */
  aSaisir?: boolean;
  /**
   * « Écriture libre » depuis une chemise de la bibliothèque (maquette du 23 décembre 2026) : ses
   * seuls types, en pastilles ; la note justificative se propose dans le dossier qui la range.
   */
  chemise?: Pick<Dossier, "code" | "libelle" | "typeParDefaut">;
  /** Les dossiers où le comptable peut déposer ; un seul quand la fiche du client l'ouvre. */
  clients: ReadonlyArray<{ id: string; nom: string }>;
  /** Les échéances des dossiers : celles du client choisi, encore à faire, se proposent. */
  echeances: readonly Echeance[];
  clientId: string;
  echeanceId?: string | null;
  onFermer: () => void;
  onDepose: (pieceId: string) => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { types, typesDeDepot, typesASaisir, typeDeNote, parCode } = useDossiers();
  const typesProposes = aSaisir
    ? chemise
      ? typesDeLaChemise(chemise, typesASaisir)
      : typesASaisir
    : typesDeDepot;
  const noteProposee =
    aSaisir && typeDeNote && (!chemise || typeDeNote.dossier === chemise.code) ? typeDeNote : null;
  const ids = useId();
  const tentative = useRef({ empreinte: "", cle: "" });
  const [clientId, setClientId] = useState(clientInitial);
  const [echeanceId, setEcheanceId] = useState<string | null>(echeanceInitiale);
  const [type, setType] = useState("");
  const [fichier, setFichier] = useState<File | null>(null);
  const [visible, setVisible] = useState(true);
  /** « Écriture libre » sans justificatif externe : Malica établit la note. */
  const [parNote, setParNote] = useState(false);
  const [objet, setObjet] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  /** Les autres échéances du même formulaire que la comptabilité a décochées. */
  const [horsDuPdf, setHorsDuPdf] = useState<ReadonlySet<string>>(() => new Set());
  const nomDePeriode = useNomDeLaPeriode();

  const proposees = useMemo(
    () =>
      echeances.filter(
        (e) => e.tenantId === clientId && (e.status !== "fait" || e.id === echeanceInitiale),
      ),
    [echeances, clientId, echeanceInitiale],
  );
  const note = parNote ? noteProposee : null;
  // Une déclaration fiscale : son échéance donne le type.
  const choisie = aSaisir ? undefined : echeances.find((e) => e.id === echeanceId);
  const declaration = choisie?.documentType ? choisie : null;
  const memeFormulaire = declaration?.grille
    ? echeances.filter(
        (e) =>
          e.id !== declaration.id &&
          e.tenantId === declaration.tenantId &&
          e.period === declaration.period &&
          e.grille === declaration.grille &&
          e.status !== "fait",
      )
    : [];
  const tvaDuPdf = declaration
    ? [declaration, ...memeFormulaire.filter((e) => !horsDuPdf.has(e.id))].find((e) => e.estTva)
    : undefined;
  const tva = useMontantsDeTva(clientId, tvaDuPdf?.period ?? null);
  const rectificative = Boolean(tvaDuPdf && declaration?.status === "fait");
  /** Ouverte sur sa ligne : la société et la période sont déjà dites. */
  const surSaLigne = declaration !== null && declaration.id === echeanceInitiale;
  const typeChoisi =
    declaration?.documentType ?? note?.code ?? (type || typesProposes[0]?.code) ?? "";
  const dossier =
    parCode((note ?? types.find((d) => d.code === typeChoisi))?.dossier)?.libelle ?? "";
  const objetSuffit = objet.trim().length >= 3;
  const pdfRefuse = fichier !== null && fichier.type !== PDF;

  const deposer = useMutation({
    mutationFn: async () => {
      const contenu = {
        clientId,
        type: typeChoisi,
        visible: aSaisir || declaration !== null || visible,
        echeanceId: aSaisir ? null : echeanceId,
        ...(aSaisir ? { aSaisir: true } : {}),
        ...(memeFormulaire.length > 0
          ? { couvre: memeFormulaire.map((e) => e.id).filter((id) => !horsDuPdf.has(id)) }
          : {}),
        ...(tvaDuPdf ? { tva: tva.aEnvoyer } : {}),
      };
      // La même clé rend le même dépôt : dès qu'un choix ou un montant change, il en faut une autre.
      const empreinte = JSON.stringify(contenu);
      if (tentative.current.empreinte !== empreinte)
        tentative.current = { empreinte, cle: crypto.randomUUID() };
      const { pieceId } = await office().collab.deposerDocument({
        ...contenu,
        idempotencyKey: tentative.current.cle,
      });
      if (note) await office().capture.etablirLaNote(pieceId, objet.trim(), locale);
      else await office().capture.deposerOctets(pieceId, fichier!, PDF);
      return pieceId;
    },
    onMutate: () => setErreur(null),
    onSuccess: async (pieceId) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cab-echeances"] }),
        qc.invalidateQueries({ queryKey: ["tva-a-declarer"] }),
        qc.invalidateQueries({ queryKey: ["declarations-de-tva"] }),
        qc.invalidateQueries({ queryKey: ["documents-deposes", clientId] }),
        ...(aSaisir ? [qc.invalidateQueries({ queryKey: ["cab-queue"] })] : []),
      ]);
      onDepose(pieceId);
    },
    onError: (e) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const suite = note
    ? t("cab.depot.suite.note", { dossier })
    : aSaisir
      ? t("cab.depot.suite.libre")
      : !visible && !declaration
        ? t("cab.depot.suite.interne")
        : echeanceId
          ? t("cab.depot.suite.echeance", { dossier })
          : t("cab.depot.suite.visible", { dossier });

  return (
    <FenetreDuGeste
      titre={
        aSaisir
          ? t("cab.depot.titre.libre")
          : declaration
            ? t(rectificative ? "cab.tva.rectificative.titre" : "cab.depot.declaration.deposee")
            : echeanceInitiale
              ? t("cab.depot.titre.declaration")
              : t("cab.depot.titre")
      }
      {...(chemise
        ? {
            sousTitre: [clients.find((c) => c.id === clientId)?.nom, chemise.libelle]
              .filter(Boolean)
              .join(" · "),
          }
        : {
            lede: surSaLigne
              ? [
                  clients.find((c) => c.id === clientId)?.nom,
                  declaration.period && nomDePeriode(declaration.period),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : aSaisir
                ? t("cab.depot.lede.libre")
                : t("cab.depot.lede"),
          })}
      onFermer={onFermer}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          deposer.mutate();
        }}
        className={cn("grid gap-4", chemise && "cb-saisie-de-chemise")}
      >
        {clients.length > 1 && !surSaLigne ? (
          <label className="block">
            <span className={ETIQUETTE}>{t("cab.depot.client")}</span>
            <select
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                setEcheanceId(null);
              }}
              className={CHAMP}
            >
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nom}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {aSaisir || surSaLigne ? null : (
          <label className="block">
            <span className={ETIQUETTE}>{t("cab.depot.echeance")}</span>
            <select
              value={echeanceId ?? ""}
              onChange={(e) => {
                setEcheanceId(e.target.value || null);
                setHorsDuPdf(new Set());
              }}
              className={CHAMP}
            >
              <option value="">{t("cab.depot.echeance.aucune")}</option>
              {proposees.map((e) => (
                <option key={e.id} value={e.id}>
                  {echeanceEtPeriode(e.label, e.period)}
                </option>
              ))}
            </select>
          </label>
        )}
        {tva.calcul ? <PiecesDeLaDeclaration calcul={tva.calcul} /> : null}
        {noteProposee ? (
          <fieldset className="grid gap-2">
            <legend className={cn(ETIQUETTE, "mb-1")}>{t("cab.depot.justificatif")}</legend>
            {(
              [
                [false, t("cab.depot.justificatif.pdf")],
                [true, t("cab.depot.justificatif.note")],
              ] as const
            ).map(([valeur, libelle]) => (
              <label
                key={String(valeur)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2.5 border px-3 text-[13px]",
                  parNote === valeur ? "border-foreground bg-card" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name={`${ids}-justificatif`}
                  checked={parNote === valeur}
                  onChange={() => setParNote(valeur)}
                />
                {libelle}
              </label>
            ))}
          </fieldset>
        ) : null}
        {note ? (
          <div>
            <label htmlFor={`${ids}-objet`} className={ETIQUETTE}>
              {t("cab.depot.note.objet")}
            </label>
            <textarea
              id={`${ids}-objet`}
              value={objet}
              onChange={(e) => setObjet(e.target.value)}
              required
              minLength={3}
              maxLength={2000}
              rows={5}
              aria-describedby={`${ids}-objet-aide`}
              className={cn(CHAMP, "leading-relaxed")}
            />
            <p id={`${ids}-objet-aide`} className="mt-1 text-[12px] text-muted-foreground">
              {t("cab.depot.note.objet.aide")}
            </p>
          </div>
        ) : (
          <>
            {chemise ? (
              <fieldset>
                <legend className={cn(ETIQUETTE, "mb-2")}>{t("cab.depot.type")}</legend>
                <div className="cb-pastilles">
                  {typesProposes.map((d) => (
                    <label key={d.code}>
                      <input
                        type="radio"
                        name={`${ids}-type`}
                        checked={typeChoisi === d.code}
                        onChange={() => setType(d.code)}
                        className="sr-only"
                      />
                      {d.libelle}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : declaration ? null : (
              <label className="block">
                <span className={ETIQUETTE}>{t("cab.depot.type")}</span>
                <select
                  value={typeChoisi}
                  onChange={(e) => setType(e.target.value)}
                  required
                  className={CHAMP}
                >
                  {typesProposes.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.libelle}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div>
              <span className={ETIQUETTE} id={`${ids}-fichier`}>
                {chemise
                  ? t("cab.depot.justificatif")
                  : declaration
                    ? t("cab.depot.declaration.fichier")
                    : t("cab.depot.fichier")}
              </span>
              <label className="cb-depot-fichier mt-1 flex min-h-11 cursor-pointer items-center justify-between gap-3 border border-dashed border-border bg-card px-3 py-2 text-[13px] hover:border-foreground">
                <span className="min-w-0 truncate">
                  {fichier ? <bdi>{fichier.name}</bdi> : t("cab.depot.fichier.choisir")}
                </span>
                <span className="shrink-0 text-[11px] font-semibold underline underline-offset-4">
                  {fichier ? t("cab.depot.fichier.autre") : t("cab.depot.fichier.parcourir")}
                </span>
                <input
                  type="file"
                  accept={PDF}
                  aria-labelledby={`${ids}-fichier`}
                  className="sr-only"
                  onChange={(e) => setFichier(e.target.files?.[0] ?? null)}
                />
              </label>
              {pdfRefuse ? (
                <p role="alert" className="mt-1 text-[12px] text-signal-stop">
                  {t("cab.depot.fichier.pdf")}
                </p>
              ) : null}
            </div>
          </>
        )}
        {tvaDuPdf ? <MontantsDeLaDeclaration tva={tva} /> : null}
        {memeFormulaire.length > 0 ? (
          <div role="group" aria-labelledby={`${ids}-couvre`}>
            <span id={`${ids}-couvre`} className={ETIQUETTE}>
              {t("cab.depot.declaration.couvre")}
            </span>
            <div className="mt-2 flex flex-wrap gap-2">
              {memeFormulaire.map((e) => {
                const couverte = !horsDuPdf.has(e.id);
                return (
                  <button
                    key={e.id}
                    type="button"
                    className={cn("cb-bouton", !couverte && "text-muted-foreground")}
                    aria-pressed={couverte}
                    title={e.label}
                    onClick={() =>
                      setHorsDuPdf((avant) => {
                        const apres = new Set(avant);
                        if (!apres.delete(e.id)) apres.add(e.id);
                        return apres;
                      })
                    }
                  >
                    <Check className={cn("h-4 w-4", !couverte && "invisible")} aria-hidden />
                    {e.nomCourt ?? e.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        {aSaisir || declaration ? null : (
          <fieldset className="grid gap-2">
            <legend className={cn(ETIQUETTE, "mb-1")}>{t("cab.depot.visibilite")}</legend>
            {(
              [
                [true, t("cab.depot.visible")],
                [false, t("cab.depot.interne")],
              ] as const
            ).map(([valeur, libelle]) => (
              <label
                key={String(valeur)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2.5 border px-3 text-[13px]",
                  visible === valeur ? "border-foreground bg-card" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name={`${ids}-visibilite`}
                  checked={visible === valeur}
                  onChange={() => setVisible(valeur)}
                />
                {libelle}
              </label>
            ))}
          </fieldset>
        )}
        {chemise && !note ? null : (
          <p role="status" className="text-[12.5px] leading-relaxed text-muted-foreground">
            {suite}
          </p>
        )}
        {erreur ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {erreur}
          </p>
        ) : null}
        <div className={chemise ? "cb-saisie-pied" : "contents"}>
          {chemise ? (
            <button type="button" onClick={onFermer} className="cb-panneau-bouton">
              {t("common.cancel")}
            </button>
          ) : null}
          <button
            type="submit"
            disabled={
              (note ? !objetSuffit : !fichier || pdfRefuse) ||
              !typeChoisi ||
              (tvaDuPdf !== undefined && tva.aEnvoyer === null) ||
              deposer.isPending
            }
            {...(chemise ? { "data-plein": "" } : {})}
            className={
              chemise
                ? "cb-panneau-bouton"
                : "min-h-[48px] border border-foreground bg-foreground text-[14px] font-semibold text-background hover:bg-background hover:text-foreground disabled:opacity-50"
            }
          >
            {deposer.isPending
              ? t("common.loading")
              : note
                ? t("cab.depot.etablir.note")
                : aSaisir
                  ? t("cab.depot.deposer.libre")
                  : declaration
                    ? t(
                        rectificative
                          ? "cab.tva.rectificative.deposee"
                          : "cab.depot.declaration.deposee",
                      )
                    : t("cab.depot.deposer")}
          </button>
        </div>
      </form>
    </FenetreDuGeste>
  );
}
