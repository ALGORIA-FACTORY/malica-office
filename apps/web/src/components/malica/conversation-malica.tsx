/**
 * « Parler à Malica » — la conversation, partagée par l'écran de la PME et le
 * panneau du cabinet.
 *
 * ================================================================ CE QUI ARRIVE
 *
 * La réponse arrive EN FLUX (`office().malica.converser`) : le texte s'écrit
 * au fil de l'eau, la consultation du dossier se dit (« Je regarde vos
 * pièces… »), et la fin apporte les sources, les propositions d'action et les
 * suggestions de suite. Le texte reçu est DÉJÀ gardé côté serveur : une phrase
 * chiffrée sans source ne part jamais (`malica/assistant/garde.ts`).
 *
 * ================================================================ CE QUI SE FAIT
 *
 * Rien, sans la personne. Une action que Malica propose (envoyer au cabinet,
 * valider une écriture) s'affiche avec un bouton ; c'est ce bouton qui appelle
 * le chemin ordinaire de l'application — la même porte, les mêmes droits que
 * si la personne l'avait fait depuis la fiche de la pièce.
 *
 * Le markdown est rendu par `TexteMarkdown`, en éléments React : aucun HTML
 * venu du modèle n'atteint le DOM.
 */

import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useState, type ReactNode } from "react";

import type { PropositionDAction } from "@malica/socle/ports/assistant";

import { useEnvoyer } from "@/hooks/use-gestes-du-circuit";
import { BlocsDeReponse } from "@/components/malica/blocs-de-reponse";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { tranchesDeReponse } from "@/lib/tranches-de-reponse";
import { office } from "@/verticals/malica-office/composition";

import type { TourDeMalica } from "@/hooks/use-conversation-malica";

const ACTIONS: Record<PropositionDAction["action"], MessageKey> = {
  envoyer_au_cabinet: "pme.assistant.proposition.envoyer_au_cabinet",
  valider_ecriture: "pme.assistant.proposition.valider_ecriture",
};

/* ------------------------------------------------------------ le markdown -- */

/**
 * Ce qui se met en forme dans une ligne, et ce qui se recopie tel quel.
 *
 * Un tiret bas ou un astérisque PRIS DANS UN MOT n'est pas de la mise en forme : « FAC_2026_001 » et
 * « 3*4*5 » perdaient leurs signes. Le tiret bas exige un bord de mot de chaque côté. L'astérisque
 * n'en exige qu'un : l'arabe colle sa particule au mot mis en gras (« و**الضريبة** »). Un courriel et
 * une adresse sont recopiés entiers. Les bords se lisent en Unicode : `\b` ignore « É » et l'arabe.
 */
const MOTIFS_EN_LIGNE = new RegExp(
  [
    "(?<code>`[^`]+`)",
    String.raw`(?<gras>\*\*(?!\s)[^*]+(?<!\s)\*\*)`,
    String.raw`(?<italique>(?<![\p{L}\p{N}_])_(?![\s_])(?:[^_]|(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}]))+(?<!\s)_(?![\p{L}\p{N}_@])|\*(?![\s*])[^*]+(?<!\s)\*(?!\*))`,
    String.raw`(?<adresse>https?:\/\/[^\s*]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+)`,
  ].join("|"),
  "gu",
);
const DANS_UN_MOT = /[\p{L}\p{N}]/u;

/** Le gras, l'italique et le code d'une ligne, en éléments React. */
function enLigne(texte: string): ReactNode[] {
  const morceaux: ReactNode[] = [];
  let fin = 0;
  let k = 0;
  for (const m of texte.matchAll(MOTIFS_EN_LIGNE)) {
    const brut = m[0];
    const { adresse, gras, code } = m.groups ?? {};
    const prisDansUnMot =
      brut.startsWith("*") &&
      DANS_UN_MOT.test(texte.charAt(m.index - 1)) &&
      DANS_UN_MOT.test(texte.charAt(m.index + brut.length));
    // Recopié : il reste dans le texte courant, jusqu'au prochain morceau mis en forme.
    if (adresse || prisDansUnMot) continue;
    if (m.index > fin) morceaux.push(texte.slice(fin, m.index));
    if (gras) morceaux.push(<strong key={k++}>{brut.slice(2, -2)}</strong>);
    else if (code) morceaux.push(<code key={k++}>{brut.slice(1, -1)}</code>);
    else morceaux.push(<em key={k++}>{brut.slice(1, -1)}</em>);
    fin = m.index + brut.length;
  }
  if (fin < texte.length) morceaux.push(texte.slice(fin));
  return morceaux;
}

/**
 * Un markdown léger — paragraphes, listes à puces et numérotées, tableaux, gras,
 * italique, code — rendu en éléments React. Ce que la consigne demande au
 * modèle, et rien de plus : ni titre, ni lien, ni HTML.
 */
const LIGNE_DE_TABLEAU = /^\s*\|.*\|\s*$/;
const SEPARATEUR_DE_TABLEAU = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** Les cellules d'une ligne de tableau, sans les barres de bord. */
function cellulesDe(ligne: string): string[] {
  return ligne
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

type BlocMarkdown = { tableau: string[] } | { texte: string };

/**
 * Découpe une réponse en tableaux (une ligne d'en-tête, son séparateur, puis
 * les lignes à barres) et en texte. Un tableau n'a pas besoin de ligne vide
 * avant lui : le modèle le colle souvent à la phrase qui le présente.
 */
function decoupeMarkdown(texte: string): BlocMarkdown[] {
  const lignes = texte.split("\n");
  const blocs: BlocMarkdown[] = [];
  let tampon: string[] = [];
  const vider = () => {
    if (tampon.join("\n").trim()) blocs.push({ texte: tampon.join("\n") });
    tampon = [];
  };
  for (let i = 0; i < lignes.length; i++) {
    const ligne = lignes[i] ?? "";
    if (LIGNE_DE_TABLEAU.test(ligne) && SEPARATEUR_DE_TABLEAU.test(lignes[i + 1] ?? "")) {
      vider();
      const tableau = [ligne];
      let j = i + 2;
      while (j < lignes.length && LIGNE_DE_TABLEAU.test(lignes[j] ?? "")) {
        tableau.push(lignes[j] ?? "");
        j++;
      }
      blocs.push({ tableau });
      i = j - 1;
      continue;
    }
    tampon.push(ligne);
  }
  vider();
  return blocs;
}

function TableauMarkdown({ lignes }: { lignes: string[] }) {
  const [entete = [], ...corps] = lignes.map(cellulesDe);
  return (
    <div className="my-1 overflow-x-auto" tabIndex={0}>
      <table className="w-full border-collapse text-start text-[13px]">
        <thead>
          <tr>
            {entete.map((c, j) => (
              <th key={j} className="border-b border-border py-1 pe-3 text-start font-semibold">
                {enLigne(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {corps.map((cellules, i) => (
            <tr key={i}>
              {cellules.map((c, j) => (
                <td key={j} className="border-b border-border/60 py-1 pe-3 align-top text-start">
                  {enLigne(c)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function paragraphesMarkdown(texte: string) {
  const blocs = texte
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  return blocs.map((bloc, i) => {
    const lignes = bloc.split("\n");
    if (lignes.every((l) => /^\s*[-*•]\s+/.test(l))) {
      return (
        <ul key={i} className="list-disc ps-5">
          {lignes.map((l, j) => (
            <li key={j}>{enLigne(l.replace(/^\s*[-*•]\s+/, ""))}</li>
          ))}
        </ul>
      );
    }
    if (lignes.every((l) => /^\s*\d{1,2}[.)]\s+/.test(l))) {
      return (
        <ol key={i} className="list-decimal ps-5">
          {lignes.map((l, j) => (
            <li key={j}>{enLigne(l.replace(/^\s*\d{1,2}[.)]\s+/, ""))}</li>
          ))}
        </ol>
      );
    }
    return (
      <p key={i}>
        {lignes.map((l, j) => (
          <Fragment key={j}>
            {j > 0 ? <br /> : null}
            {enLigne(l.replace(/^#{1,6}\s+/, ""))}
          </Fragment>
        ))}
      </p>
    );
  });
}

function TexteMarkdown({ texte }: { texte: string }) {
  return (
    <>
      {decoupeMarkdown(texte).map((bloc, i) =>
        "tableau" in bloc ? (
          <TableauMarkdown key={i} lignes={bloc.tableau} />
        ) : (
          <Fragment key={i}>{paragraphesMarkdown(bloc.texte)}</Fragment>
        ),
      )}
    </>
  );
}

/* ------------------------------------------------------------ une réponse -- */

/**
 * Une réponse de Malica : le texte, ce qu'elle consulte, ses sources
 * cliquables (une pièce s'ouvre ; un article ou un chiffre du dossier déplie
 * ce qui a été remis au modèle), ses propositions à confirmer, ses suggestions.
 */
export function ReponseDeMalica({
  tour,
  tenantId,
  espace,
  surSuggestion,
}: {
  tour: TourDeMalica;
  tenantId: string;
  /** Où s'ouvre une pièce : l'espace de la PME ou celui du cabinet. */
  espace: "pme" | "cabinet";
  surSuggestion: (texte: string) => void;
}) {
  const { t } = useI18n();
  const [ouverte, setOuverte] = useState<string | null>(null);
  const sourceOuverte = tour.sources?.find((s) => s.cle === ouverte) ?? null;

  return (
    <>
      {/* Le texte et les blocs, dans l'ordre où Malica les a donnés : un bloc se
          pose là où elle l'a montré, entre deux paragraphes. */}
      {tranchesDeReponse(tour.contenu, tour.blocs ?? []).map((tranche, i) =>
        tranche.genre === "texte" ? (
          <TexteMarkdown key={i} texte={tranche.texte} />
        ) : (
          <BlocsDeReponse key={i} blocs={tranche.blocs} espace={espace} />
        ),
      )}
      {tour.enCours && tour.outil ? (
        <p className="et1" role="status">
          <i />
          {tour.outil}
        </p>
      ) : tour.enCours && !tour.contenu ? (
        <p className="et1" role="status">
          <i />
          {t("malica.chat.thinking")}
        </p>
      ) : null}
      {tour.erreur ? (
        <p className="et1" role="alert">
          <i />
          {texteDeLErreur(tour.erreur, "malica : assistant", t("pme.assistant.indisponible"))}
        </p>
      ) : null}

      {tour.sources && tour.sources.length > 0 ? (
        <div className="srcs" role="group" aria-label={t("pme.assistant.sources")}>
          {tour.sources.map((s) =>
            s.genre === "piece" && s.objetId ? (
              <Link
                key={s.cle}
                to={espace === "pme" ? "/pme/piece/$pieceId" : "/cabinet/piece/$pieceId"}
                params={{ pieceId: s.objetId }}
              >
                <IconeSource />
                {s.titre}
              </Link>
            ) : s.genre === "web" && s.url ? (
              // Une page trouvée sur internet : elle s'ouvre ailleurs, sans rien dire d'où l'on vient.
              <a key={s.cle} href={s.url} target="_blank" rel="noopener noreferrer nofollow">
                <IconeSource />
                {s.titre}
              </a>
            ) : (
              <button
                key={s.cle}
                type="button"
                aria-expanded={ouverte === s.cle}
                onClick={() => setOuverte(ouverte === s.cle ? null : s.cle)}
              >
                <IconeSource />
                {s.titre}
              </button>
            ),
          )}
        </div>
      ) : null}
      {sourceOuverte?.extrait ? (
        <blockquote className="whitespace-pre-wrap border-s-2 border-border ps-3 text-[12px] text-muted-foreground">
          {sourceOuverte.extrait}
        </blockquote>
      ) : null}

      {(tour.propositions ?? []).map((p) => (
        <PropositionAConfirmer key={p.id} proposition={p} tenantId={tenantId} espace={espace} />
      ))}

      {tour.retirees ? (
        <p className="text-[11px] text-muted-foreground">{t("pme.assistant.retire")}</p>
      ) : null}
      {tour.repli ? (
        <p className="text-[11px] text-muted-foreground">{t("pme.assistant.repli")}</p>
      ) : null}

      {!tour.enCours && tour.suggestions && tour.suggestions.length > 0 ? (
        <div className="tabs">
          {tour.suggestions.map((s) => (
            <button key={s.texte} type="button" onClick={() => surSuggestion(s.texte)}>
              {s.texte}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

/**
 * Une action proposée par Malica, que seule la personne déclenche. L'envoi au
 * cabinet passe par LA porte du circuit (`useEnvoyer`) : si le Socle ne
 * l'offre pas sur cette pièce (partie, gardée, retournée au siège), le bouton
 * n'existe pas — Malica a pu se tromper, la porte non.
 */
function PropositionAConfirmer({
  proposition: p,
  tenantId,
  espace,
}: {
  proposition: PropositionDAction;
  tenantId: string;
  espace: "pme" | "cabinet";
}) {
  const { t } = useI18n();
  const [decision, setDecision] = useState<"faite" | "ignoree" | null>(null);
  const pieces = useQuery({
    queryKey: clePiecesLues(tenantId),
    queryFn: () => office().capture.listAvecLecture(tenantId),
    enabled: p.action === "envoyer_au_cabinet",
  });
  // Ce que le circuit lit pour offrir le geste (mêmes clés que `useEnvoyer`) : sans l'un d'eux, le
  // bouton manque, et l'écran dit pourquoi.
  const acces = useMonAcces(tenantId);
  const cabinet = useMonCabinet(tenantId);
  const piece = pieces.data?.find((x) => x.id === p.pieceId) ?? null;
  const envoi = useEnvoyer(tenantId, piece, { onSuccess: () => setDecision("faite") });
  const validation = useMutation({
    mutationFn: () => office().office.valider(p.pieceId, null),
    onSuccess: () => setDecision("faite"),
  });
  const geste = p.action === "envoyer_au_cabinet" ? envoi : validation;
  const erreur = geste?.error;

  return (
    <div className="esc" role="group" aria-label={t("pme.assistant.proposition.titre")}>
      <span className="bd">
        <b>{t(ACTIONS[p.action])}</b>
        <span>
          {p.libelle} — {p.raison}
        </span>
        <span>{t("pme.assistant.proposition.titre")}</span>
      </span>
      {decision === "faite" ? (
        <span>{t("pme.assistant.proposition.faite")}</span>
      ) : decision === "ignoree" ? (
        <span>{t("pme.assistant.proposition.ignoree")}</span>
      ) : (
        <span className="flex gap-2">
          {geste ? (
            <button
              type="button"
              className="go"
              disabled={geste.isPending}
              onClick={() => geste.mutate()}
            >
              {t("pme.assistant.proposition.confirmer")}
            </button>
          ) : null}
          <button type="button" onClick={() => setDecision("ignoree")}>
            {t("pme.assistant.proposition.ignorer")}
          </button>
        </span>
      )}
      {p.action === "envoyer_au_cabinet" && decision === null ? (
        <LectureEnEchec
          lectures={[pieces, acces, cabinet]}
          ou="malica : proposition"
          surface={espace === "pme" ? "societe" : "comptabilite"}
        />
      ) : null}
      {erreur ? (
        <span role="alert">
          {texteDeLErreur(erreur, "malica : proposition", t("malica.chat.error"))}
        </span>
      ) : null}
    </div>
  );
}

function IconeSource() {
  return (
    <svg viewBox="0 0 24 24" className="g" aria-hidden>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
    </svg>
  );
}
