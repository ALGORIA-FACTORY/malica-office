/**
 * Les formats lisibles — montants, quantités, dates et mois dans la langue du lecteur.
 *
 * Garantit qu'un montant garde les décimales décidées par le Socle et ne perd pas un
 * chiffre sur un grand nombre, avec un vrai signe moins. Un montant ou une date absents
 * ne font jamais tomber l'écran. Un instant se lit à l'heure du lecteur et une date du
 * Socle reste son jour, sans fuseau. Il garantit aussi l'élision devant un mois, la
 * majuscule d'une initiale de phrase et le plafond « 99+ » d'un badge.
 */
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  jourDeLaPiece,
  montantASaisir,
  placeDansLaSaisie,
  compteDuBadge,
  dateEnChiffres,
  echeanceEtPeriode,
  enDebutDePhrase,
  dateEnLettres,
  deMois,
  jourCourt,
  jourEtMois,
  jourOuInstant,
  moisLocal,
  momentDeLEnvoi,
  montant,
  montantSigne,
  quantite,
} from "../lisible";

describe("un montant, dans la langue du lecteur", () => {
  it("groupe les milliers et pose la virgule française", () => {
    expect(montant("1240.500", "fr")).toBe("1\u00a0240,500");
    expect(montant("6420.000", "fr")).toBe("6\u00a0420,000");
  });

  it("garde les décimales que le Socle a décidées", () => {
    // Trois pour le dinar, deux pour l'euro : ce n'est pas l'écran qui tranche.
    expect(montant("89.000", "fr")).toBe("89,000");
    expect(montant("89.00", "fr")).toBe("89,00");
    expect(montant("89", "fr")).toBe("89");
  });

  it("ne perd pas un chiffre sur un grand nombre", () => {
    // Passer par Number() arrondirait au-delà de quinze chiffres significatifs.
    expect(montant("123456789012345678.123", "fr")).toBe(
      "123\u00a0456\u00a0789\u00a0012\u00a0345\u00a0678,123",
    );
  });

  it("marque le négatif avec un vrai signe moins", () => {
    expect(montant("-340.000", "fr")).toBe("−340,000");
  });

  it("suit la langue", () => {
    expect(montant("1240.5", "en")).toBe("1,240.5");
  });

  it("signe le positif, et lui seul", () => {
    expect(montantSigne("180.500", "fr")).toBe("+180,500");
    expect(montantSigne("-180.500", "fr")).toBe("−180,500");
    expect(montantSigne("0.000", "fr")).toBe("0,000");
  });
});

describe("une quantité n'est pas un montant", () => {
  it("retire les zéros de queue que la colonne impose", () => {
    expect(quantite("300.000", "fr-FR")).toBe("300");
    expect(quantite("1.000", "fr-FR")).toBe("1");
    expect(quantite("5.000", "fr-FR")).toBe("5");
  });

  it("garde la décimale qui compte", () => {
    expect(quantite("2.500", "fr-FR")).toBe("2,5");
    expect(quantite("0.750", "fr-FR")).toBe("0,75");
    expect(quantite("0.001", "fr-FR")).toBe("0,001");
  });

  it("groupe les milliers comme un montant", () => {
    expect(quantite("12000.000", "fr-FR")).toBe("12 000");
  });

  it("laisse un entier sans point intact", () => {
    expect(quantite("42", "fr-FR")).toBe("42");
  });

  it("ne rend jamais une chaîne vide", () => {
    expect(quantite("0.000", "fr-FR")).toBe("0");
  });

  it("suit la langue du lecteur", () => {
    expect(quantite("2.500", "en-US")).toBe("2.5");
  });
});

describe("« de » ou « d' » devant un mois", () => {
  it("élide devant une voyelle", () => {
    for (const m of ["avril", "août", "octobre"]) {
      expect(deMois(m, "fr")).toBe(`d'${m}`);
    }
  });

  it("n'élide pas devant une consonne", () => {
    for (const m of ["mars", "juin", "septembre", "décembre"]) {
      expect(deMois(m, "fr")).toBe(`de ${m}`);
    }
  });

  it("laisse les autres langues tranquilles", () => {
    expect(deMois("August", "en")).toBe("August");
    expect(deMois("أوت", "ar")).toBe("أوت");
  });
});

describe("un montant absent", () => {
  /*
   * ================================================= LE PLANTAGE DU 4 OCTOBRE
   *
   * L'écran de la pièce affichait « Cet écran n'a pas pu s'afficher » sur un
   * téléphone, sans laisser de trace. La remontée des plantages, posée le jour
   * même, a rendu la ligne exacte :
   *
   *   TypeError: Cannot read properties of null (reading 'trim')
   *       at pme.piece._pieceId-D7ZJFj8f.js:1:5517
   *
   * L'appelant se gardait de `undefined` et pas de `null`. Or le serveur rend
   * du JSON, où un montant absent vaut `null` — jamais `undefined`. La
   * signature disait `string`, et elle mentait.
   *
   * On ne corrige pas que l'appelant : le même mensonge se reproduira ailleurs.
   * Le formateur rend « rien » pour « rien », et ne lève plus.
   */
  it("ne lève pas sur null : c'est ce que le serveur envoie", () => {
    expect(() => montant(null as unknown as string, "fr")).not.toThrow();
    expect(montant(null as unknown as string, "fr")).toBe("");
  });

  it("ne lève pas sur undefined", () => {
    expect(montant(undefined as unknown as string, "fr")).toBe("");
  });

  it("rend vide sur une chaîne vide, plutôt qu'un zéro inventé", () => {
    // Afficher « 0,000 » pour un montant absent ferait croire à un montant nul.
    expect(montant("", "fr")).toBe("");
    expect(montant("   ", "fr")).toBe("");
  });

  it("une quantité absente se tait pareil", () => {
    expect(quantite(null as unknown as string, "fr")).toBe("");
  });
});

describe("le moment d'un envoi", () => {
  it("dit l'heure quand c'est aujourd'hui", () => {
    const maintenant = new Date(2026, 9, 27, 11, 0);
    const r = momentDeLEnvoi(new Date(2026, 9, 27, 10, 42).toISOString(), "fr", maintenant);
    expect(r).toEqual({ quand: "10:42", aujourdhui: true });
  });

  it("dit le jour quand ce n'est pas aujourd'hui", () => {
    const maintenant = new Date(2026, 9, 27, 9, 0);
    const r = momentDeLEnvoi(new Date(2026, 9, 26, 23, 50).toISOString(), "fr", maintenant);
    expect(r).toEqual({ quand: "26/10", aujourdhui: false });
  });
});

/*
 * Staging, 30 octobre 2026, à 00:20 à Tunis (UTC+1) : « Transmise à AUDICORP ·
 * 29/10 » sous « depuis 00:20 » — le jour lu en UTC, l'heure en local.
 */
describe("un instant se lit à l'heure du lecteur, une date telle quelle", () => {
  const fuseau = process.env["TZ"];
  beforeAll(() => {
    process.env["TZ"] = "Africa/Tunis";
  });
  afterAll(() => {
    if (fuseau === undefined) delete process.env["TZ"];
    else process.env["TZ"] = fuseau;
  });

  it("l'envoi de 00:20 à Tunis est du 30/10, comme son heure", () => {
    const envoi = "2026-10-29T23:20:00.000Z";
    expect(momentDeLEnvoi(envoi, "fr", new Date(envoi)).quand).toBe("00:20");
    expect(jourEtMois(envoi, "fr")).toBe("30/10");
    expect(jourOuInstant(envoi, "fr", { day: "2-digit", month: "short" })).toBe("30 oct.");
  });

  it("une date du Socle n'a pas de fuseau : elle reste son jour", () => {
    expect(jourEtMois("2026-10-29", "fr")).toBe("29/10");
  });

  it("dans une liste, l'année ne se dit que si ce n'est pas la nôtre", () => {
    const auj = new Date("2026-12-29T09:00:00Z");
    expect(jourCourt("2026-10-29", "fr", auj)).toBe("29/10");
    expect(jourCourt("2025-10-29", "fr", auj)).toBe("29/10/2025");
  });

  it("le mois d'un instant, à l'heure du lecteur", () => {
    expect(moisLocal(new Date("2026-10-31T23:30:00.000Z"))).toBe("2026-11");
  });
});

describe("une date du Socle ne fait jamais tomber un écran", () => {
  it("se lit en lettres, au jour du calendrier", () => {
    expect(dateEnLettres("2026-10-23", "fr")).toBe("23 octobre 2026");
    expect(dateEnLettres("2026-10-23T23:30:00Z", "fr")).toBe("23 octobre 2026");
  });

  it("absente, elle rend la phrase de l'appelant", () => {
    expect(dateEnLettres(null, "fr", "sans date limite")).toBe("sans date limite");
    expect(dateEnLettres(undefined, "fr")).toBe("");
  });

  it("illisible — « infinity » du 29 octobre 2026 —, elle s'affiche neutre sans lever", () => {
    expect(dateEnLettres("infinity", "fr")).toBe("—");
    expect(dateEnChiffres("infinity", "fr")).toBe("—");
  });
});

describe("un texte qui ouvre une phrase", () => {
  it("relève la seule initiale, pas chaque mot (« Mercredi 4 novembre »)", () => {
    expect(enDebutDePhrase("mercredi 4 novembre", "fr")).toBe("Mercredi 4 novembre");
  });

  it("laisse l'anglais tel qu'Intl l'écrit, et l'arabe sans casse", () => {
    expect(enDebutDePhrase("Wednesday, November 4", "en")).toBe("Wednesday, November 4");
    expect(enDebutDePhrase("الأربعاء 4 نوفمبر", "ar")).toBe("الأربعاء 4 نوفمبر");
  });

  it("ne casse pas sur un texte vide", () => {
    expect(enDebutDePhrase("", "fr")).toBe("");
  });

  it("sur une vraie date d'Intl, le mois reste en minuscules", () => {
    const jour = new Intl.DateTimeFormat("fr", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(new Date("2026-11-04T00:00:00Z"));
    expect(enDebutDePhrase(jour, "fr")).toBe("Mercredi 4 novembre");
  });
});

describe("le compte d'un badge", () => {
  it("reste exact jusqu'à 99", () => {
    expect(compteDuBadge(1)).toBe("1");
    expect(compteDuBadge(99)).toBe("99");
  });

  it("plafonne à « 99+ » au-delà : trois chiffres débordent la pastille", () => {
    expect(compteDuBadge(100)).toBe("99+");
    expect(compteDuBadge(1234)).toBe("99+");
  });
});

describe("la date d'une pièce lue", () => {
  it("porte son année : « 01 février » seul ne dit pas de quelle année est la quittance (OCR-38)", () => {
    expect(jourDeLaPiece("2026-02-01", "fr")).toMatch(/2026/);
    expect(jourDeLaPiece("2026-02-01", "fr")).toMatch(/01/);
  });
});

describe("un montant proposé dans un champ", () => {
  it("s'écrit dans la langue du lecteur et se relit tel quel", () => {
    expect(montantASaisir("1190.00", "fr")).toBe("1190,00");
    for (const l of ["fr", "en", "ar", "ar-TN"])
      expect(saisieDecimale(montantASaisir("1190.00", l))).toBe("1190.00");
  });
});

describe("le curseur d'un montant affiché, reporté sur le montant saisi", () => {
  it("reste après le même chiffre, dans les trois langues", () => {
    for (const l of ["fr", "en", "ar"]) {
      const affiche = montant("1234567.5", l);
      const places = [0, 1, 5, 9, 10, 11].map((p) => placeDansLaSaisie(affiche, "1234567,5", p, l));
      expect(places).toEqual([0, 1, 4, 7, 8, 9]);
    }
  });

  it("compte aussi les espaces que la personne a tapées", () => {
    expect(placeDansLaSaisie("1\u00a0500,5", "1 500,5", 5, "fr")).toBe(5);
  });
});

describe("une échéance et sa période", () => {
  it("la période reste écrite de gauche à droite après un mot arabe", () => {
    expect(echeanceEtPeriode("التصريح الشهري", "2026-11")).toBe(
      "التصريح الشهري · \u20662026-11\u2069",
    );
  });

  it("sans période, le libellé seul", () => {
    expect(echeanceEtPeriode("Bilan", null)).toBe("Bilan");
  });
});
