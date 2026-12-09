/**
 * La note de la pièce — quelques mots facultatifs de la personne, posés AVANT le geste du circuit
 * (décision du dirigeant, 9 décembre 2026). Repliée, une ligne « ＋ Note » ; ouverte, un champ et
 * le bouton qui enregistre (la roue, puis la coche — jamais « Enregistré. »). Après le geste
 * (transmise, gardée) ou figée par la base, elle se lit sans se changer, au-dessus de la carte du
 * résultat.
 *
 * Elle suit la pièce : la base ne la rend qu'à qui lit la pièce, la fige dès la transmission, la
 * borne par le réglage de la Tour (`longueurMax`, jamais un nombre du code). Aucun modèle ne la
 * lit ; aucune dictée, aucune suggestion ici.
 */
import { useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import type { GestesDeLaPiece } from "@/components/malica/gestes-de-la-piece";
import { IconeDuPlus } from "@/components/malica/icone-du-plus";
import { useNoteDeLaPiece } from "@/hooks/use-note-de-la-piece";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";

const OU = "components/malica/note-de-la-piece";

export function NoteDeLaPiece({ g }: { g: GestesDeLaPiece }) {
  const { t } = useI18n();
  const { note, ecrire, retenirLeBrouillon } = useNoteDeLaPiece(g.pieceId);
  const [ouverte, setOuverte] = useState(false);
  const [brouillon, setBrouillon] = useState<string | null>(null);
  const n = note.data;
  if (!n) return null;

  // Après le geste, la note se lit : transmise (la base la fige), ou gardée (la décision est prise).
  const apresLeGeste = !n.modifiable || g.faits?.vis === "partage" || g.statut?.statut === "gardee";
  if (apresLeGeste)
    return n.texte ? (
      <div className="f-carte f-note-bloc f-note-piece" data-lecture-seule>
        <span className="lb">{t("pme.note.titre")}</span>
        <p dir="auto">
          <bdi>{n.texte}</bdi>
        </p>
      </div>
    ) : null;

  if (!ouverte && !n.texte)
    return (
      <div className="f-carte f-note-bloc">
        <button
          type="button"
          className="f-ligne f-note-ajout"
          aria-label={t("pme.note.ajouter")}
          aria-expanded={false}
          onClick={() => setOuverte(true)}
        >
          <IconeDuPlus />
          <span className="lb-a">{t("pme.note.titre")}</span>
        </button>
      </div>
    );

  const valeur = brouillon ?? n.texte ?? "";
  const inchange = valeur.trim() === (n.texte ?? "");
  return (
    <div className="f-carte f-note-bloc f-note-piece">
      <label className="lb" htmlFor={`note-${g.pieceId}`}>
        {t("pme.note.titre")}
      </label>
      <textarea
        id={`note-${g.pieceId}`}
        dir="auto"
        rows={2}
        maxLength={n.longueurMax}
        value={valeur}
        placeholder={t("pme.note.placeholder")}
        onChange={(e) => {
          setBrouillon(e.target.value);
          retenirLeBrouillon(e.target.value);
        }}
      />
      <div className="f-note-pied">
        <span className="f-note-compte" aria-live="polite">
          <bdi>{`${valeur.length} / ${n.longueurMax}`}</bdi>
        </span>
        <BoutonDEnregistrement
          libelle={t("pme.note.enregistrer")}
          libelleEnCours={t("pme.enregistrement.enCours")}
          fait={t("pme.note.enregistree")}
          enCours={ecrire.isPending}
          faitLe={ecrire.isSuccess ? ecrire.submittedAt : 0}
          inchange={inchange}
          incomplet={valeur.length > n.longueurMax}
          classe="f-bouton"
          onClick={() =>
            ecrire.mutate(valeur, {
              onSuccess: () => {
                setBrouillon(null);
                retenirLeBrouillon(null);
              },
            })
          }
        />
      </div>
      {ecrire.isError ? (
        <p className="f-note am" role="alert">
          {texteDeLErreur(ecrire.error, OU, t("common.error"))}
        </p>
      ) : null}
    </div>
  );
}
