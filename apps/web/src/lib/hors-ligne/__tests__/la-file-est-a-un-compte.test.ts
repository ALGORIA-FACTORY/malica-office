/**
 * Un appareil, plusieurs personnes : chacune n'envoie, ne voit et ne touche que
 * ses pièces. Celles des autres attendent leur retour, intactes.
 */
import { describe, expect, it } from "vitest";

import { ErreurApi, ErreurReseau } from "@/lib/transport/erreurs";

import { depotMemoire } from "../depot";
import { nouvelElement, type ElementDeFile } from "../file";
import { creerVidage, EffacementReporte, type PortsDuVidage } from "../vidage";

const ENTREE = {
  tenantId: "t1",
  entityId: null,
  source: "photo" as const,
  vis: "personnel" as const,
  contentType: "application/pdf",
  nomFichier: "recu.pdf",
};
const octets = () => new Blob([new Uint8Array(10)], { type: "application/pdf" });

/** Une file, et un compte ouvert qu'on change à volonté. */
function banc(defauts: Partial<PortsDuVidage> = {}) {
  const depot = depotMemoire();
  const etat = { compte: "A" as string | null, enLigne: false };
  const envois: string[] = [];
  const noter = (pas: string) => void envois.push(`${etat.compte}:${pas}`);
  const v = creerVidage({
    depot,
    compte: () => etat.compte,
    enLigne: () => etat.enLigne,
    patienter: async () => {},
    ports: {
      async enregistrer(e) {
        noter(`enregistrer ${e.cle}`);
        return `piece-${e.cle}`;
      },
      async deposerOctets(pieceId) {
        noter(`deposer ${pieceId}`);
      },
      async demanderLaLecture(pieceId) {
        noter(`lire ${pieceId}`);
      },
      async effacerLaPieceVide(pieceId) {
        noter(`effacer ${pieceId}`);
      },
      ...defauts,
    },
  });
  /** Un élément rangé avant que la file retienne le compte. */
  const ancien = (cle: string, plus: Partial<ElementDeFile> = {}) =>
    depot.ecrire({ ...nouvelElement({ ...ENTREE, cle, taille: 10 }, 0), ...plus }, octets());
  return { v, depot, etat, envois, ancien };
}

describe("les pièces d'une autre personne", () => {
  it("ne partent pas avec la session ouverte ; elles partent au retour de la leur", async () => {
    const { v, depot, etat, envois } = banc();
    await v.deposer({ ...ENTREE, cle: "k" }, octets());
    etat.compte = "B";
    etat.enLigne = true;
    await v.vider();
    expect(envois).toEqual([]);
    expect(await depot.octets("k")).not.toBeNull();

    etat.compte = "A";
    await v.vider();
    expect(envois).toEqual(["A:enregistrer k", "A:deposer piece-k"]);
    expect(await depot.lister()).toEqual([]);
  });

  it("n'empêchent pas les autres de partir", async () => {
    const { v, etat, envois } = banc();
    await v.deposer({ ...ENTREE, cle: "a" }, octets());
    etat.compte = "B";
    await v.deposer({ ...ENTREE, cle: "b" }, octets());
    etat.enLigne = true;
    await v.vider();
    expect(envois).toEqual(["B:enregistrer b", "B:deposer piece-b"]);
  });

  it("ne se montrent pas, ne se touchent pas, ne comptent pas", async () => {
    const { v, depot, etat } = banc();
    await v.deposer({ ...ENTREE, cle: "k" }, octets());
    const [avant] = await depot.lister();
    etat.compte = "B";
    const publies: string[][] = [];
    v.surChangement((liste) => publies.push(liste.map((e) => e.cle)));
    await v.deposer({ ...ENTREE, cle: "b" }, octets());

    expect((await v.elements()).map((e) => e.cle)).toEqual(["b"]);
    expect(publies.flat()).not.toContain("k");
    expect(await v.abandonner("k")).toBeNull();
    await v.reessayer("k");
    await v.recibler("k", null);
    expect((await depot.lister()).find((e) => e.cle === "k")).toEqual(avant);
  });

  it("sans session ouverte, rien ne part", async () => {
    const { v, etat, envois } = banc();
    await v.deposer({ ...ENTREE, cle: "k" }, octets());
    etat.compte = null;
    etat.enLigne = true;
    await v.vider();
    expect(envois).toEqual([]);
  });
});

describe("le compte change pendant un envoi", () => {
  it("le pas suivant attend la personne : rien ne part sous l'autre session", async () => {
    const b = banc({
      async enregistrer() {
        b.etat.compte = "B";
        return "piece-k";
      },
    });
    await b.v.deposer({ ...ENTREE, cle: "k" }, octets());
    b.etat.enLigne = true;
    await b.v.vider();
    expect(b.envois).toEqual([]);
    expect(await b.depot.lister()).toMatchObject([{ etat: "enregistree", compteId: "A" }]);
  });

  it("même entre la lecture des octets et leur envoi", async () => {
    const { v, depot, etat, envois } = banc();
    await v.deposer({ ...ENTREE, cle: "k" }, octets());
    const lire = depot.octets;
    depot.octets = async (cle) => {
      const contenu = await lire(cle);
      etat.compte = "B";
      return contenu;
    };
    etat.enLigne = true;
    await v.vider();
    expect(envois).toEqual(["A:enregistrer k"]);
    expect(await depot.lister()).toMatchObject([{ etat: "enregistree" }]);
  });

  it("un effacement en reprise s'arrête, et reste à faire", async () => {
    let essais = 0;
    const b = banc({
      async effacerLaPieceVide() {
        essais += 1;
        b.etat.compte = "B";
        throw new ErreurReseau("injoignable");
      },
      async deposerOctets() {
        throw new ErreurApi("trop lourde", 413);
      },
    });
    await b.v.deposer({ ...ENTREE, cle: "k" }, octets());
    b.etat.enLigne = true;
    await b.v.vider();
    await expect(b.v.abandonner("k")).rejects.toBeInstanceOf(EffacementReporte);
    expect(essais).toBe(1);
    expect(await b.depot.lister()).toHaveLength(1);
  });
});

describe("une pièce rangée avant que la file retienne le compte", () => {
  it("destinée à la société, elle part comme avant", async () => {
    const { v, etat, envois, ancien } = banc();
    await ancien("k", { vis: "entite" });
    etat.enLigne = true;
    await v.vider();
    expect(envois).toEqual(["A:enregistrer k", "A:deposer piece-k", "A:lire piece-k"]);
  });

  it("privée, elle attend « Réessayer », puis appartient à qui l'a relancée", async () => {
    const { v, depot, etat, envois, ancien } = banc();
    await ancien("k");
    etat.enLigne = true;
    await v.vider();
    expect(envois).toEqual([]);
    expect(await v.elements()).toHaveLength(1);

    etat.enLigne = false;
    await v.reessayer("k");
    expect(await depot.lister()).toMatchObject([{ compteId: "A" }]);
    etat.enLigne = true;
    await v.vider();
    expect(envois).toEqual(["A:enregistrer k", "A:deposer piece-k"]);
  });
});
