// @vitest-environment jsdom
/**
 * La session tient quand le réseau manque : le vrai adaptateur et le vrai
 * transport, sur un réseau factice.
 *
 * Seul un refus du serveur finit une session. Une coupure, une panne ou trop
 * de demandes la laissent telle quelle, et une réponse perdue se rattrape.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ErreurReseau, ErreurVersion } from "@/lib/transport/erreurs";
import { ecouterLaDeconnexion, signalerLaDeconnexion } from "@/lib/transport/etat";
import { coffreMemoire, type CoffreJetons } from "@/lib/transport/jetons";
import { creerTransport, type Transport } from "@/lib/transport/transport";

const banc = vi.hoisted(() => ({ transport: null as unknown }));
vi.mock("@/lib/transport", () => ({ transport: () => banc.transport }));

import { creerAuthHttp } from "../auth";

type Reseau = (chemin: string, init: RequestInit) => Response | Error | Promise<Response>;

const COMPTE = { id: "u1", email: "a@essai.local" };
const json = (statut: number, corps: unknown, entetes: Record<string, string> = {}) =>
  new Response(JSON.stringify(corps), { status: statut, headers: entetes });
const corpsDe = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, string>;

let coffre: CoffreJetons;
let reseau: Reseau;
let appels: { chemin: string; init: RequestInit }[];
let versions: (string | null)[];
let fins = 0;
let retirer = () => {};

function monter(natif: boolean, jeton: string | null): Transport {
  coffre = coffreMemoire(jeton);
  appels = [];
  versions = [];
  const t = creerTransport({
    base: "",
    natif,
    coffre,
    versionClient: natif ? "coque-android/0.2.0" : "web/0.2.0",
    enLigne: () => true,
    fetch: (async (entree: RequestInfo | URL, init: RequestInit = {}) => {
      appels.push({ chemin: String(entree), init });
      const reponse = await reseau(String(entree), init);
      if (reponse instanceof Error) throw reponse;
      return reponse;
    }) as typeof fetch,
    surDeconnexion: signalerLaDeconnexion,
    surMiseAJourRequise: (v) => versions.push(v),
  });
  banc.transport = t;
  return t;
}

/** Un serveur qui tourne les jetons comme le vrai : un usage, puis 401. */
function serveurQuiTourne(premier: string, options: { proposeLeSuivant: boolean }) {
  const valides = new Set([premier]);
  let n = 1;
  return {
    valides,
    tourner(init: RequestInit): Response {
      const { jetonRafraichissement, prochain } = corpsDe(init);
      if (!valides.delete(jetonRafraichissement!)) return json(401, {});
      const suivant = options.proposeLeSuivant ? prochain! : `long-${++n}`;
      valides.add(suivant);
      return json(200, { jeton: "acces", jetonRafraichissement: suivant, utilisateur: COMPTE });
    },
  };
}

const PASSAGERES: [string, () => Response | Error][] = [
  ["réseau coupé", () => new TypeError("Failed to fetch")],
  ["408", () => json(408, {})],
  ["429", () => json(429, {}, { "Retry-After": "60" })],
  ["502", () => json(502, {})],
  ["réponse illisible", () => new Response("<html>", { status: 200 })],
];

beforeEach(() => {
  signalerLaDeconnexion();
  fins = 0;
  retirer = ecouterLaDeconnexion(() => {
    fins += 1;
  });
});
afterEach(() => retirer());

describe("l'accès a expiré", () => {
  it.each(PASSAGERES)(
    "%s : le jeton long reste, personne n'est déconnecté",
    async (_nom, panne) => {
      const t = monter(true, "long-1");
      await t.retenirLaSession("acces-1", "long-1");
      reseau = (chemin) => (chemin === "/auth/rafraichir" ? panne() : json(401, {}));
      await expect(t.appeler("/rpc")).rejects.toBeInstanceOf(ErreurReseau);
      expect(await coffre.lire()).toBe("long-1");
      expect(fins).toBe(0);
    },
  );

  it("426 : la mise à jour est demandée, et la session gardée", async () => {
    const t = monter(true, "long-1");
    reseau = (chemin) =>
      chemin === "/auth/rafraichir" ? json(426, { versionMinimale: "9.0.0" }) : json(401, {});
    await expect(t.appeler("/rpc")).rejects.toBeInstanceOf(ErreurVersion);
    expect(versions).toEqual(["9.0.0"]);
    expect(await coffre.lire()).toBe("long-1");
    expect(fins).toBe(0);
  });

  it("401 : la session est finie, le coffre se vide", async () => {
    const t = monter(true, "long-1");
    reseau = () => json(401, {});
    expect((await t.appeler("/rpc")).status).toBe(401);
    expect(await coffre.lire()).toBeNull();
    expect(fins).toBe(1);
  });
});

describe("à l'ouverture de l'application", () => {
  it.each(PASSAGERES)("%s : c'est le réseau qui manque, pas la session", async (_nom, panne) => {
    monter(true, "long-1");
    reseau = panne;
    await expect(creerAuthHttp().session()).rejects.toMatchObject({ motif: "reseau" });
    expect(await coffre.lire()).toBe("long-1");
  });

  it("un jeton long refusé : plus de session, et le coffre se vide", async () => {
    monter(true, "long-1");
    reseau = () => json(401, {});
    expect(await creerAuthHttp().session()).toBeNull();
    expect(await coffre.lire()).toBeNull();
  });
});

describe("une réponse perdue après la rotation du jeton", () => {
  it.each([
    ["perdue", () => new TypeError("lost")],
    ["coupée en route", () => new Response('{"jeton":"ac', { status: 200 })],
  ])(
    "%s : au retour du réseau, le secret tiré par l'appareil reprend la session",
    async (_n, perte) => {
      const serveur = serveurQuiTourne("long-1", { proposeLeSuivant: true });
      const t = monter(true, "long-1");
      reseau = (_chemin, init) => {
        serveur.tourner(init);
        return perte();
      };
      await expect(t.reprendreLaSession()).rejects.toBeInstanceOf(ErreurReseau);
      const [propose] = [...serveur.valides];
      expect(propose).toMatch(/^[A-Za-z0-9_-]{43}$/);

      reseau = (_chemin, init) => serveur.tourner(init);
      expect(await t.reprendreLaSession()).toEqual(COMPTE);
      // La suite tourne normalement, avec un secret neuf.
      expect(await coffre.lire()).toBe([...serveur.valides][0]);
      expect(await coffre.lire()).not.toBe(propose);
      expect(await t.reprendreLaSession()).toEqual(COMPTE);
    },
  );

  it("la demande n'était pas arrivée : le même secret est proposé de nouveau", async () => {
    const t = monter(true, "long-1");
    reseau = () => new TypeError("lost");
    await expect(t.reprendreLaSession()).rejects.toBeInstanceOf(ErreurReseau);
    await expect(t.reprendreLaSession()).rejects.toBeInstanceOf(ErreurReseau);
    const [un, deux] = appels.map((a) => corpsDe(a.init));
    expect(deux).toEqual(un);
  });

  it("les deux secrets refusés : la session est finie, sans insister", async () => {
    const t = monter(true, "long-1");
    reseau = () => json(401, {});
    expect(await t.reprendreLaSession()).toBeNull();
    expect(appels).toHaveLength(2);
    expect(await coffre.lire()).toBeNull();
    expect(await coffre.lireProchain()).toBeNull();
  });

  it("un serveur qui choisit lui-même le jeton suivant est suivi", async () => {
    const serveur = serveurQuiTourne("long-1", { proposeLeSuivant: false });
    const t = monter(true, "long-1");
    reseau = (_chemin, init) => serveur.tourner(init);
    expect(await t.reprendreLaSession()).toEqual(COMPTE);
    expect(await coffre.lire()).toBe("long-2");
    expect(await coffre.lireProchain()).toBeNull();
    expect(await t.reprendreLaSession()).toEqual(COMPTE);
    expect(appels).toHaveLength(2);
  });
});
