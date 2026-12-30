/**
 * « Qu'est-ce que c'est ? » — la question posée avant la lecture.
 *
 * ================================================================= POURQUOI
 *
 * Demandé quatre fois depuis le 10 octobre 2026 : « après le scan un écran
 * apparaît pour que l'utilisateur choisisse autre document, achat ou vente,
 * extrait bancaire, gouvernance. Et après le choix Malica lit le document sur
 * cette base. »
 *
 * Jusqu'ici la lecture partait en aveugle sur une invite de facture : un
 * extrait bancaire était lu comme une facture ratée plutôt que reconnu comme
 * un relevé, et un procès-verbal appelait un modèle de vision pour rien.
 *
 * ====================================================== CE QUI LA REND SUPPORTABLE
 *
 * Une question de plus est une occasion d'abandonner. Trois choses la
 * rendent légère :
 *
 *   — la liste vient du RÉFÉRENTIEL : les sept dossiers (`ref.dossiers`),
 *     ceux de l'accueil, pas les vingt-trois types du pack ;
 *   — les libellés sont des phrases, pas une nomenclature. « Une facture que
 *     j'ai reçue », pas « facture_achat » ;
 *   — on peut passer. « Je ne sais pas » renvoie une pièce sans type, lue
 *     comme avant — c'est moins bien, et c'est mieux que d'abandonner.
 *
 * ================================================== ET CE N'EST PAS UNE PREUVE
 *
 * La pièce naît « a_confirmer » : la personne a DÉCLARÉ, rien n'est vérifié.
 * Si le matricule du dossier dit le contraire, c'est la comparaison qui
 * gagne — une déclaration est une intention.
 */
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { usePiegeDeFocus } from "@/hooks/use-superposition";

import { useDossiers } from "@/hooks/use-dossiers";
import { useI18n } from "@/i18n";
import { choixPrecisDuDossier, dossierDeLaPiece, typePourLeDossier } from "@/lib/dossiers";
import { titreDeLaGrille } from "@/lib/ecran-de-la-famille";

const OU = "components/malica/question-du-type";

/**
 * Le côté d'un type précis choisi sous une porte : un type rangé des deux côtés
 * (un avoir, un bon de livraison) dit une vente sous le dossier de ses ventes,
 * un achat sous l'autre ; un type d'un seul côté n'en dit aucun.
 */
function sensSousLaPorte(
  porte: string,
  type: { dossier: string; dossierSiVente: string | null },
): "facture_achat" | "facture_vente" | undefined {
  if (type.dossierSiVente === null) return undefined;
  return porte === type.dossierSiVente ? "facture_vente" : "facture_achat";
}

/**
 * ============================================ UNE QUESTION POUR TOUT LE LOT
 *
 * 11 octobre 2026, avec l'arrivée des PDF par lots : dix documents ne font
 * pas dix questions. Un lot est presque toujours d'une seule nature — un mois
 * d'achats, un carnet de ventes — et dix questions d'affilée sont dix
 * occasions d'abandonner, la dixième recevant une réponse au hasard.
 *
 * Chaque pièce reste retypable ensuite, sur son écran.
 */
/**
 * La même feuille sert APRÈS la lecture, pour corriger le type (23 octobre
 * 2026) : une seule liste, un seul dessin. `actuel` marque le type de la
 * pièce ; le bouton du bas devient « Annuler » — corriger n'a pas de « je ne
 * sais pas ».
 */
type Sortie =
  { mode: "capture"; onPasser: () => void } | { mode: "correction"; onAnnuler: () => void };

export function QuestionDuType({
  documents,
  onRepondre,
  actuel = null,
  sensAuCabinet = false,
  avis = null,
  erreur = null,
  ...sortie
}: {
  documents: readonly string[];
  /**
   * Le TYPE à écrire : le dossier choisi le donne (`lib/dossiers.ts`). Un sous-type
   * choisi derrière une porte vient avec son CÔTÉ : « Ventes → Avoir »
   * est un avoir sur vente, « Achats → Avoir » un avoir sur achat (22 novembre 2026).
   */
  onRepondre: (
    code: string,
    sens?: "facture_achat" | "facture_vente",
    /** Le type PRÉCIS (une grille : un chèque, une vignette) ; le type `code` le range. */
    grille?: string,
  ) => void;
  /**
   * La pièce corrigée : son type et le sens lu, pour marquer son dossier ; la grille de son écran,
   * pour marquer son type précis.
   */
  actuel?: {
    typeDeDocument: string | null;
    kind: "facture_achat" | "facture_vente" | null;
    grille?: string | null;
  } | null;
  /**
   * Le cabinet tient les livres du dossier : en correction, un dossier dont le
   * type porte une écriture — un achat, une vente — n'est pas proposé. Le sens
   * se tranche au cabinet, jamais à la PME (29 octobre 2026) ; la base le
   * refuse de toute façon (`refus.sens.reserve_au_cabinet`).
   */
  sensAuCabinet?: boolean;
  /**
   * Un avis sur la photo, avant l'envoi (une photo importée floue, sombre, de biais) : il se
   * lit au-dessus des dossiers ; il n'empêche rien.
   */
  avis?: string | null;
  /** Le refus de la réponse donnée : il se lit ici, la feuille cache la page. */
  erreur?: string | null;
} & Sortie) {
  const { t, locale } = useI18n();
  /*
   * La feuille recouvre l'ecran : sans ce piege, on tabule dans la page qu'on
   * ne voit plus. Elle n'est PAS sur la pile des superpositions — elle se
   * ferme en repondant, et brancher `Echap` dessus enverrait les pieces sans
   * type, ce qui est une decision de produit. D'ou le focus seul.
   */
  const feuille = useRef<HTMLDivElement | null>(null);
  // Aucune réponse n'est proposée d'avance : le focus entre sur la feuille, pas sur « Achats ».
  usePiegeDeFocus(true, feuille, "panneau");
  /** Le dossier ouvert sur ses types précis (planche 3), à la capture comme en correction. */
  const [porte, setPorte] = useState<string | null>(null);
  const enCorrection = sortie.mode === "correction";
  // À la capture, les types précis prennent la place des dossiers : le focus suit, à l'aller
  // (le retour) comme au retour (le dossier quitté).
  const retour = useRef<HTMLButtonElement | null>(null);
  const quitte = useRef<string | null>(null);
  useEffect(() => {
    if (enCorrection) return;
    if (porte) {
      quitte.current = porte;
      retour.current?.focus();
    } else if (quitte.current) {
      feuille.current
        ?.querySelector<HTMLButtonElement>(`[data-dossier="${quitte.current}"]`)
        ?.focus();
      quitte.current = null;
    }
  }, [porte, enCorrection]);
  /*
   * SEPT DOSSIERS, PAS DES TYPES (25 octobre 2026, maquette validée) : les
   * mêmes noms et les mêmes teintes que l'accueil. Le dossier choisi écrit
   * son type par défaut ; la lecture précise ensuite. En correction, choisir
   * le dossier où la pièce est déjà garde son type précis.
   */
  const { dossiers, types, grilles, inconnu, lectures } = useDossiers();
  const dossierActuel = actuel ? dossierDeLaPiece(actuel, types, inconnu?.code ?? null) : null;
  /*
   * LE SECOND NIVEAU vient du référentiel (9 décembre 2026) :
   * un dossier qui range plus d'un type précis s'ouvre sur eux — facture, avoir,
   * bon de livraison sous Achats ; PV d'AGE, statuts, contrat sous Gouvernance… Un type que
   * plusieurs grilles lisent s'ouvre sur elles : chèque, virement, déclaration en douane…, nommées
   * comme leur écran et rangées dans l'ordre de la langue.
   *
   * Il se propose aussi À LA CAPTURE (24 décembre 2026) : « Achats » et « Ventes » disent
   * facture, avoir, bon de livraison ou bon de commande avant la lecture. Là, les types seuls :
   * la grille se trouve à la lecture, et la choisir ici l'imposerait à un titre imprimé.
   */
  const nomDuChoix = (x: { type: { libelle: string }; grille: string | null }) =>
    x.grille ? t(titreDeLaGrille(x.grille)) : x.type.libelle;
  const precis = (code: string) => {
    const d = dossiers.find((x) => x.code === code);
    const liste = d
      ? choixPrecisDuDossier(d, types, enCorrection ? grilles : []).sort((a, b) =>
          a.grille && b.grille && a.type.code === b.type.code
            ? nomDuChoix(a).localeCompare(nomDuChoix(b), locale)
            : 0,
        )
      : [];
    return liste.length > 1 ? liste : null;
  };
  // Le dossier où la pièce est déjà reste proposé : le choisir ne change rien.
  const proposes = dossiers.filter(
    (d) =>
      !sensAuCabinet ||
      d.code === dossierActuel ||
      !types.find((x) => x.code === typePourLeDossier(d, actuel, types))?.porteEcriture,
  );

  const dossierOuvert = dossiers.find((d) => d.code === porte) ?? null;
  const typesOuverts = porte ? precis(porte) : null;
  const aLaCapture = !enCorrection && dossierOuvert && typesOuverts;
  const pourQuoi =
    documents.length === 1 ? documents[0] : t("pme.type.lot", { count: documents.length });

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-voile">
      <div
        ref={feuille}
        role="dialog"
        aria-modal="true"
        aria-label={t("pme.type.titre")}
        className="mx-auto max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-[28px] border-t border-border bg-background px-[18px] pb-safe pt-3 outline-none"
      >
        <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-border" />
        {aLaCapture ? (
          <div className="flex items-center gap-3">
            <button
              ref={retour}
              type="button"
              aria-label={t("common.retour")}
              onClick={() => setPorte(null)}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card hover:bg-accent"
            >
              <ChevronLeft aria-hidden className="h-5 w-5 rtl:rotate-180" />
            </button>
            <p className="text-[26px] font-extrabold leading-[1.15] tracking-[-0.03em]">
              {dossierOuvert.libelle}
            </p>
          </div>
        ) : (
          <p className="text-[26px] font-extrabold leading-[1.15] tracking-[-0.03em]">
            {t("pme.type.titre")}
          </p>
        )}
        {/*
         * Un seul document : son nom. Plusieurs : leur nombre — dix noms de
         * fichiers empilés ne renseignent sur rien et poussent les tuiles sous
         * l'écran.
         */}
        <p className="mt-1 truncate text-[14px] text-text-2">{pourQuoi}</p>
        {avis ? (
          <p
            role="status"
            className="mt-3 rounded-[14px] border border-border bg-card p-3 text-[13.5px] leading-[1.5] text-text-2"
          >
            {avis}
          </p>
        ) : null}

        {erreur ? (
          <p
            role="alert"
            className="mt-3 rounded-[14px] border border-border bg-card p-3 text-[13.5px] leading-[1.5]"
          >
            {erreur}
          </p>
        ) : null}
        <LectureEnEchec lectures={lectures} ou={OU} surface="societe" />

        {aLaCapture ? (
          <div className="mb-4 mt-5 flex flex-wrap gap-2.5">
            {typesOuverts.map(({ type }) => (
              <button
                key={type.code}
                type="button"
                onClick={() => onRepondre(type.code, sensSousLaPorte(dossierOuvert.code, type))}
                className="min-h-12 rounded-full border border-border bg-card px-[18px] text-start text-[15px] font-semibold hover:bg-accent"
              >
                {type.libelle}
              </button>
            ))}
            {/* Le dossier est su, pas le type : son type par défaut, comme en un toucher. */}
            <button
              type="button"
              onClick={() => onRepondre(typePourLeDossier(dossierOuvert, actuel, types))}
              className="min-h-12 rounded-full border border-dashed border-line-strong px-[18px] text-start text-[15px] font-semibold text-text-2 hover:bg-accent"
            >
              {t("pme.type.passer")}
            </button>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {proposes.map((d) => (
              <button
                key={d.code}
                type="button"
                data-teinte={d.teinte}
                data-dossier={d.code}
                // La porte touchée s'encadre aussitôt ; fermée, le dossier de la pièce.
                aria-pressed={
                  sortie.mode === "correction" ? d.code === (porte ?? dossierActuel) : undefined
                }
                aria-expanded={precis(d.code) && enCorrection ? porte === d.code : undefined}
                onClick={() =>
                  // Planche 3 : un dossier qui range plusieurs types s'ouvre sur eux ; un
                  // dossier d'un seul type répond d'un toucher.
                  precis(d.code)
                    ? setPorte((p) => (p === d.code ? null : d.code))
                    : onRepondre(typePourLeDossier(d, actuel, types))
                }
                className={`tuile-dossier relative flex flex-col items-start justify-between gap-3 overflow-hidden rounded-[18px] p-3.5 text-start font-extrabold leading-tight ${
                  precis(d.code) ? "porte min-h-[116px] text-[19px]" : "min-h-[96px] text-[16px]"
                }`}
              >
                <span aria-hidden className="ini">
                  {d.libelle.slice(0, 1)}
                </span>
                {/* Un exemple de ce qu'il range : le nom de son type par défaut. */}
                <span className="ex" aria-hidden="true">
                  {types.find((x) => x.code === d.typeParDefaut)?.libelle}
                </span>
                <span className="nom">{d.libelle}</span>
              </button>
            ))}
            {/*
             * Passer n'est pas un échec, et ce choix ne se cache pas : le fichier
             * est déjà pris, et une question qui bloque ferait perdre une photo à
             * chaque hésitation. La pièce part sans type et se lit comme avant.
             */}
            {sortie.mode === "capture" ? (
              <button
                type="button"
                onClick={sortie.onPasser}
                className="flex min-h-[104px] flex-col items-start justify-between gap-3 rounded-[18px] border border-dashed border-line-strong p-3.5 text-start text-[15px] font-bold leading-tight hover:bg-accent"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-7 w-7 text-muted-foreground"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9.5 9.5a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.8.7-.8 1.3v.3M12 17v.2" />
                </svg>
                {t("pme.type.passer")}
              </button>
            ) : null}
          </div>
        )}

        {/*
         * LE SECOND NIVEAU en correction (planche 3) : sous le dossier touché, qui
         * reste à l'écran. Ses choix viennent du référentiel (`choixPrecisDuDossier`).
         */}
        {sortie.mode === "correction" && porte && precis(porte) ? (
          <div className="mt-3 rounded-[18px] border border-border bg-card p-3.5">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">
              {t("pme.type.plutot", {
                porte: dossiers.find((d) => d.code === porte)?.libelle ?? "",
              })}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {precis(porte)!
                // Le cabinet tient les livres : une facture (un type qui porte une
                // écriture) ne se choisit pas ici ; un avoir, oui — son côté part au
                // cabinet comme une proposition « à confirmer » (22 novembre 2026).
                .filter(
                  (x) =>
                    !sensAuCabinet ||
                    !x.type.porteEcriture ||
                    x.type.code === actuel?.typeDeDocument,
                )
                .map((x) => (
                  <button
                    key={x.grille ?? x.type.code}
                    type="button"
                    aria-pressed={
                      x.grille
                        ? actuel?.grille === x.grille
                        : actuel?.typeDeDocument === x.type.code && porte === dossierActuel
                    }
                    onClick={() =>
                      x.grille
                        ? onRepondre(x.type.code, sensSousLaPorte(porte, x.type), x.grille)
                        : onRepondre(x.type.code, sensSousLaPorte(porte, x.type))
                    }
                    className="h-9 rounded-full border border-border bg-background px-3.5 text-[13.5px] font-semibold aria-pressed:border-[var(--acc)] aria-pressed:bg-[var(--acc)] aria-pressed:text-[var(--on-acc)]"
                  >
                    {nomDuChoix(x)}
                  </button>
                ))}
            </div>
          </div>
        ) : null}

        {sortie.mode === "correction" ? (
          <button
            type="button"
            onClick={sortie.onAnnuler}
            className="mt-3 h-[46px] w-full text-[14px] font-medium text-text-2 underline underline-offset-4"
          >
            {t("common.cancel")}
          </button>
        ) : (
          <p className="mb-3 mt-3 text-center text-[13px] text-muted-foreground">
            {t("pme.type.corrigeable")}
          </p>
        )}
      </div>
    </div>
  );
}
