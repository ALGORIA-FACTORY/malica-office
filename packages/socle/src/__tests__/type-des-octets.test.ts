/**
 * Le type d'un fichier lu dans ses octets, jamais dans son nom (`type-des-octets.ts`) : PDF, images
 * admises, et refus de tout le reste. Le serveur s'en sert pour refuser un dépôt menteur et l'écran
 * pour ouvrir l'original avec son vrai type.
 */
import { describe, expect, it } from "vitest";

import { typeDesOctets } from "../type-des-octets.ts";

const octets = (...x: Array<number | string>) =>
  new Uint8Array(
    x.flatMap((v) => (typeof v === "string" ? [...v].map((c) => c.charCodeAt(0)) : [v])),
  );

describe("le type d'un fichier se lit dans ses octets", () => {
  it("un PDF, même précédé de quelques octets", () => {
    expect(typeDesOctets(octets("%PDF-1.3\n"))).toBe("application/pdf");
    expect(typeDesOctets(octets(0x0a, 0x0a, "%PDF-1.7"))).toBe("application/pdf");
  });
  it("les images admises", () => {
    expect(typeDesOctets(octets(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(typeDesOctets(octets(0x89, "PNG\r\n", 0x1a, "\n"))).toBe("image/png");
    expect(typeDesOctets(octets("RIFF", 0, 0, 0, 0, "WEBP"))).toBe("image/webp");
    expect(typeDesOctets(octets(0, 0, 0, 0x18, "ftypheic"))).toBe("image/heic");
  });
  it("tout le reste n'a pas de type, même court", () => {
    expect(typeDesOctets(octets("<html>"))).toBeNull();
    expect(typeDesOctets(new Uint8Array())).toBeNull();
  });
});
