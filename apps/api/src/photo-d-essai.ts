/**
 * Une photo d'essai et son orientation EXIF : quatre quartiers de couleur (rouge, bleu en
 * haut ; vert, jaune en bas), et un segment EXIF minimal qui dit au décodeur de la tourner.
 * Pour éprouver que ce qui lit une photo la lit redressée, comme le second lecteur
 * (`ImageOps.exif_transpose`, `infra/ocr/service.py`).
 */
import { createCanvas } from "@napi-rs/canvas";

/** Quatre quartiers de 100 × 50 : rouge, bleu en haut ; vert, jaune en bas. */
export async function quartiers(): Promise<Buffer> {
  const toile = createCanvas(200, 100);
  const ctx = toile.getContext("2d");
  for (const [couleur, x, y] of [
    ["#FF0000", 0, 0],
    ["#0000FF", 100, 0],
    ["#00FF00", 0, 50],
    ["#FFFF00", 100, 50],
  ] as const) {
    ctx.fillStyle = couleur;
    ctx.fillRect(x, y, 100, 50);
  }
  return toile.encode("jpeg", 95);
}

/** Un segment APP1 « Exif » minimal : un IFD0 qui ne porte que l'orientation. */
export function avecOrientation(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.from([
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08,
    0x00,
    0x01,
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
  const corps = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const longueur = corps.length + 2;
  const app1 = Buffer.from([0xff, 0xe1, longueur >> 8, longueur & 0xff]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, corps, jpeg.subarray(2)]);
}
