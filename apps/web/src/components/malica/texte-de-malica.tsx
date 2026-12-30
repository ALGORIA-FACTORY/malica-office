/**
 * Le texte d'une réponse de Malica : son markdown en éléments React, et les appels de source posés
 * à l'endroit qu'ils prouvent. Aucun HTML venu du modèle n'atteint le DOM.
 */
import { createContext, Fragment, useContext, type ReactNode } from "react";

import { useI18n } from "@/i18n";
import { auxAppels } from "@/lib/citations-de-reponse";
import { estUneRegleDeTableau, sansCoupure } from "@/lib/ecriture-de-la-reponse";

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

/** Ouvrir la source d'un appel, et savoir laquelle est ouverte. */
export interface AppelsDeSource {
  ouverte: number | null;
  ouvrir: (numero: number) => void;
  titreDe: (numero: number) => string;
}

const Appels = createContext<AppelsDeSource | null>(null);

function Appel({ numero }: { numero: number }) {
  const { t } = useI18n();
  const appels = useContext(Appels);
  if (!appels) return null;
  return (
    <sup>
      {/* Dans la ligne : sa cible au doigt déborde autour de lui (`::after`), sans grandir le texte. */}
      <button
        type="button"
        className="min-h-0"
        aria-pressed={appels.ouverte === numero}
        aria-label={t("pme.assistant.source.appel", { numero, titre: appels.titreDe(numero) })}
        onClick={() => appels.ouvrir(numero)}
      >
        {numero}
      </button>
    </sup>
  );
}

/** Un texte sans mise en forme, avec les appels de source qu'il porte. */
const avecSesAppels = (texte: string): ReactNode[] =>
  auxAppels(texte).map((m, i) =>
    typeof m === "number" ? <Appel key={i} numero={m} /> : sansCoupure(m),
  );

/** Le gras, l'italique et le code d'une ligne, en éléments React. */
function enLigne(texte: string): ReactNode[] {
  const morceaux: ReactNode[] = [];
  let fin = 0;
  let k = 0;
  const ajouter = (clair: string) =>
    morceaux.push(<Fragment key={k++}>{avecSesAppels(clair)}</Fragment>);
  for (const m of texte.matchAll(MOTIFS_EN_LIGNE)) {
    const brut = m[0];
    const { adresse, gras, code } = m.groups ?? {};
    const prisDansUnMot =
      brut.startsWith("*") &&
      DANS_UN_MOT.test(texte.charAt(m.index - 1)) &&
      DANS_UN_MOT.test(texte.charAt(m.index + brut.length));
    // Recopié : il reste dans le texte courant, jusqu'au prochain morceau mis en forme.
    if (adresse || prisDansUnMot) continue;
    if (m.index > fin) ajouter(texte.slice(fin, m.index));
    if (gras) morceaux.push(<strong key={k++}>{avecSesAppels(brut.slice(2, -2))}</strong>);
    else if (code) morceaux.push(<code key={k++}>{avecSesAppels(brut.slice(1, -1))}</code>);
    else morceaux.push(<em key={k++}>{avecSesAppels(brut.slice(1, -1))}</em>);
    fin = m.index + brut.length;
  }
  if (fin < texte.length) ajouter(texte.slice(fin));
  return morceaux;
}

/** Une seule ligne mise en forme, hors d'une réponse. */
export const MiseEnForme = ({ texte }: { texte: string }) => <>{enLigne(texte)}</>;

/**
 * Un markdown léger — titres, paragraphes, listes à puces et numérotées, tableaux,
 * gras, italique, code — rendu en éléments React. Ce que la consigne demande au
 * modèle, et rien de plus : ni lien, ni HTML.
 */
const LIGNE_DE_TABLEAU = /^\s*\|.*\|\s*$/;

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
    if (LIGNE_DE_TABLEAU.test(ligne) && estUneRegleDeTableau(lignes[i + 1] ?? "")) {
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

/** Une cellule qui commence par un chiffre s'aligne à droite : une colonne de montants se compare. */
const EST_UN_MONTANT = /^[*\s−-]*\d[\d\s.,%  ]*(?:\p{L}{0,7})[*\s\u{E000}-\u{F8FF}]*$/u;

function TableauMarkdown({ lignes }: { lignes: string[] }) {
  const [entete = [], ...corps] = lignes.map(cellulesDe);
  const chiffree = entete.map(
    (_, j) => j > 0 && corps.length > 0 && corps.every((c) => !c[j] || EST_UN_MONTANT.test(c[j])),
  );
  return (
    <div className="tab" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {entete.map((c, j) => (
              <th key={j} className={chiffree[j] ? "n" : undefined}>
                {enLigne(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {corps.map((cellules, i) => (
            <tr key={i}>
              {cellules.map((c, j) => (
                <td key={j} className={chiffree[j] ? "n" : undefined}>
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
    // Un titre fait son propre paragraphe, même collé à la phrase qu'il annonce.
    .replace(/^(#{1,6}\s.*)$/gm, "\n$1\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  return blocs.map((bloc, i) => {
    const lignes = bloc.split("\n");
    const titre = /^#{1,6}\s+(.*)$/.exec(bloc);
    if (titre) return <h3 key={i}>{enLigne(titre[1]!)}</h3>;
    if (lignes.every((l) => /^\s*[-*•]\s+/.test(l))) {
      return (
        <ul key={i}>
          {lignes.map((l, j) => (
            <li key={j}>{enLigne(l.replace(/^\s*[-*•]\s+/, ""))}</li>
          ))}
        </ul>
      );
    }
    if (lignes.every((l) => /^\s*\d{1,2}[.)]\s+/.test(l))) {
      return (
        <ol key={i}>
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
            {enLigne(l)}
          </Fragment>
        ))}
      </p>
    );
  });
}

export function TexteDeMalica({ texte, appels }: { texte: string; appels: AppelsDeSource }) {
  return (
    <Appels.Provider value={appels}>
      {decoupeMarkdown(texte).map((bloc, i) =>
        "tableau" in bloc ? (
          <TableauMarkdown key={i} lignes={bloc.tableau} />
        ) : (
          <Fragment key={i}>{paragraphesMarkdown(bloc.texte)}</Fragment>
        ),
      )}
    </Appels.Provider>
  );
}
