/**
 * L'écriture d'un avoir lié à sa facture (réglage `avoirs.traitement` =
 * `lie_facture`, décision du CEO du 31 octobre 2026). Les comptes viennent de
 * l'écriture de la facture, passés ici comme la base les rend ; les montants,
 * de ce que l'avoir imprime.
 */
import { describe, expect, it } from "vitest";

import {
  avecLeNouveauTimbre,
  ecritureDAvoir,
  horsDeLaReprise,
  leTimbreConcorde,
  type LigneDeLaFacture,
} from "../ecriture-d-avoir.ts";

const ligne = (
  account_code: string,
  nature: LigneDeLaFacture["nature"],
  debit: string,
  credit: string,
  tax_code: string | null = null,
  droit_code: string | null = null,
): LigneDeLaFacture => ({
  account_code,
  libelle: `ligne ${account_code}`,
  debit,
  credit,
  tax_code,
  nature,
  droit_code,
});

/** Un achat à deux taux, deux bases au même taux, un droit : l'écriture de la facture. */
const ACHAT: LigneDeLaFacture[] = [
  ligne("606", "base", "600.000", "0", "TVA19"),
  ligne("622", "base", "400.000", "0", "TVA19"),
  ligne("601", "base", "500.000", "0", "TVA07"),
  ligne("4366", "tva", "190.000", "0", "TVA19"),
  ligne("4366", "tva", "35.000", "0", "TVA07"),
  ligne("6654", "droit", "1.000", "0", null, "DROIT_TIMBRE"),
  ligne("401", "tiers", "0", "1726.000"),
];

const avoir = (
  bases: Array<{ code: string; ht: string; tva: string }>,
  ttc: string,
  ecriture: "selon_avoir" | "extourne" | "rabais" = "selon_avoir",
  lignes = ACHAT,
  droits: Array<{ code: string; montant: string }> = [],
  droitsDeLaFacture: Array<{ code: string; libelle: string; montant: string }> = [],
  dejaRepris: LigneDeLaFacture[] = [],
) =>
  ecritureDAvoir({
    pieceId: "00000000-0000-4000-8000-000000000001",
    sens: "facture_achat",
    date: "2026-10-20",
    devise: "TND",
    decimales: 3,
    facture: { journal: "ACH", lignes },
    avoir: { bases, droits, ttc },
    ecriture,
    // Le préfixe du pack, tel que `ref.comptes_de_rabais` le porte.
    compteDeRabais: (c) => (c.startsWith("60") ? "609" : null),
    contrepartie: "FOURNISSEUR D'ESSAI",
    reference: "AV-1",
    droitsDeLaFacture,
    dejaRepris,
  });

const lignes = (r: ReturnType<typeof avoir>) =>
  r.ok ? r.lignes.map((l) => [l.account_code, l.debit, l.credit, l.tax_code]) : r.refus;

describe("l'écriture d'un avoir lié à sa facture", () => {
  it("partiel sur un taux : au prorata des bases du taux, plus forts restes, la TVA imprimée", () => {
    // 100,001 de base à 19 % sur 606 (600) et 622 (400) : 60,001 / 40,000.
    const r = avoir([{ code: "TVA19", ht: "100.001", tva: "19.000" }], "119.001", "extourne");
    expect(lignes(r)).toEqual([
      ["606", "0", "60.001", "TVA19"],
      ["622", "0", "40.000", "TVA19"],
      ["4366", "0", "19.000", "TVA19"],
      ["401", "119.001", "0", null],
    ]);
    expect(r.ok && r.traitement).toBe("extourne");
    expect(r.ok && r.pivot.totals).toEqual({ debit: "119.001", credit: "119.001" });
  });

  it("le rabais : une base 60 au compte des RRR, une base sans compte de RRR sur elle-même", () => {
    const r = avoir([{ code: "TVA19", ht: "100.000", tva: "19.000" }], "119.000", "rabais");
    expect(lignes(r)).toEqual([
      ["609", "0", "60.000", "TVA19"],
      ["622", "0", "40.000", "TVA19"],
      ["4366", "0", "19.000", "TVA19"],
      ["401", "119.000", "0", null],
    ]);
  });

  it("selon l'avoir : total, l'extourne exacte de la facture", () => {
    const r = avoir(
      [
        { code: "TVA19", ht: "1000.000", tva: "190.000" },
        { code: "TVA07", ht: "500.000", tva: "35.000" },
      ],
      "1726.000",
      "selon_avoir",
      ACHAT,
      [{ code: "DROIT_TIMBRE", montant: "1.000" }],
    );
    expect(r.ok && r.traitement).toBe("extourne");
    expect(lignes(r)).toEqual([
      ["606", "0", "600.000", "TVA19"],
      ["622", "0", "400.000", "TVA19"],
      ["4366", "0", "190.000", "TVA19"],
      ["601", "0", "500.000", "TVA07"],
      ["4366", "0", "35.000", "TVA07"],
      ["6654", "0", "1.000", null],
      ["401", "1726.000", "0", null],
    ]);
  });

  it("une TVA que la facture n'a pas déduite retourne à la base", () => {
    const sansTva = [ligne("601", "base", "1190.000", "0"), ligne("401", "tiers", "0", "1190.000")];
    const r = avoir(
      [{ code: "TVA19", ht: "100.000", tva: "19.000" }],
      "119.000",
      "extourne",
      sansTva,
    );
    expect(lignes(r)).toEqual([
      ["601", "0", "119.000", "TVA19"],
      ["401", "119.000", "0", null],
    ]);
  });

  it("refuse ce qui excède la facture, au total ou sur un taux, et ce qu'elle n'a pas", () => {
    expect(avoir([{ code: "TVA19", ht: "2000.000", tva: "380.000" }], "2380.000").ok).toBe(false);
    expect(lignes(avoir([{ code: "TVA07", ht: "600.000", tva: "42.000" }], "642.000"))).toBe(
      "avoir_excede_la_facture",
    );
    expect(lignes(avoir([{ code: "TVA13", ht: "10.000", tva: "1.300" }], "11.300"))).toBe(
      "avoir_hors_facture",
    );
    expect(
      lignes(
        avoir([{ code: "TVA19", ht: "10.000", tva: "1.900" }], "12.900", "extourne", ACHAT, [
          { code: "FODEC", montant: "1.000" },
        ]),
      ),
    ).toBe("avoir_hors_facture");
  });

  it("refuse un avoir qui ne tient pas, et une facture qui ne se lit pas comme une facture", () => {
    expect(lignes(avoir([{ code: "TVA19", ht: "100.000", tva: "19.000" }], "120.000"))).toBe(
      "avoir_desequilibre",
    );
    const aRebours = [ligne("601", "base", "100.000", "0"), ligne("401", "tiers", "100.000", "0")];
    expect(
      lignes(
        avoir([{ code: "TVA19", ht: "10.000", tva: "0.000" }], "10.000", "extourne", aRebours),
      ),
    ).toBe("facture_illisible");
  });

  /*
   * Revue de #161 : chaque ligne de l'avoir se comparait à TOUTE la TVA du
   * taux, sans déduire ce que les lignes précédentes du même taux avaient
   * déjà repris. Deux lignes à 19 % de 600 / 114 reprenaient 228 de TVA sur
   * une facture qui n'en porte que 190, sous la borne du total (1 428 ≤ 1 725).
   */
  it("deux lignes au même taux se cumulent : l'avoir ne reprend jamais plus que la facture sur un taux", () => {
    const sansDroit = ACHAT.filter((l) => l.nature !== "droit").map((l) =>
      l.nature === "tiers" ? { ...l, credit: "1725.000" } : l,
    );
    const deuxFois = { code: "TVA19", ht: "600.000", tva: "114.000" };
    expect(lignes(avoir([deuxFois, deuxFois], "1428.000", "extourne", sansDroit))).toBe(
      "avoir_excede_la_facture",
    );
    // La base aussi : 2 × 600 de HT à 19 % sur 1 000.
    expect(
      lignes(
        avoir(
          [
            { code: "TVA19", ht: "600.000", tva: "0.000" },
            { code: "TVA19", ht: "600.000", tva: "0.000" },
          ],
          "1200.000",
          "extourne",
          sansDroit,
        ),
      ),
    ).toBe("avoir_excede_la_facture");
    // Sous la facture, deux lignes du même taux valent une ligne de leur somme.
    const enDeux = avoir(
      [
        { code: "TVA19", ht: "60.001", tva: "11.400" },
        { code: "TVA19", ht: "40.000", tva: "7.600" },
      ],
      "119.001",
      "extourne",
    );
    const enUne = avoir([{ code: "TVA19", ht: "100.001", tva: "19.000" }], "119.001", "extourne");
    expect(lignes(enDeux)).toEqual(lignes(enUne));
  });

  it("deux codes qui partagent les mêmes bases sans code : leur solde se partage, il ne se recompte pas", () => {
    // Une facture dont les bases ne portent pas de code, à deux taux.
    const facture = [
      ligne("601", "base", "1000.000", "0"),
      ligne("4366", "tva", "95.000", "0", "TVA19"),
      ligne("4366", "tva", "35.000", "0", "TVA07"),
      ligne("401", "tiers", "0", "1130.000"),
    ];
    expect(
      lignes(
        avoir(
          [
            { code: "TVA19", ht: "600.000", tva: "0.000" },
            { code: "TVA07", ht: "500.000", tva: "0.000" },
          ],
          "1100.000",
          "extourne",
          facture,
        ),
      ),
    ).toBe("avoir_excede_la_facture");
  });

  /*
   * Revue de #161 : le FODEC d'un achat porté au COÛT (`fodec.traitement` =
   * `par_article_au_cout`, `droitsAuCout`) prend le compte de la charge ; sa
   * ligne se range « base », et l'avoir qui le reprend était refusé
   * (`avoir_hors_facture`), même en extourne exacte. La lecture de la facture
   * dit le droit, son libellé et son montant : sa ligne se retrouve.
   */
  const AU_COUT: LigneDeLaFacture[] = [
    { ...ligne("607", "base", "1000.000", "0"), libelle: "FOURNISSEUR D'ESSAI" },
    { ...ligne("607", "base", "10.000", "0"), libelle: "FODEC" },
    ligne("4366", "tva", "191.900", "0", "TVA19"),
    ligne("401", "tiers", "0", "1201.900"),
  ];
  const FODEC_LU = [{ code: "FODEC", libelle: "FODEC", montant: "10.000" }];
  const AVOIR_TOTAL = [{ code: "TVA19", ht: "1000.000", tva: "191.900" }];

  it("le FODEC porté au coût : l'extourne exacte, sa ligne retrouvée par la lecture de la facture", () => {
    const r = avoir(
      AVOIR_TOTAL,
      "1201.900",
      "selon_avoir",
      AU_COUT,
      [{ code: "FODEC", montant: "10.000" }],
      FODEC_LU,
    );
    expect(r.ok && r.traitement).toBe("extourne");
    expect(r.ok && r.reserves).toEqual([]);
    expect(r.ok && r.lignes.map((l) => [l.account_code, l.libelle, l.debit, l.credit])).toEqual([
      ["607", "FOURNISSEUR D'ESSAI", "0", "1000.000"],
      ["4366", "ligne 4366", "0", "191.900"],
      ["607", "FODEC", "0", "10.000"],
      ["401", "ligne 401", "1201.900", "0"],
    ]);
    // Partiel, le droit se réduit sur SA ligne, la base sur la sienne.
    const partiel = avoir(
      [{ code: "TVA19", ht: "100.000", tva: "19.190" }],
      "120.190",
      "extourne",
      AU_COUT,
      [{ code: "FODEC", montant: "1.000" }],
      FODEC_LU,
    );
    expect(partiel.ok && partiel.lignes.map((l) => [l.libelle, l.debit, l.credit])).toEqual([
      ["FOURNISSEUR D'ESSAI", "0", "100.000"],
      ["ligne 4366", "0", "19.190"],
      ["FODEC", "0", "1.000"],
      ["ligne 401", "120.190", "0"],
    ]);
    // Plus que le droit de la facture : refusé.
    expect(
      lignes(
        avoir(
          [{ code: "TVA19", ht: "10.000", tva: "1.900" }],
          "23.900",
          "extourne",
          AU_COUT,
          [{ code: "FODEC", montant: "12.000" }],
          FODEC_LU,
        ),
      ),
    ).toBe("avoir_excede_la_facture");
  });

  it("le FODEC au coût que rien ne retrouve : l'extourne exacte se propose, avec sa réserve ; un partiel se refuse", () => {
    // Le cabinet a renommé la ligne : la lecture ne la désigne plus.
    const renommee = AU_COUT.map((l) => (l.libelle === "FODEC" ? { ...l, libelle: "Droits" } : l));
    const r = avoir(
      AVOIR_TOTAL,
      "1201.900",
      "selon_avoir",
      renommee,
      [{ code: "FODEC", montant: "10.000" }],
      FODEC_LU,
    );
    expect(r.ok && r.reserves).toEqual([{ code: "droit_au_cout", droit: "FODEC" }]);
    expect(r.ok && r.lignes.map((l) => [l.libelle, l.debit, l.credit])).toEqual([
      ["FOURNISSEUR D'ESSAI", "0", "1000.000"],
      ["Droits", "0", "10.000"],
      ["ligne 4366", "0", "191.900"],
      ["ligne 401", "1201.900", "0"],
    ]);
    expect(
      lignes(
        avoir(
          [{ code: "TVA19", ht: "100.000", tva: "19.190" }],
          "120.190",
          "extourne",
          renommee,
          [{ code: "FODEC", montant: "1.000" }],
          FODEC_LU,
        ),
      ),
    ).toBe("droit_au_cout_non_attribue");
    // Un droit que la lecture de la facture ne porte pas reste hors facture.
    expect(
      lignes(
        avoir(AVOIR_TOTAL, "1201.900", "selon_avoir", renommee, [
          { code: "FODEC", montant: "10.000" },
        ]),
      ),
    ).toBe("avoir_hors_facture");
  });

  it("le FODEC au coût que rien ne retrouve : chaque composante de l'avoir doit être celle de la facture", () => {
    // Revue de #169 : le repli ne comparait que le total et des TVA. Un avoir
    // HT 990, FODEC 20, même TVA et même total s'extournait aux montants de
    // la facture, sans rien dire du droit excédentaire.
    const renommee = AU_COUT.map((l) => (l.libelle === "FODEC" ? { ...l, libelle: "Droits" } : l));
    const repli = (
      bases: Array<{ code: string; ht: string; tva: string }>,
      droits: Array<{ code: string; montant: string }>,
      ttc = "1201.900",
    ) => lignes(avoir(bases, ttc, "selon_avoir", renommee, droits, FODEC_LU));
    expect(
      repli(
        [{ code: "TVA19", ht: "990.000", tva: "191.900" }],
        [{ code: "FODEC", montant: "20.000" }],
      ),
    ).toBe("avoir_excede_la_facture");
    // Le droit en moins, la base en plus : la part du droit ne se devine pas.
    expect(
      repli(
        [{ code: "TVA19", ht: "1005.000", tva: "191.900" }],
        [{ code: "FODEC", montant: "5.000" }],
      ),
    ).toBe("droit_au_cout_non_attribue");
    // Un taux que la facture n'a pas, même au même total.
    expect(
      repli(
        [
          { code: "TVA19", ht: "1000.000", tva: "181.900" },
          { code: "TVA07", ht: "0.000", tva: "10.000" },
        ],
        [{ code: "FODEC", montant: "10.000" }],
      ),
    ).toBe("avoir_hors_facture");
    // La TVA de la facture qui manque à l'avoir, rendue à la base.
    expect(
      repli(
        [{ code: "TVA19", ht: "1191.900", tva: "0.000" }],
        [{ code: "FODEC", montant: "10.000" }],
      ),
    ).toBe("droit_au_cout_non_attribue");
  });

  it("le FODEC au coût fondu dans la base codée de son taux : l'extourne exacte se propose", () => {
    // Revue de #173 : le cabinet a fondu le droit dans la ligne de charge
    // codée (base TVA19 1 010). L'avoir qui imprime HT 1 000, FODEC 10 et la
    // même TVA reprend toute la facture ; il était refusé, la base codée
    // comparée à la seule HT.
    const fondue: LigneDeLaFacture[] = [
      { ...ligne("607", "base", "1010.000", "0", "TVA19"), libelle: "FOURNISSEUR D'ESSAI" },
      ligne("4366", "tva", "191.900", "0", "TVA19"),
      ligne("401", "tiers", "0", "1201.900"),
    ];
    const fodec = (montant: string) => [{ code: "FODEC", montant }];
    const r = avoir(AVOIR_TOTAL, "1201.900", "selon_avoir", fondue, fodec("10.000"), FODEC_LU);
    expect(r.ok && r.reserves).toEqual([{ code: "droit_au_cout", droit: "FODEC" }]);
    expect(r.ok && r.lignes.map((l) => [l.account_code, l.debit, l.credit, l.tax_code])).toEqual([
      ["607", "0", "1010.000", "TVA19"],
      ["4366", "0", "191.900", "TVA19"],
      ["401", "1201.900", "0", null],
    ]);
    // Le droit fondu ne compte qu'une fois, et pour son montant : le reste
    // de chaque composante se vérifie comme avant.
    expect(
      lignes(
        avoir(
          [{ code: "TVA19", ht: "990.000", tva: "191.900" }],
          "1201.900",
          "selon_avoir",
          fondue,
          fodec("20.000"),
          FODEC_LU,
        ),
      ),
    ).toBe("avoir_excede_la_facture");
    expect(
      lignes(
        avoir(
          [{ code: "TVA19", ht: "1005.000", tva: "191.900" }],
          "1201.900",
          "selon_avoir",
          fondue,
          fodec("5.000"),
          FODEC_LU,
        ),
      ),
    ).toBe("droit_au_cout_non_attribue");
    // Moins que la base, même droit compté : la part manquante ne se devine pas.
    expect(
      lignes(
        avoir(
          [{ code: "TVA19", ht: "995.000", tva: "191.900" }],
          "1196.900",
          "extourne",
          fondue,
          fodec("10.000"),
          FODEC_LU,
        ),
      ),
    ).toBe("droit_au_cout_non_attribue");
  });

  /*
   * MAL-05 (audit du 9 décembre 2026) : la borne « l'avoir n'excède pas sa
   * facture » se comparait à TOUTE la facture, sans déduire les avoirs déjà
   * comptabilisés sur elle. Deux avoirs totaux, de numéros distincts, se
   * proposaient et se validaient tous deux : la charge et la TVA extournées
   * deux fois. Ce qu'un avoir vivant a repris n'est plus disponible.
   */
  describe("après un avoir déjà comptabilisé sur la même facture", () => {
    /** L'extourne exacte de ACHAT, telle qu'un premier avoir l'a inscrite. */
    const EXTOURNE: LigneDeLaFacture[] = ACHAT.map((l) => ({
      ...l,
      debit: l.credit,
      credit: l.debit,
    }));
    const TOTAL = [
      { code: "TVA19", ht: "1000.000", tva: "190.000" },
      { code: "TVA07", ht: "500.000", tva: "35.000" },
    ];
    const TIMBRE = [{ code: "DROIT_TIMBRE", montant: "1.000" }];

    it("un second avoir total se refuse : la facture est déjà entièrement reprise", () => {
      expect(lignes(avoir(TOTAL, "1726.000", "selon_avoir", ACHAT, TIMBRE, [], EXTOURNE))).toBe(
        "avoir_excede_la_facture",
      );
      // Sans le premier, le même avoir se propose (témoin).
      expect(avoir(TOTAL, "1726.000", "selon_avoir", ACHAT, TIMBRE).ok).toBe(true);
    });

    it("un second partiel qui tient dans ce qui reste se propose, au prorata du reste", () => {
      // Un premier rabais de 100 / 19 sur le taux à 19 %, au compte des RRR.
      const rabais = [
        ligne("609", "base", "0", "100.000", "TVA19"),
        ligne("4366", "tva", "0", "19.000", "TVA19"),
        ligne("401", "tiers", "119.000", "0"),
      ];
      const r = avoir(
        [{ code: "TVA19", ht: "100.000", tva: "19.000" }],
        "119.000",
        "rabais",
        ACHAT,
        [],
        [],
        rabais,
      );
      expect(lignes(r)).toEqual([
        ["609", "0", "60.000", "TVA19"],
        ["622", "0", "40.000", "TVA19"],
        ["4366", "0", "19.000", "TVA19"],
        ["401", "119.000", "0", null],
      ]);
    });

    it("la borne tient par taux et par droit, pas seulement au total", () => {
      // 900 / 171 déjà repris à 19 % : il n'y reste que 100 / 19.
      const premier = [
        ligne("606", "base", "0", "540.000", "TVA19"),
        ligne("622", "base", "0", "360.000", "TVA19"),
        ligne("4366", "tva", "0", "171.000", "TVA19"),
        ligne("401", "tiers", "1071.000", "0"),
      ];
      expect(
        lignes(
          avoir(
            [{ code: "TVA19", ht: "200.000", tva: "38.000" }],
            "238.000",
            "extourne",
            ACHAT,
            [],
            [],
            premier,
          ),
        ),
      ).toBe("avoir_excede_la_facture");
      // Le timbre déjà extourné ne s'extourne pas deux fois.
      const timbre = [
        ligne("6654", "droit", "0", "1.000", null, "DROIT_TIMBRE"),
        ligne("401", "tiers", "1.000", "0"),
      ];
      expect(
        lignes(
          avoir(
            [{ code: "TVA07", ht: "100.000", tva: "7.000" }],
            "108.000",
            "extourne",
            ACHAT,
            TIMBRE,
            [],
            timbre,
          ),
        ),
      ).toBe("avoir_excede_la_facture");
    });

    it("une ligne déjà reprise qu'aucune ligne de la facture ne porte : refusée, jamais ignorée", () => {
      const etranger = [
        ligne("601", "base", "0", "10.000", "TVA13"),
        ligne("401", "tiers", "10.000", "0"),
      ];
      expect(
        lignes(
          avoir(
            [{ code: "TVA19", ht: "10.000", tva: "1.900" }],
            "11.900",
            "extourne",
            ACHAT,
            [],
            [],
            etranger,
          ),
        ),
      ).toBe("avoir_hors_facture");
    });
  });

  it("une TVA laissée au coût s'y reprend, sous son code et son motif, jamais en déductible", () => {
    const auCout = (motif: string, taxe: boolean, codeLu: string | null = "TVA19") => ({
      auCout: { motif, taxe, codeLu },
    });
    const voiture = (codeLu: string | null) => [
      { ...ligne("615", "base", "200.000", "0", "ND"), ...auCout("VOITURE", false, codeLu) },
      {
        ...ligne("615", "base", "38.000", "0", "ND"),
        libelle: "TVA",
        ...auCout("VOITURE", true, codeLu),
      },
      ligne("401", "tiers", "0", "238.000"),
    ];
    const demi = [{ code: "TVA19", ht: "100.000", tva: "19.000" }];
    const reprise = (r: ReturnType<typeof avoir>) =>
      r.ok ? r.lignes.map((l) => [l.credit, l.tax_code, l.motif_tva, l.code_lu]) : r.refus;
    // Saisie par la comptabilité, l'écriture ne dit pas le code imprimé : l'avoir le dit.
    for (const codeLu of ["TVA19", null])
      expect(reprise(avoir(demi, "119.000", "extourne", voiture(codeLu)))).toEqual([
        ["100.000", "ND", "VOITURE", "TVA19"],
        ["19.000", "ND", "VOITURE", "TVA19"],
        ["0", null, undefined, undefined],
      ]);
    // Déjà repris par un autre avoir : la taxe et le hors taxe sortent chacun de leur ligne.
    const repris = voiture("TVA19").map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
    expect(reprise(avoir(demi, "119.000", "extourne", voiture("TVA19"), [], [], repris))).toBe(
      "avoir_excede_la_facture",
    );

    // Un assujetti partiel à 60 % : la TVA de l'avoir se reprend dans la même proportion.
    const partiel = [
      ligne("606", "base", "1000.000", "0", "TVA19"),
      { ...ligne("606", "base", "76.000", "0", "ND"), libelle: "TVA", ...auCout("PRORATA", true) },
      ligne("4366", "tva", "114.000", "0", "TVA19"),
      ligne("401", "tiers", "0", "1190.000"),
    ];
    expect(lignes(avoir(demi, "119.000", "extourne", partiel))).toEqual([
      ["606", "0", "100.000", "TVA19"],
      ["4366", "0", "11.400", "TVA19"],
      ["606", "0", "7.600", "ND"],
      ["401", "119.000", "0", null],
    ]);
  });
});

/*
 * Règle du dirigeant (13 décembre 2026, CDET art. 117 et 119) : le droit de timbre est exigible
 * à l'émission de la facture ; l'avoir ne le reprend jamais d'office.
 */
describe("le timbre d'un avoir ne s'extourne pas seul", () => {
  const PAR_PIECE = new Set(["DROIT_TIMBRE"]);

  it("hors de la reprise : le droit par pièce retiré, le TTC au net crédité, rien d'autre", () => {
    const droits = [
      { code: "DROIT_TIMBRE", montant: "1.000" },
      { code: "FODEC", montant: "12.346" },
    ];
    expect(horsDeLaReprise({ droits, ttc: "1484.818" }, PAR_PIECE, 3)).toEqual({
      droits: [{ code: "FODEC", montant: "12.346" }],
      ttc: "1483.818",
      retires: [{ code: "DROIT_TIMBRE", montant: "1.000" }],
    });
    // Sans timbre imprimé, rien ne change.
    expect(horsDeLaReprise({ droits: [], ttc: "1725.000" }, PAR_PIECE, 3)).toEqual({
      droits: [],
      ttc: "1725.000",
      retires: [],
    });
  });

  it("l'avoir total hors timbre reste une extourne, équilibrée, sans ligne de timbre", () => {
    const r = ecritureDAvoir({
      pieceId: "00000000-0000-4000-8000-000000000001",
      sens: "facture_achat",
      date: "2026-10-20",
      devise: "TND",
      decimales: 3,
      facture: { journal: "ACH", lignes: ACHAT },
      avoir: {
        bases: [
          { code: "TVA19", ht: "1000.000", tva: "190.000" },
          { code: "TVA07", ht: "500.000", tva: "35.000" },
        ],
        droits: [],
        ttc: "1725.000",
      },
      ecriture: "selon_avoir",
      compteDeRabais: (c) => (c.startsWith("60") ? "609" : null),
      contrepartie: "FOURNISSEUR D'ESSAI",
      reference: "AV-1",
      droitsDeLaFacture: [],
      dejaRepris: [],
      horsReprise: PAR_PIECE,
    });
    expect(r.ok && r.traitement).toBe("extourne");
    expect(r.ok && r.lignes.some((l) => l.account_code === "6654")).toBe(false);
    expect(r.ok && r.pivot.totals).toEqual({ debit: "1725.000", credit: "1725.000" });
  });

  it("la concordance : le signe de chaque timbre imprimé est celui que la qualification suppose", () => {
    const compris = [{ montant: "1.000" }];
    const retranche = [{ montant: "-1.000" }];
    expect(leTimbreConcorde(compris, 1, 3)).toBe(true);
    expect(leTimbreConcorde(compris, 0, 3)).toBe(false);
    expect(leTimbreConcorde(compris, -1, 3)).toBe(false);
    expect(leTimbreConcorde(retranche, -1, 3)).toBe(true);
    expect(leTimbreConcorde(retranche, 1, 3)).toBe(false);
    // Des signes mêlés : le sens est ambigu, rien ne concorde.
    for (const signe of [-1, 0, 1] as const)
      expect(leTimbreConcorde([...compris, ...retranche], signe, 3)).toBe(false);
  });

  it("le nouveau timbre : au côté du tiers, le tiers réduit d'autant, les totaux inchangés", () => {
    const r = avoir(
      [
        { code: "TVA19", ht: "1000.000", tva: "190.000" },
        { code: "TVA07", ht: "500.000", tva: "35.000" },
      ],
      "1725.000",
    );
    if (!r.ok) throw new Error(r.refus);
    const q = avecLeNouveauTimbre(r, {
      tiers: "401",
      droits: [{ compte: "6654", libelle: "Timbre", montant: "-1.000" }],
      decimales: 3,
    });
    expect(q && q.lignes.filter((l) => ["401", "6654"].includes(l.account_code))).toEqual([
      expect.objectContaining({ account_code: "401", debit: "1724.000", credit: "0" }),
      expect.objectContaining({ account_code: "6654", debit: "1.000", credit: "0" }),
    ]);
    expect(q && q.pivot.totals).toEqual(r.pivot.totals);
    const debit = (ls: ReadonlyArray<{ debit: string }>) =>
      ls.reduce((s, l) => s + Math.round(Number(l.debit) * 1000), 0);
    const credit = (ls: ReadonlyArray<{ credit: string }>) =>
      ls.reduce((s, l) => s + Math.round(Number(l.credit) * 1000), 0);
    expect(debit(q!.pivot.lines)).toBe(credit(q!.pivot.lines));
    expect(debit(q!.lignes)).toBe(1725000);
    // Sans tiers unique, ou un droit qui l'épuiserait : rien ne se compose.
    expect(
      avecLeNouveauTimbre(r, {
        tiers: "411",
        droits: [{ compte: "6654", libelle: "T", montant: "1.000" }],
        decimales: 3,
      }),
    ).toBeNull();
    expect(
      avecLeNouveauTimbre(r, {
        tiers: "401",
        droits: [{ compte: "6654", libelle: "T", montant: "1725.000" }],
        decimales: 3,
      }),
    ).toBeNull();
  });
});
