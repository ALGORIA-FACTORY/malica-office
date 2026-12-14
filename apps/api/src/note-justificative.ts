/**
 * La note justificative — une pièce que Malica établit (décision du dirigeant, 14 décembre 2026,
 * choix « A »).
 *
 * Une régularisation ou une correction sans justificatif externe se justifie par une note : le
 * comptable en écrit l'objet, le serveur compose une page A4 (le dossier et son matricule, la
 * comptabilité et la personne qui l'établit, l'instant, l'objet, la mention) et en scelle
 * l'empreinte comme celle de toute pièce. La pièce naît d'abord par la porte du dépôt
 * (`document_deposer`, à saisir) : elle est dans la Bibliothèque du client et dans la file de
 * revue, où l'écriture libre se saisit sur elle.
 *
 * Rien n'est écrit en dur : les mentions sont au référentiel (`ref.labels`, ns
 * `note_justificative`), et le type qui se compose ainsi est celui que la base marque
 * `etabli_par_malica`. Une langue que la machine ne sait pas dessiner passe au français.
 */
import { PDFDocument, type SKRSContext2D } from "@napi-rs/canvas";
import type { Request, Response } from "express";
import { z } from "zod";

import { fuseauDeLaPersonne } from "./bibliotheque.ts";
import { sousLAppelant } from "./cles-api.ts";
import type { Requete } from "./db.ts";
import { police, saitEcrire } from "./impression-pdf.ts";
import { scellerDesOctetsComposes } from "./stockage.ts";

const A4 = { largeur: 595.28, hauteur: 841.89 } as const;
const MARGE = 56;
const ENCRE = "#0A0A0A";
const GRIS = "#5C5C5C";
const FILET = "#D9D9D9";

const DEMANDE = z.object({
  objet: z.string().trim().min(3).max(2000),
  langue: z.enum(["fr", "en", "ar"]),
});

/** Ce que la note imprime : des valeurs déjà lues, et les mentions dans leur langue. */
export interface NoteAComposer {
  mentions: Readonly<Record<string, string>>;
  sens: "ltr" | "rtl";
  dossier: string;
  matricule: string | null;
  comptabilite: string | null;
  personne: string | null;
  le: string;
  objet: string;
  reference: string;
}

/** Les lignes d'un texte qui tient dans sa largeur, mot à mot. */
function lignes(ctx: SKRSContext2D, texte: string, largeur: number): string[] {
  const sortie: string[] = [];
  for (const paragraphe of texte.split(/\r?\n/)) {
    let ligne = "";
    for (const mot of paragraphe.split(/\s+/).filter(Boolean)) {
      const essai = ligne ? `${ligne} ${mot}` : mot;
      if (ctx.measureText(essai).width <= largeur || !ligne) ligne = essai;
      else {
        sortie.push(ligne);
        ligne = mot;
      }
    }
    sortie.push(ligne);
  }
  return sortie;
}

/** Compose la page de la note. Pure : aucune base, aucun disque. */
export function composerLaNote(n: NoteAComposer): Buffer {
  const m = (code: string) => n.mentions[code] ?? "";
  const doc = new PDFDocument({ title: m("titre"), creator: "Malica Office" });
  let ctx = doc.beginPage(A4.largeur, A4.hauteur) as unknown as SKRSContext2D;
  const largeur = A4.largeur - 2 * MARGE;
  const x = n.sens === "rtl" ? A4.largeur - MARGE : MARGE;
  ctx.textAlign = n.sens === "rtl" ? "right" : "left";
  ctx.textBaseline = "alphabetic";
  const ecrire = (texte: string, y: number, taille: number, gras = false, couleur = ENCRE) => {
    ctx.font = police(taille, gras);
    ctx.fillStyle = couleur;
    ctx.fillText(texte, x, y);
  };
  const filet = (y: number) => {
    ctx.fillStyle = FILET;
    ctx.fillRect(MARGE, y, largeur, 0.75);
  };

  let y = MARGE + 24;
  ecrire(m("titre"), y, 20, true);
  y += 30;
  filet(y);
  y += 28;
  const champ = (cle: string, valeur: string | null) => {
    if (!valeur) return;
    ecrire(m(cle), y, 9, false, GRIS);
    y += 15;
    ecrire(valeur, y, 12);
    y += 24;
  };
  champ("dossier", n.dossier);
  champ("matricule", n.matricule);
  champ("etablie_par", [n.comptabilite, n.personne].filter(Boolean).join(" · ") || null);
  champ("le", n.le);
  champ("reference", n.reference);
  filet(y);
  y += 28;
  ecrire(m("objet"), y, 9, false, GRIS);
  y += 18;
  ctx.font = police(12);
  // Toute la justification, sur autant de pages qu'il faut : rien ne se perd au scellement.
  for (const l of lignes(ctx, n.objet, largeur)) {
    if (y > A4.hauteur - MARGE - 60) {
      doc.endPage();
      ctx = doc.beginPage(A4.largeur, A4.hauteur) as unknown as SKRSContext2D;
      ctx.textAlign = n.sens === "rtl" ? "right" : "left";
      ctx.textBaseline = "alphabetic";
      ctx.font = police(12);
      y = MARGE + 24;
    }
    ecrire(l, y, 12);
    y += 17;
  }
  ctx.font = police(9);
  let bas = A4.hauteur - MARGE - 24;
  filet(bas - 16);
  for (const l of lignes(ctx, m("mention"), largeur)) {
    ecrire(l, bas, 9, false, GRIS);
    bas += 12;
  }
  doc.endPage();
  return doc.close();
}

/** Ce que la base dit de la pièce, du dossier et de qui établit : sous l'appelant. */
export async function lireLaNote(
  db: Requete,
  pieceId: string,
  langue: string,
): Promise<Omit<NoteAComposer, "objet"> | null> {
  const { rows } = await db.query<{
    dossier: string;
    matricule: string | null;
    comptabilite: string | null;
    personne: string | null;
    etablie: boolean;
    scellee: boolean;
  }>(
    `select o.name as dossier, o.legal_id as matricule,
            c.name as comptabilite, d.par_nom as personne,
            coalesce(t.etabli_par_malica, false) as etablie,
            p.sha256 is not null as scellee
       from pieces_v p
       join organizations_v o on o.id = p.tenant_id
       left join collab.documents_deposes d on d.piece_id = p.id
       left join organizations_v c on c.id = d.cabinet_org_id
       left join ref.document_types t on t.code = p.document_kind
      where p.id = $1`,
    [pieceId],
  );
  const r = rows[0];
  if (!r || !r.etablie || r.scellee) return null;
  const { rows: libelles } = await db.query<{ key: string; locale: string; value: string }>(
    `select key, locale, value from ref.labels
      where ns = 'note_justificative' and locale = any($1::text[])`,
    [[langue, "fr"]],
  );
  const dans = (locale: string) =>
    Object.fromEntries(libelles.filter((l) => l.locale === locale).map((l) => [l.key, l.value]));
  const voulues = dans(langue);
  const retenue = Object.values(voulues).every(saitEcrire) ? langue : "fr";
  const fuseau = await fuseauDeLaPersonne(db);
  const { rows: instant } = await db.query<{ le: string }>(
    `select to_char(now() at time zone $1::text, 'DD/MM/YYYY HH24:MI') as le`,
    [fuseau],
  );
  return {
    mentions: dans(retenue),
    sens: retenue === "ar" ? "rtl" : "ltr",
    dossier: r.dossier,
    matricule: r.matricule,
    comptabilite: r.comptabilite,
    personne: r.personne,
    le: instant[0]!.le,
    reference: pieceId,
  };
}

/**
 * L'empreinte d'une note déjà scellée, sous l'appelant : une seconde demande (la réponse de la
 * première perdue) retrouve la note faite, sans la recomposer ni la réécrire.
 */
export async function empreinteDeLaNoteScellee(
  db: Requete,
  pieceId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ sha256: string }>(
    `select p.sha256
       from pieces_v p
       join ref.document_types t on t.code = p.document_kind and t.etabli_par_malica
      where p.id = $1 and p.sha256 is not null`,
    [pieceId],
  );
  return rows[0]?.sha256 ?? null;
}

/**
 * `POST /pieces/:id/note-justificative` : compose la note d'une pièce que Malica établit, pas
 * encore scellée, et la scelle. Déjà scellée, elle rend son empreinte (200) ; 404 pour une pièce
 * que l'appelant ne voit pas ou qui n'est pas une note.
 */
export async function etablirLaNote(req: Request, res: Response): Promise<void> {
  const lu = DEMANDE.safeParse(req.body);
  const pieceId = req.params["id"] ?? "";
  if (!lu.success) {
    res.status(400).json({ erreur: "refus.note_justificative.objet" });
    return;
  }
  const note = await sousLAppelant(req, (db) => lireLaNote(db, pieceId, lu.data.langue)).catch(
    () => null,
  );
  if (!note) {
    const deja = await sousLAppelant(req, (db) => empreinteDeLaNoteScellee(db, pieceId)).catch(
      () => null,
    );
    if (deja) res.status(200).json({ pieceId, sha256: deja });
    else res.status(404).json({ erreur: "refus.note_justificative.introuvable" });
    return;
  }
  const octets = composerLaNote({ ...note, objet: lu.data.objet });
  const scelle = await scellerDesOctetsComposes(req, pieceId, octets);
  if (!scelle) {
    res.status(404).json({ erreur: "refus.note_justificative.introuvable" });
    return;
  }
  res.status(201).json({ pieceId, sha256: scelle.sha256 });
}
