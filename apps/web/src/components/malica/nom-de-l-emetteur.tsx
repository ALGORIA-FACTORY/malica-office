/**
 * Le nom de l'émetteur, corrigé à la main.
 *
 * ================================================================= POURQUOI
 *
 * Recette du 2 novembre 2026, facture MyTek : la lecture a pris le logo
 * stylisé, lu « MITEK », pour le nom de l'émetteur. Le dirigeant voyait
 * « MITEK » en titre de sa pièce et n'avait aucun crayon pour le corriger.
 * Décision du 3 novembre : « on doit accepter la correction et on met le
 * petit crayon devant le nom ».
 *
 * La saisie monte en feuille du bas (8 décembre 2026, comme le crayon des
 * montants) : le bouton qui enregistre passe en Azure pendant l'envoi, se
 * resserre en coche, puis la feuille se ferme et la fiche ramène le nom
 * corrigé. Ce qui s'enregistre est une précision (R7) ; la lecture d'origine
 * reste telle qu'elle a été faite, et la base borne la saisie.
 */
import { useRef, useState, type ReactNode } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";

/** La borne de la base (`capture_precision_persist`) : la saisie s'y arrête. */
const LONGUEUR_MAX = 200;

/** Les blancs resserrés, comme la base les range. */
function nomSaisi(v: string): string {
  return v.replace(/\s+/g, " ").trim();
}

export function NomDeLEmetteur({
  actuel,
  aConfirmer = false,
  zone = null,
  enCours,
  faitLe,
  erreur,
  onEnregistrer,
  onFermer,
  onTermine,
}: {
  actuel: string;
  /**
   * Personne n'a encore dit ce nom : le laisser tel qu'il a été lu, c'est « C'est juste »
   * (9 décembre 2026), et cela s'inscrit. Faux une fois le nom dit : le redire n'écrit rien.
   */
  aConfirmer?: boolean;
  /** La zone de la photo où le nom a été lu (`ZoneDeLaPhoto`), comme pour les montants. */
  zone?: ReactNode;
  enCours: boolean;
  /** L'instant de l'écriture réussie (`submittedAt`), 0 sinon : la coche du bouton. */
  faitLe: number;
  /** Le refus, dit dans la langue de la personne. */
  erreur: string | null;
  onEnregistrer: (nom: string) => void;
  onFermer: () => void;
  /** La coche a fini : la feuille se ferme, l'écran montre le nom corrigé. */
  onTermine: () => void;
}) {
  const { t } = useI18n();
  const feuille = useRef<HTMLDivElement | null>(null);
  useSuperposition(true, onFermer, feuille);
  const [valeur, setValeur] = useState(actuel);
  const nom = nomSaisi(valeur);
  const fait = faitLe > 0;
  const inchange = nom === nomSaisi(actuel);
  /** Ce qui est parti : la lecture confirmée, ou un nom corrigé. */
  const [envoiConfirme, setEnvoiConfirme] = useState(false);
  return (
    <FeuilleDuBas
      titre={t("pme.piece.nom.modifier")}
      onFermer={onFermer}
      feuilleRef={feuille}
      disposition="flex flex-col gap-3.5 overflow-y-auto"
    >
      {zone}
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (nom && !fait && (!inchange || aConfirmer)) {
            setEnvoiConfirme(inchange);
            onEnregistrer(nom);
          }
        }}
      >
        <label htmlFor="nom-de-l-emetteur" className="text-[12px] font-semibold text-text-2">
          {t("pme.piece.nom.label")}
        </label>
        <input
          id="nom-de-l-emetteur"
          type="text"
          // Le nom s'écrit tel qu'imprimé : pas de correcteur ni de majuscule imposée.
          autoComplete="organization"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={LONGUEUR_MAX}
          value={valeur}
          disabled={enCours || fait}
          autoFocus
          onChange={(e) => setValeur(e.target.value)}
          aria-describedby="nom-de-l-emetteur-aide"
          className="min-h-[48px] rounded-xl border border-border bg-background px-3 text-[17px] font-semibold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-foreground"
        />
        {/* Moins de texte à l'écran (9 décembre 2026) : l'aide reste lue par le lecteur d'écran. */}
        <p id="nom-de-l-emetteur-aide" className="sr-only">
          {t("pme.piece.nom.aide")}
        </p>
        {erreur ? (
          <p
            role="alert"
            className="border-s-4 border-signal-stop ps-2 text-[12.5px] leading-[1.45]"
          >
            {erreur}
          </p>
        ) : null}
        <BoutonDEnregistrement
          libelle={inchange && aConfirmer ? t("pme.crayon.cestJuste") : t("pme.crayon.enregistrer")}
          libelleEnCours={t("pme.enregistrement.enCours")}
          fait={envoiConfirme ? t("pme.champ.confirme.vous") : t("pme.retour.nom")}
          enCours={enCours}
          faitLe={faitLe}
          inchange={!fait && inchange && !aConfirmer}
          incomplet={!fait && !nom}
          classe="min-h-[48px] w-full rounded-full bg-foreground px-4 text-[14.5px] font-semibold text-background disabled:opacity-40"
          auRepos={onTermine}
        />
        {fait ? null : (
          <button
            type="button"
            onClick={onFermer}
            disabled={enCours}
            className="min-h-[44px] text-[13.5px] font-semibold"
          >
            {t("common.cancel")}
          </button>
        )}
      </form>
    </FeuilleDuBas>
  );
}
