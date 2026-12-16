/**
 * Le PDF d'impression — une page de tête par société (elle et son index), puis les pièces.
 *
 * ============================================================== POURQUOI
 *
 * 12 novembre 2026 : « un bouton Imprimer, à côté de Télécharger, pour un
 * document, un dossier ou une sélection ». Le serveur compose UN PDF à partir
 * des originaux conservés, dans l'ordre de l'index — la même composition que
 * le dossier téléchargé. Ce PDF est éphémère : il se rend, il ne se garde pas.
 *
 * ========================================================= AVEC QUOI
 *
 * Aucune bibliothèque d'assemblage de PDF n'est installée. Ce fichier emploie
 * ce que l'API a déjà : `@napi-rs/canvas`, dont `PDFDocument` écrit des pages
 * (texte et images), et pdf.js, qui rend les pages d'un PDF dans son fil
 * borné (`pagesDuPdf`, `miniature.ts`). Conséquence, à dire : une pièce PDF
 * entre dans l'impression comme l'IMAGE de ses pages (200 points par pouce),
 * pas comme ses objets d'origine — fidèle à l'œil et à l'imprimante, mais son
 * texte n'y est plus sélectionnable.
 *
 * ========================================================= LES POLICES
 *
 * Les mentions s'écrivent avec Liberation Sans, livrée par pdf.js
 * (`standard_fonts`) : elle couvre le latin, pas l'arabe. Une police arabe
 * présente sur la machine est employée (`POLICES_ARABES`) — l'image de l'API
 * installe Amiri (`infra/api.Dockerfile`) ; sans elle, `saitEcrire` le
 * constate et l'appelant écrit les mentions en français plutôt qu'en carrés
 * vides.
 *
 * ========================================================= LE TAMPON
 *
 * Sous un cabinet, chaque page de pièce porte le cachet rouge de sa sortie
 * (13 décembre 2026, redessiné le 16) : IMPRIMÉE, DUPLICATA pour une pièce
 * déjà imprimée, ou EXPORTÉE pour une archive, avec « S-0042 », le jour, la
 * pièce et qui. Une pièce dont l'écriture est validée porte en plus un cachet
 * vert, ÉCRITURE VALIDÉE, avec la référence de l'écriture et son jour. La
 * page de tête (la société et l'index, sur une seule page) n'en porte pas :
 * elle n'est pas une copie de pièce.
 *
 * Ce fichier ne lit ni la base ni le disque des pièces : il reçoit des
 * valeurs, et un chargeur d'octets.
 */
import { createRequire } from "node:module";
import path from "node:path";

import {
  createCanvas,
  GlobalFonts,
  loadImage,
  PDFDocument,
  type Image,
  type SKRSContext2D,
} from "@napi-rs/canvas";

import { estUnPdf, imageDeLaPiece, limitesDuRenduPdf, pagesDuPdf } from "./miniature.ts";

/** Une ligne de l'index : ce qu'on lit d'une pièce avant de la tourner. */
interface PieceAComposer {
  id: string;
  reference: string | null;
  type: string | null;
  tiers: string | null;
  date: string;
  montant: string | null;
  /** Le nombre de pages que la base en connaît : il règle le délai de son rendu. */
  pages: number;
}

export interface SocieteAComposer {
  nom: string;
  matricule: string | null;
  periode: string;
  pieces: PieceAComposer[];
}

/** Les mentions imprimées, dans la langue retenue (`ref.labels`, ns `mention_d_impression`). */
export type Mentions = Readonly<Record<string, string>>;

export interface Composition {
  societes: SocieteAComposer[];
  mentions: Mentions;
  /** Le sens d'écriture des mentions : la page de tête et l'index se lisent en miroir. */
  sens: "ltr" | "rtl";
  /** L'instant de la composition, déjà écrit dans le fuseau de la personne. */
  composeLe: string;
  /** Au-delà, la composition s'arrête : la borne de la tour (`pages_max`). */
  pagesMax: number;
  /** Les octets d'une pièce ; `null` quand son dépôt n'a jamais abouti. */
  charger: (id: string) => Promise<Uint8Array | null>;
  /** La sortie inscrite au journal du cabinet : chaque page de pièce en porte le tampon. */
  tampon?: Tampon | undefined;
}

/** La validation de l'écriture d'une pièce : sa référence et son jour. */
interface Validation {
  reference: string;
  le: string;
}

/** Le tampon d'une sortie : sa référence, qui, quand, et les pièces déjà imprimées. */
export interface Tampon {
  /** Une impression se tamponne IMPRIMÉE (ou DUPLICATA) ; un téléchargement, EXPORTÉE. */
  nature: "impression" | "telechargement";
  reference: string;
  par: string;
  le: string;
  duplicatas: ReadonlySet<string>;
  /** Les pièces dont l'écriture est validée : chacune porte le cachet de sa validation. */
  validations: ReadonlyMap<string, Validation>;
  /** Les pièces dont l'écriture a été acceptée à l'import (`pieces_comptabilisees_v`). */
  comptabilisees: ReadonlySet<string>;
}

/** L'impression dépasse la borne de la tour : rien n'est rendu. */
export class ImpressionTropVolumineuse extends Error {}

/** A4, en points. */
const A4 = { largeur: 595.28, hauteur: 841.89 } as const;
const MARGE = 48;
/** Une page de pièce PDF, rendue à 200 points par pouce sur un A4. */
const BOITE_DE_RENDU = { largeur: 1654, hauteur: 2339 } as const;
/** Qualité JPEG des pages rendues, et de leur écriture dans le PDF. */
const QUALITE = 88;

const ENCRE = "#0A0A0A";
const GRIS = "#5C5C5C";
const FILET = "#D9D9D9";
/** Le duplicata se signale : Vermilion, la couleur de l'écart dans la marque. */
const VERMILLON = "#BF4424";
/** La pièce comptabilisée se signale : Evergreen, la couleur du succès dans la marque. */
const SAPIN = "#3A8F54";
const PAPIER = "#FAFAFA";
/** Le cachet de la sortie, en points, à la marge du coin de lecture. */
const TAMPON = { largeur: 188, hauteur: 78, marge: 20 } as const;
/** Le cachet de validation, sous celui de la sortie. */
const VALIDATION = { largeur: 176, hauteur: 62, ecart: 10 } as const;

const NORMALE = "MalicaImpression";
const GRASSE = "MalicaImpressionGras";
/** Les polices arabes qu'une machine peut porter ; aucune n'est exigée. */
const POLICES_ARABES = ["Noto Naskh Arabic", "Noto Sans Arabic", "Noto Kufi Arabic", "Amiri"];

let pile: string | null = null;

/** La pile de polices, enregistrée une fois : Liberation Sans, puis l'arabe s'il existe. */
function polices(): string {
  if (pile) return pile;
  const paquet = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const fichier = (nom: string) => path.join(paquet, "standard_fonts", nom);
  GlobalFonts.registerFromPath(fichier("LiberationSans-Regular.ttf"), NORMALE);
  GlobalFonts.registerFromPath(fichier("LiberationSans-Bold.ttf"), GRASSE);
  pile = POLICES_ARABES.filter((p) => GlobalFonts.has(p))
    .map((p) => `, "${p}"`)
    .join("");
  return pile;
}

export const police = (taille: number, gras = false) =>
  `${taille}px ${gras ? GRASSE : NORMALE}${polices()}`;

/**
 * Ce texte se dessine-t-il, ou sortirait-il en carrés vides ? Mesuré, pas
 * supposé : le texte et autant de caractères sans glyphe sont dessinés, et
 * comparés point par point.
 */
export function saitEcrire(texte: string): boolean {
  const lettres = [...texte].filter((c) => c.trim() !== "").slice(0, 8);
  if (lettres.length === 0) return true;
  const dessin = (t: string) => {
    const toile = createCanvas(240, 40);
    const ctx = toile.getContext("2d");
    ctx.font = police(20);
    ctx.fillText(t, 4, 30);
    return Buffer.from(ctx.getImageData(0, 0, 240, 40).data);
  };
  return !dessin(lettres.join("")).equals(dessin("￿".repeat(lettres.length)));
}

/** Un texte qui tient dans sa largeur : coupé, avec des points de suspension. */
function ajuster(ctx: SKRSContext2D, texte: string, largeur: number): string {
  if (ctx.measureText(texte).width <= largeur) return texte;
  let court = texte;
  while (court.length > 1 && ctx.measureText(`${court}…`).width > largeur)
    court = court.slice(0, -1);
  return `${court}…`;
}

/** Les pages de garde et d'index s'écrivent d'un bord à l'autre, dans le sens des mentions. */
class Plume {
  private readonly ctx: SKRSContext2D;
  private readonly sens: "ltr" | "rtl";

  constructor(ctx: SKRSContext2D, sens: "ltr" | "rtl") {
    this.ctx = ctx;
    this.sens = sens;
    ctx.textBaseline = "alphabetic";
  }

  /** `x` se compte depuis le bord de lecture ; `fin` aligne sur l'autre bord de la case. */
  ecrire(
    texte: string,
    x: number,
    y: number,
    largeur: number,
    style: { taille: number; gras?: boolean; couleur?: string; fin?: boolean | undefined },
  ): void {
    const { ctx } = this;
    ctx.font = police(style.taille, style.gras);
    ctx.fillStyle = style.couleur ?? ENCRE;
    const debut = this.sens === "ltr" ? x : A4.largeur - x - largeur;
    const aDroite = (this.sens === "rtl") !== (style.fin === true);
    ctx.textAlign = aDroite ? "right" : "left";
    ctx.fillText(ajuster(ctx, texte, largeur), aDroite ? debut + largeur : debut, y);
  }

  filet(y: number): void {
    this.ctx.fillStyle = FILET;
    this.ctx.fillRect(MARGE, y, A4.largeur - 2 * MARGE, 0.75);
  }
}

/** Les colonnes de l'index : la mention de son en-tête, sa largeur, ce qu'elle lit. */
const COLONNES: ReadonlyArray<{
  mention: string;
  largeur: number;
  fin?: boolean;
  lire: (p: PieceAComposer, numero: number) => string;
}> = [
  { mention: "numero", largeur: 30, lire: (_p, n) => String(n) },
  { mention: "reference", largeur: 105, lire: (p) => p.reference ?? "—" },
  { mention: "type", largeur: 95, lire: (p) => p.type ?? "—" },
  { mention: "tiers", largeur: 125, lire: (p) => p.tiers ?? "—" },
  { mention: "date", largeur: 60, lire: (p) => p.date },
  { mention: "montant", largeur: 84, fin: true, lire: (p) => p.montant ?? "—" },
];
const HAUTEUR_DE_LIGNE = 18;
/** Où s'écrit la première ligne d'une page d'index, sous son en-tête. */
const PREMIERE_LIGNE = 136;
const LIGNES_PAR_PAGE = Math.floor((A4.hauteur - MARGE - PREMIERE_LIGNE) / HAUTEUR_DE_LIGNE) + 1;

/** Où s'écrit la première ligne de la page de tête, sous la société et l'en-tête de l'index. */
const PREMIERE_LIGNE_DE_TETE = 192;
const LIGNES_EN_TETE =
  Math.floor((A4.hauteur - MARGE - PREMIERE_LIGNE_DE_TETE) / HAUTEUR_DE_LIGNE) + 1;

/**
 * Les pages qui précèdent les pièces d'une société : une page de tête (la société et le début
 * de l'index), puis la suite de l'index s'il déborde. Une page de garde à part ne disait rien que
 * la tête ne dise : elle a été retirée le 16 décembre 2026 (« pas trop de pages »).
 */
export function pagesDeTete(pieces: number): number {
  return 1 + Math.ceil(Math.max(0, pieces - LIGNES_EN_TETE) / LIGNES_PAR_PAGE);
}

/** Une ligne d'un cachet : son texte, sa taille, sa graisse, son espacement des lettres. */
interface LigneDeCachet {
  texte: string;
  taille: number;
  gras?: boolean;
  espace?: number;
  couleur?: string;
}

/**
 * Un cachet à l'encre, comme un tampon de bureau : un double cadre aux coins arrondis, un léger
 * angle, et un fond de papier presque opaque pour que l'original reste lisible autour et que le
 * cachet se lise dessus. Le grain de l'encre est fixe (pas de hasard) : deux impressions d'une
 * même sortie sont identiques.
 */
function cachet(
  ctx: SKRSContext2D,
  cadre: { x: number; y: number; largeur: number; hauteur: number },
  sens: "ltr" | "rtl",
  encre: string,
  angle: number,
  lignes: readonly LigneDeCachet[],
): void {
  const { x, y, largeur, hauteur } = cadre;
  const rayon = 7;
  const arrondi = (dx: number, dy: number, l: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(dx + r, dy);
    ctx.arcTo(dx + l, dy, dx + l, dy + h, r);
    ctx.arcTo(dx + l, dy + h, dx, dy + h, r);
    ctx.arcTo(dx, dy + h, dx, dy, r);
    ctx.arcTo(dx, dy, dx + l, dy, r);
    ctx.closePath();
  };
  ctx.save();
  ctx.translate(x + largeur / 2, y + hauteur / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.translate(-largeur / 2, -hauteur / 2);
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = PAPIER;
  arrondi(0, 0, largeur, hauteur, rayon);
  ctx.fill();
  ctx.globalAlpha = 0.95;
  ctx.strokeStyle = encre;
  ctx.lineWidth = 2.2;
  arrondi(1, 1, largeur - 2, hauteur - 2, rayon);
  ctx.stroke();
  ctx.lineWidth = 0.7;
  arrondi(4.5, 4.5, largeur - 9, hauteur - 9, rayon - 3);
  ctx.stroke();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "center";
  const interieur = largeur - 22;
  let dy = 8;
  for (const ligne of lignes) {
    dy += ligne.taille + 3;
    ctx.font = police(ligne.taille, ligne.gras);
    ctx.fillStyle = ligne.couleur ?? encre;
    const texte = ajuster(ctx, ligne.texte, interieur);
    // Des capitales espacées, comme gravées. Un seul passage de texte : le PDF reste lisible et
    // cherchable (« IMPRIMÉE », pas « I M P R I M É E »).
    ctx.letterSpacing = ligne.espace && sens === "ltr" ? `${ligne.espace}px` : "0px";
    ctx.fillText(texte, largeur / 2, dy, interieur);
    ctx.letterSpacing = "0px";
  }
  // Le grain de l'encre : quelques manques réguliers, peints couleur papier (un mode de fusion
  // ferait d'une page PDF un calque que certaines visionneuses ne savent pas rendre).
  ctx.fillStyle = PAPIER;
  ctx.globalAlpha = 0.55;
  for (let i = 0; i < 46; i += 1) {
    const gx = ((i * 37) % 97) / 97;
    const gy = ((i * 53) % 89) / 89;
    ctx.beginPath();
    ctx.arc(gx * largeur, gy * hauteur, 0.6 + ((i * 7) % 5) * 0.18, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  void sens;
}

/**
 * Les cachets d'une copie, posés dans le coin haut de lecture (à droite en français, à gauche
 * en arabe) : le cachet rouge de la sortie, puis, si l'écriture est validée, le cachet vert de
 * sa validation, juste dessous.
 */
function tamponner(
  ctx: SKRSContext2D,
  page: { largeur: number; hauteur: number },
  sens: "ltr" | "rtl",
  sortie: { titre: string; reference: string; piece: string; par: string },
  validation: {
    titre: string;
    ecriture: string;
    le: string;
    comptabilite: string;
    comptabilisee: boolean;
  } | null,
): void {
  const x = sens === "ltr" ? page.largeur - TAMPON.marge - TAMPON.largeur : TAMPON.marge;
  cachet(
    ctx,
    { x, y: TAMPON.marge, largeur: TAMPON.largeur, hauteur: TAMPON.hauteur },
    sens,
    VERMILLON,
    -3,
    [
      { texte: sortie.titre, taille: 16, gras: true, espace: 1.2 },
      { texte: sortie.reference, taille: 12, gras: true },
      { texte: sortie.piece, taille: 8 },
      { texte: sortie.par, taille: 7.5 },
    ],
  );
  if (!validation) return;
  const vx = sens === "ltr" ? page.largeur - TAMPON.marge - VALIDATION.largeur : TAMPON.marge;
  cachet(
    ctx,
    {
      x: vx,
      y: TAMPON.marge + TAMPON.hauteur + VALIDATION.ecart,
      largeur: VALIDATION.largeur,
      hauteur: VALIDATION.hauteur,
    },
    sens,
    SAPIN,
    2,
    [
      { texte: validation.titre, taille: 10, gras: true, espace: 0.8 },
      { texte: validation.ecriture, taille: 9, gras: true },
      {
        texte: `${validation.le} · ${validation.comptabilite}`,
        taille: 7.5,
        couleur: validation.comptabilisee ? SAPIN : GRIS,
      },
    ],
  );
}

/**
 * Compose le PDF. Rend ses octets et le nombre de pages écrites ; lève
 * `ImpressionTropVolumineuse` dès que la borne est franchie.
 */
export async function composerLImpression(
  composition: Composition,
): Promise<{ pdf: Buffer; pages: number }> {
  const { societes, mentions, sens, composeLe, pagesMax, charger, tampon } = composition;
  const m = (code: string) => mentions[code] ?? "";
  const doc = new PDFDocument({
    title: m("titre"),
    creator: "Malica Office",
    encodingQuality: QUALITE,
  });
  let pages = 0;
  const ouvrir = (largeur: number, hauteur: number): SKRSContext2D => {
    if (pages >= pagesMax) throw new ImpressionTropVolumineuse();
    pages += 1;
    // Le type déclaré est celui du DOM ; l'objet rendu est la plume de Skia.
    return doc.beginPage(largeur, hauteur) as unknown as SKRSContext2D;
  };
  /** Le tampon d'une pièce, s'il y a une sortie : rien sinon. */
  const tamponDe = (piece: PieceAComposer) =>
    tampon
      ? (ctx: SKRSContext2D, page: { largeur: number; hauteur: number }) => {
          const duplicata = tampon.duplicatas.has(piece.id);
          const titre =
            tampon.nature === "telechargement"
              ? "tampon_exportee"
              : duplicata
                ? "tampon_duplicata"
                : "tampon_imprimee";
          const validee = tampon.validations.get(piece.id);
          const comptabilisee = tampon.comptabilisees.has(piece.id);
          tamponner(
            ctx,
            page,
            sens,
            {
              titre: m(titre),
              reference: [tampon.reference, tampon.le.split(" ")[0]].join(" · "),
              piece: `${m("tampon_piece")} ${piece.reference ?? "—"}`,
              par: tampon.par,
            },
            validee
              ? {
                  titre: m("tampon_validee"),
                  ecriture: `${m("tampon_ecriture")} ${validee.reference}`,
                  le: validee.le,
                  comptabilite: m(
                    comptabilisee ? "tampon_comptabilisee" : "tampon_non_comptabilisee",
                  ),
                  comptabilisee,
                }
              : null,
          );
        }
      : null;
  /** Une image posée entière sur un A4, dans le sens qui la montre le mieux. */
  const poser = (
    image: Image,
    marquer: ((ctx: SKRSContext2D, page: { largeur: number; hauteur: number }) => void) | null,
  ): void => {
    const couchee = image.width > image.height;
    const page = couchee
      ? { largeur: A4.hauteur, hauteur: A4.largeur }
      : { largeur: A4.largeur, hauteur: A4.hauteur };
    const ctx = ouvrir(page.largeur, page.hauteur);
    const echelle = Math.min(page.largeur / image.width, page.hauteur / image.height);
    const l = image.width * echelle;
    const h = image.height * echelle;
    ctx.drawImage(image, (page.largeur - l) / 2, (page.hauteur - h) / 2, l, h);
    marquer?.(ctx, page);
    doc.endPage();
  };

  for (const societe of societes) {
    // ------------------------------ la page de tête : la société, puis l'index
    let plume: Plume | null = null;
    let y = 0;
    let restantes = 0;
    const colonnes = (enTeteY: number) => {
      let x = MARGE;
      for (const c of COLONNES) {
        plume!.ecrire(m(c.mention), x, enTeteY, c.largeur - 6, {
          taille: 8,
          couleur: GRIS,
          fin: c.fin,
        });
        x += c.largeur;
      }
    };
    const tete = () => {
      plume = new Plume(ouvrir(A4.largeur, A4.hauteur), sens);
      const largeur = A4.largeur - 2 * MARGE;
      plume.ecrire(m("titre"), MARGE, 58, largeur, { taille: 11, couleur: GRIS });
      plume.ecrire(societe.nom, MARGE, 84, largeur, { taille: 20, gras: true });
      // Les quatre faits de la société sur une rangée, au lieu d'une page entière.
      const faits = [
        ["matricule", societe.matricule ?? "—"],
        ["periode", societe.periode],
        ["pieces", String(societe.pieces.length)],
        ["imprime_le", composeLe],
      ] as const;
      const case_ = largeur / faits.length;
      for (const [i, [mention, valeur]] of faits.entries()) {
        plume.ecrire(m(mention), MARGE + i * case_, 108, case_ - 8, { taille: 8, couleur: GRIS });
        plume.ecrire(valeur, MARGE + i * case_, 123, case_ - 8, { taille: 10.5 });
      }
      plume.filet(136);
      plume.ecrire(m("index"), MARGE, 156, largeur, { taille: 11, gras: true });
      colonnes(PREMIERE_LIGNE_DE_TETE - 20);
      plume.filet(PREMIERE_LIGNE_DE_TETE - 15);
      y = PREMIERE_LIGNE_DE_TETE;
      restantes = LIGNES_EN_TETE;
    };
    const suite = () => {
      plume = new Plume(ouvrir(A4.largeur, A4.hauteur), sens);
      const largeur = A4.largeur - 2 * MARGE;
      plume.ecrire(m("index"), MARGE, 64, largeur, { taille: 16, gras: true });
      plume.ecrire(societe.nom, MARGE, 82, largeur, { taille: 10, couleur: GRIS });
      colonnes(112);
      plume.filet(PREMIERE_LIGNE - HAUTEUR_DE_LIGNE);
      y = PREMIERE_LIGNE;
      restantes = LIGNES_PAR_PAGE;
    };
    tete();
    for (const [i, piece] of societe.pieces.entries()) {
      if (restantes === 0) {
        doc.endPage();
        suite();
      }
      let x = MARGE;
      for (const c of COLONNES) {
        plume!.ecrire(c.lire(piece, i + 1), x, y, c.largeur - 6, { taille: 9, fin: c.fin });
        x += c.largeur;
      }
      y += HAUTEUR_DE_LIGNE;
      restantes -= 1;
    }
    doc.endPage();

    // --------------------------------------- les pièces, dans l'ordre de l'index
    for (const [i, piece] of societe.pieces.entries()) {
      const marquer = tamponDe(piece);
      const octets = await charger(piece.id);
      const images: Image[] = [];
      if (octets && estUnPdf(octets)) {
        // Une page DE PLUS que la borne n'en laisse : un original plus long que
        // ce que la base en sait se voit ici, et se refuse plutôt que d'être
        // coupé en silence (relecture de #366).
        const reste = pagesMax - pages;
        const rendues = await pagesDuPdf(
          octets,
          { boite: BOITE_DE_RENDU, qualite: QUALITE, pages: reste + 1 },
          limitesDuRenduPdf.delaiMs * Math.max(piece.pages, 1),
        );
        if ((rendues?.length ?? 0) > reste) throw new ImpressionTropVolumineuse();
        for (const jpeg of rendues ?? []) images.push(await loadImage(jpeg));
      } else if (octets) {
        const image = await imageDeLaPiece(octets);
        if (image) images.push(image);
      }
      if (images.length > 0) {
        for (const image of images) poser(image, marquer);
        continue;
      }
      // Un original qu'on ne sait pas composer (HEIC, PDF chiffré, octets
      // absents) garde sa place dans l'ordre, et le dit.
      const toile = ouvrir(A4.largeur, A4.hauteur);
      const feuille = new Plume(toile, sens);
      const largeur = A4.largeur - 2 * MARGE;
      feuille.ecrire(
        [String(i + 1), piece.reference, piece.tiers].filter(Boolean).join(" · "),
        MARGE,
        120,
        largeur,
        { taille: 16, gras: true },
      );
      feuille.ecrire(m("original_non_imprimable"), MARGE, 150, largeur, {
        taille: 11,
        couleur: GRIS,
      });
      marquer?.(toile, A4);
      doc.endPage();
    }
  }
  return { pdf: doc.close(), pages };
}
