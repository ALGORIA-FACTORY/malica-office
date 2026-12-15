/**
 * Les octets d'un fichier exporté, tel que le serveur le remet : du texte en UTF-8, ou un
 * classeur Excel dont les octets voyagent en base 64 (`base64`).
 */
import type { ExportGenere } from "@malica/socle/ports/repositories";

export function octetsDUnExport(
  e: Pick<ExportGenere, "contenu" | "base64">,
): Uint8Array<ArrayBuffer> {
  if (!e.base64) return new TextEncoder().encode(e.contenu);
  const binaire = atob(e.contenu);
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  return octets;
}
