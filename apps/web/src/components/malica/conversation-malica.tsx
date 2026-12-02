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
import { Fragment, useCallback, useRef, useState, type ReactNode } from "react";

import type {
  BlocDeReponse,
  EvenementDeLAssistant,
  PropositionDAction,
  SourceDeLAssistant,
  SuggestionDeSuite,
} from "@malica/socle/ports/assistant";

import { useEnvoyer } from "@/hooks/use-gestes-du-circuit";
import { BlocsDeReponse } from "@/components/malica/blocs-de-reponse";
import { clePiecesLues } from "@/hooks/use-pieces-lues";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { tranchesDeReponse } from "@/lib/tranches-de-reponse";
import { office } from "@/verticals/malica-office/composition";

export interface TourDeMalica {
  role: "user" | "assistant";
  contenu: string;
  sources?: SourceDeLAssistant[] | undefined;
  propositions?: PropositionDAction[] | undefined;
  /** Les blocs que Malica montre sous son texte, composés par le serveur. */
  blocs?: BlocDeReponse[] | undefined;
  suggestions?: SuggestionDeSuite[] | undefined;
  /** Phrases chiffrées retirées faute de source : jamais montrées, comptées. */
  retirees?: number | undefined;
  /** La réponse vient du modèle de secours : elle ne porte pas de citations. */
  repli?: boolean | undefined;
  enCours?: boolean | undefined;
  /** L'étape en cours, déjà traduite par le serveur (« Je regarde vos pièces… »). */
  outil?: string | null | undefined;
  /** La panne, telle quelle : l'écran la dit par `texteDeLErreur`, jamais brute. */
  erreur?: unknown;
  /** Le message rangé au fil : ce que le cabinet juge. */
  messageId?: string | null | undefined;
  /**
   * La réponse est déjà dans la file de la comptabilité : « Demander l'avis » est fermé. Vrai
   * seulement quand le serveur l'a dit à la fin du flux ; un fil rouvert ne le sait pas.
   */
  auCabinet?: boolean | undefined;
}

const ACTIONS: Record<PropositionDAction["action"], MessageKey> = {
  envoyer_au_cabinet: "pme.assistant.proposition.envoyer_au_cabinet",
  valider_ecriture: "pme.assistant.proposition.valider_ecriture",
};

/** Entre deux relectures du fil, et jusqu'à quand : la plus longue réponse de droit mesurée tient dedans. */
const PAUSE_DE_REPRISE_MS = 2_000;
const DUREE_DE_REPRISE_MS = 90_000;

/**
 * La réponse que le serveur a rangée pour cette question, une fois le flux
 * perdu : on relit le fil jusqu'à ce que sa dernière ligne soit la réponse à
 * la question posée. `null` si elle n'arrive pas dans le délai, ou si le fil
 * est quitté.
 */
async function retrouverLaReponse(
  conversationId: string,
  question: string,
  signal: AbortSignal,
  surAttente: () => void,
) {
  const limite = Date.now() + DUREE_DE_REPRISE_MS;
  while (Date.now() < limite && !signal.aborted) {
    surAttente();
    await new Promise((suite) => setTimeout(suite, PAUSE_DE_REPRISE_MS));
    if (signal.aborted) return null;
    const fil = await office()
      .conversations.ouvrir(conversationId)
      .catch(() => null);
    // Le fil a pu être quitté pendant cette lecture : sa réponse n'est plus celle qu'on attend.
    if (signal.aborted) return null;
    const derniere = fil?.at(-1);
    const avant = fil?.at(-2);
    if (
      derniere?.role === "assistant" &&
      derniere.contenu.trim() &&
      avant?.role === "user" &&
      avant.contenu.trim() === question
    ) {
      return derniere;
    }
  }
  return null;
}

/**
 * Le fil de conversation : les tours, l'envoi en flux, la reprise d'un fil.
 * Le fil voyage par son identifiant, jamais par son contenu.
 */
export function useConversationMalica(
  tenantId: string | null | undefined,
  /**
   * La personne regarde « Toutes les sociétés » (le choix de l'en-tête) : la
   * question part avec ce périmètre, et le serveur décide de quelles sociétés
   * il s'agit. Lu au moment de l'envoi.
   */
  toutesLesSocietes = false,
) {
  const { locale, t: dire } = useI18n();
  const [tours, setTours] = useState<TourDeMalica[]>([]);
  const [filId, setFilId] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const arret = useRef<AbortController | null>(null);

  const majDernier = (f: (t: TourDeMalica) => TourDeMalica) =>
    setTours((prec) => {
      const copie = [...prec];
      const dernier = copie[copie.length - 1];
      if (dernier?.role === "assistant") copie[copie.length - 1] = f(dernier);
      return copie;
    });

  const envoyer = useCallback(
    async (
      question: string,
      pieceIds: string[] = [],
    ): Promise<{ conversationId: string | null; reponse: string | null }> => {
      const q = question.trim();
      if (!q || !tenantId || enCours) return { conversationId: null, reponse: null };
      setEnCours(true);
      setTours((prec) => [
        ...prec,
        { role: "user", contenu: q },
        { role: "assistant", contenu: "", enCours: true, outil: null },
      ]);
      const controleur = new AbortController();
      arret.current = controleur;
      let nouveauFil: string | null = null;
      let reponse: string | null = null;
      const surEvenement = (ev: EvenementDeLAssistant) => {
        switch (ev.type) {
          case "debut":
            nouveauFil = ev.conversationId;
            setFilId(ev.conversationId);
            return;
          case "texte":
            majDernier((t) => ({ ...t, contenu: t.contenu + ev.texte, outil: null }));
            return;
          case "outil":
            majDernier((t) => ({ ...t, outil: ev.etat === "debut" ? ev.etiquette : null }));
            return;
          case "proposition":
            majDernier((t) => ({
              ...t,
              propositions: [...(t.propositions ?? []), ev.proposition],
            }));
            return;
          case "bloc":
            majDernier((t) => ({ ...t, blocs: [...(t.blocs ?? []), ev.bloc] }));
            return;
          case "fin":
            reponse = ev.fin.reponse;
            majDernier((t) => ({
              ...t,
              contenu: ev.fin.reponse,
              sources: ev.fin.sources,
              propositions: ev.fin.propositions,
              // Une application servie par un serveur plus ancien ne reçoit pas ce champ.
              blocs: ev.fin.blocs ?? t.blocs,
              suggestions: ev.fin.suggestions,
              retirees: ev.fin.chiffresRetires,
              repli: ev.fin.sansCitations,
              messageId: ev.fin.messageId,
              // Un serveur plus ancien ne dit rien : rien ne se ferme.
              auCabinet: ev.fin.auCabinet === true,
              enCours: false,
              outil: null,
            }));
            return;
          default:
            return;
        }
      };
      try {
        await office().malica.converser(
          {
            tenantId,
            question: q,
            locale,
            conversationId: filId,
            pieceIds,
            ...(toutesLesSocietes ? { toutesLesSocietes: true } : {}),
          },
          surEvenement,
          controleur.signal,
        );
      } catch (e) {
        // Un fil quitté en cours de réponse n'est pas une panne à montrer.
        if (!controleur.signal.aborted) {
          /*
           * LA CONNEXION A ÉTÉ COUPÉE, PAS LA RÉPONSE. Le serveur, lui, finit son
           * travail et range la réponse au fil (relevé sur staging le
           * 11 novembre 2026 : un changement de réseau en cours de flux
           * affichait « je n'ai pas pu répondre » alors que la réponse était
           * au fil, entière). Si le fil est connu, on va donc la chercher
           * avant de montrer une panne — le cas d'un téléphone qui passe du
           * Wi-Fi au réseau mobile au milieu d'une réponse.
           */
          const retrouvee = nouveauFil
            ? await retrouverLaReponse(nouveauFil, q, controleur.signal, () =>
                majDernier((t) => ({ ...t, outil: dire("pme.assistant.reprise") })),
              )
            : null;
          // Revérifié ici : la réponse retrouvée ne s'écrit jamais dans un autre fil.
          if (retrouvee && !controleur.signal.aborted) {
            reponse = retrouvee.contenu;
            majDernier((t) => ({
              ...t,
              contenu: retrouvee.contenu,
              sources: retrouvee.sources ?? undefined,
              propositions: retrouvee.propositions ?? undefined,
              blocs: retrouvee.blocs ?? undefined,
              messageId: retrouvee.id,
              enCours: false,
              outil: null,
            }));
          } else if (!controleur.signal.aborted) {
            majDernier((t) => ({ ...t, enCours: false, outil: null, erreur: e }));
          }
        }
      } finally {
        setEnCours(false);
        arret.current = null;
      }
      return { conversationId: nouveauFil, reponse };
    },
    [tenantId, enCours, locale, filId, toutesLesSocietes, dire],
  );

  /**
   * Reprendre un fil : chaque réponse revient avec les sources qu'elle citait
   * et les actions qu'elle proposait, rangées avec elle.
   */
  const reprendre = useCallback(
    (
      id: string,
      messages: Array<{
        role: "user" | "assistant";
        contenu: string;
        sources?: SourceDeLAssistant[] | null | undefined;
        propositions?: PropositionDAction[] | null | undefined;
        blocs?: BlocDeReponse[] | null | undefined;
      }>,
    ) => {
      arret.current?.abort();
      setFilId(id);
      setTours(
        messages.map((m) => ({
          role: m.role,
          contenu: m.contenu,
          sources: m.sources ?? undefined,
          propositions: m.propositions ?? undefined,
          blocs: m.blocs ?? undefined,
        })),
      );
    },
    [],
  );

  const nouveau = useCallback(() => {
    arret.current?.abort();
    setFilId(null);
    setTours([]);
  }, []);

  return { tours, filId, enCours, envoyer, reprendre, nouveau };
}

/* ------------------------------------------------------------ le markdown -- */

/** Le gras, l'italique et le code d'une ligne, en éléments React. */
function enLigne(texte: string): ReactNode[] {
  const morceaux: ReactNode[] = [];
  const motif = /(\*\*[^*]+\*\*|_[^_\s][^_]*_|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let fin = 0;
  let k = 0;
  for (const m of texte.matchAll(motif)) {
    if (m.index > fin) morceaux.push(texte.slice(fin, m.index));
    const brut = m[0];
    if (brut.startsWith("**")) morceaux.push(<strong key={k++}>{brut.slice(2, -2)}</strong>);
    else if (brut.startsWith("`")) morceaux.push(<code key={k++}>{brut.slice(1, -1)}</code>);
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
    <div className="my-1 overflow-x-auto">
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
        <div className="srcs" aria-label={t("pme.assistant.sources")}>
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
        <PropositionAConfirmer key={p.id} proposition={p} tenantId={tenantId} />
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
}: {
  proposition: PropositionDAction;
  tenantId: string;
}) {
  const { t } = useI18n();
  const [decision, setDecision] = useState<"faite" | "ignoree" | null>(null);
  const pieces = useQuery({
    queryKey: clePiecesLues(tenantId),
    queryFn: () => office().capture.listAvecLecture(tenantId),
    enabled: p.action === "envoyer_au_cabinet",
  });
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

/* ------------------------------------------------------------ la pièce jointe -- */

/**
 * Joindre une photo ou un PDF : la pièce est DÉPOSÉE dans le dossier, puis
 * confiée à la lecture Malica — le modèle de la conversation ne voit jamais
 * l'image (R2) ; il lit ce que la lecture en a relevé, par `piece_ouvrir`.
 */
export function useJointe(tenantId: string | null | undefined) {
  const [jointes, setJointes] = useState<Array<{ id: string; nom: string }>>([]);
  const deposer = useMutation({
    mutationFn: async (fichier: File) => {
      if (!tenantId) throw new Error("dossier absent");
      const id = await office().capture.register({
        tenantId,
        entityId: null,
        file: fichier,
        fileName: fichier.name,
        source: fichier.type === "application/pdf" ? "pdf" : "photo",
        vis: "entite",
        idempotencyKey: crypto.randomUUID(),
      });
      await office().malica.demanderLaLecture(id);
      return { id, nom: fichier.name };
    },
    onSuccess: (j) => setJointes((prec) => [...prec, j]),
  });
  const retirer = useCallback(
    (id: string) => setJointes((prec) => prec.filter((j) => j.id !== id)),
    [],
  );
  const vider = useCallback(() => setJointes([]), []);
  return { jointes, deposer, retirer, vider };
}
