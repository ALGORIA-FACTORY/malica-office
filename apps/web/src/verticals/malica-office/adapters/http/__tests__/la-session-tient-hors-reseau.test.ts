// @vitest-environment jsdom
/**
 * La session tient quand le réseau manque : le vrai adaptateur et le vrai
 * transport, sur un réseau factice.
 *
 * Seul un refus du serveur finit une session. Une coupure, une panne ou trop
 * de demandes la laissent telle quelle, et une réponse perdue se rattrape. Se
 * déconnecter, à l'inverse, vaut tout de suite sur l'appareil ; le serveur
 * l'apprend dès qu'il répond, sans jamais toucher à la session suivante.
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
      await t.retenirLaSession("acces-1", "long-1", COMPTE);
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
  it.each(PASSAGERES)(
    "%s, aucun compte gardé : c'est le réseau qui manque, pas la session",
    async (_nom, panne) => {
      monter(true, "long-1");
      reseau = panne;
      await expect(creerAuthHttp().session()).rejects.toMatchObject({ motif: "reseau" });
      expect(await coffre.lire()).toBe("long-1");
    },
  );

  it.each(PASSAGERES)(
    "%s : le compte de la dernière session ouvre l'application, et la session tient",
    async (_nom, panne) => {
      const serveur = serveurQuiTourne("long-1", { proposeLeSuivant: true });
      const enLigne = monter(true, "long-1");
      reseau = (_chemin, init) => serveur.tourner(init);
      await enLigne.reprendreLaSession();

      // L'application est tuée puis relancée sans réseau : seul le coffre reste.
      const garde = coffre;
      const t = monter(true, null);
      await coffre.ecrire((await garde.lire())!);
      await coffre.ecrireCompte((await garde.lireCompte())!);
      reseau = panne;
      expect(await creerAuthHttp().session()).toEqual(COMPTE);
      // Rien n'est ouvert pour autant : aucun jeton, et un appel dit que le réseau manque.
      expect(t.porteUnJeton()).toBe(false);
      reseau = (chemin) => (chemin === "/auth/rafraichir" ? panne() : json(401, {}));
      await expect(t.appeler("/rpc")).rejects.toBeInstanceOf(ErreurReseau);
      expect(fins).toBe(0);

      // Le réseau revient : le premier appel redemande le jeton et passe.
      reseau = (chemin, init) =>
        chemin === "/auth/rafraichir"
          ? serveur.tourner(init)
          : new Headers(init.headers).get("Authorization")
            ? json(200, {})
            : json(401, {});
      expect((await t.appeler("/rpc")).status).toBe(200);
    },
  );

  it("la session fermée ici ne se rouvre pas hors réseau", async () => {
    const t = monter(true, null);
    await t.retenirLaSession("acces-1", "long-1", COMPTE);
    expect(await coffre.lireCompte()).toEqual(COMPTE);
    reseau = () => new TypeError("x");
    await creerAuthHttp().deconnexion();
    expect(await coffre.lireCompte()).toBeNull();
    await expect(creerAuthHttp().session()).rejects.toMatchObject({ motif: "reseau" });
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

describe("se déconnecter", () => {
  const PANNES: [string, () => Response | Error][] = [
    ["réseau coupé", () => new TypeError("Failed to fetch")],
    ["500", () => json(500, {})],
  ];
  const AUTRE = { id: "u2", email: "b@essai.local" };
  const fermetures = () => appels.filter((a) => a.chemin === "/auth/deconnexion");
  const jetonFerme = (a: { init: RequestInit }) => corpsDe(a.init)["jetonRafraichissement"];
  const porteur = (a: { init: RequestInit }) => new Headers(a.init.headers).get("Authorization");
  /** Laisse partir ce qui se fait sans que le geste l'attende. */
  const souffler = () => new Promise((ok) => setTimeout(ok, 5));

  describe("dans l'application", () => {
    it.each(PANNES)("%s : l'appareil oublie, puis le serveur l'apprend", async (_nom, panne) => {
      const t = monter(true, "long-A");
      reseau = () => json(200, { jeton: "acces-A", utilisateur: COMPTE });
      const auth = creerAuthHttp();
      await auth.connexion("a@essai.local", "x");

      reseau = panne;
      await auth.deconnexion();
      await souffler();
      expect(await coffre.lire()).toBeNull();
      expect(t.porteUnJeton()).toBe(false);
      reseau = () => json(401, {});
      expect(await auth.session()).toBeNull();

      // Le réseau revient : la fermeture repart, puis plus rien.
      reseau = () => new Response(null, { status: 204 });
      appels = [];
      await t.reprendreLesFermetures();
      expect(fermetures().map(jetonFerme)).toEqual(["long-A"]);
      await t.reprendreLesFermetures();
      expect(fermetures()).toHaveLength(1);
    });

    it("en ligne, la session d'accès qui se ferme est dite au serveur, une fois", async () => {
      const t = monter(true, "long-A");
      await t.retenirLaSession("acces-A", "long-A", COMPTE);
      reseau = () => new Response(null, { status: 204 });
      await creerAuthHttp().deconnexion();
      await souffler();
      expect(fermetures().map(porteur)).toEqual(["Bearer acces-A"]);
      await t.reprendreLesFermetures();
      expect(fermetures()).toHaveLength(1);
    });

    it("la reprise ne porte ni le jeton ni le cookie du compte suivant", async () => {
      const t = monter(true, "long-A");
      await t.retenirLaSession("acces-A", "long-A", COMPTE);
      reseau = () => new TypeError("x");
      await creerAuthHttp().deconnexion();
      await souffler();
      await t.retenirLaSession("acces-B", "long-B", AUTRE);

      appels = [];
      reseau = () => new Response(null, { status: 204 });
      await t.reprendreLesFermetures();
      expect(fermetures().map(jetonFerme)).toEqual(["long-A"]);
      expect(porteur(appels[0]!)).toBeNull();
      expect(appels[0]!.init.credentials).toBe("omit");
      expect(await coffre.lire()).toBe("long-B");
      expect(t.porteUnJeton()).toBe(true);
    });

    it("plusieurs comptes fermés hors réseau : chacun est dit au serveur", async () => {
      const t = monter(true, null);
      reseau = () => new TypeError("x");
      for (const jeton of ["long-A", "long-B"]) {
        await t.retenirLaSession(`acces-${jeton}`, jeton, COMPTE);
        await creerAuthHttp().deconnexion();
      }
      await souffler();
      appels = [];
      reseau = () => new Response(null, { status: 204 });
      await t.reprendreLesFermetures();
      expect(fermetures().map(jetonFerme)).toEqual(["long-A", "long-B"]);
    });

    it("un rafraîchissement en vol ne rouvre pas la session fermée", async () => {
      const t = monter(true, "long-A");
      let repondre!: (r: Response) => void;
      const auth = creerAuthHttp();
      reseau = (chemin) =>
        chemin === "/auth/rafraichir"
          ? new Promise<Response>((ok) => (repondre = ok))
          : new Response(null, { status: 204 });
      const lecture = auth.session();
      await vi.waitFor(() => expect(repondre).toBeTypeOf("function"));
      const propose = corpsDe(appels[0]!.init)["prochain"];

      await auth.deconnexion();
      // Un serveur plus ancien choisit son propre jeton : lui aussi se ferme.
      repondre(
        json(200, { jeton: "acces-A", jetonRafraichissement: "tardif", utilisateur: COMPTE }),
      );
      expect(await lecture).toBeNull();
      await souffler();
      expect(await coffre.lire()).toBeNull();
      expect(t.porteUnJeton()).toBe(false);
      expect(fermetures().map(jetonFerme)).toEqual(["long-A", propose, "tardif"]);
    });

    it("la réponse tardive d'un compte ne touche pas à la session du suivant", async () => {
      const t = monter(true, "long-A");
      await t.retenirLaSession("acces-A", "long-A", COMPTE);
      let repondre!: (r: Response) => void;
      reseau = (chemin) =>
        chemin === "/rpc"
          ? new Promise<Response>((ok) => (repondre = ok))
          : new Response(null, { status: 204 });
      const geste = t.appeler("/rpc", { method: "POST" });
      await vi.waitFor(() => expect(repondre).toBeTypeOf("function"));
      await creerAuthHttp().deconnexion();
      await t.retenirLaSession("acces-B", "long-B", AUTRE);
      await souffler();

      appels = [];
      repondre(json(401, {}));
      // Ni rejouée sous l'autre compte, ni prise pour la fin de sa session.
      expect((await geste).status).toBe(401);
      expect(appels).toEqual([]);
      expect(await coffre.lire()).toBe("long-B");
      expect(fins).toBe(0);
    });
  });

  describe("dans le navigateur", () => {
    it.each(PANNES)("%s : le compte reste fermé jusqu'à la confirmation", async (_nom, panne) => {
      const t = monter(false, null);
      const auth = creerAuthHttp();
      reseau = panne;
      await auth.deconnexion();
      await souffler();

      // Le cookie est encore là : l'appareil, lui, sait que la session est close.
      reseau = () => json(200, { utilisateur: COMPTE });
      appels = [];
      expect(await auth.session()).toBeNull();
      expect(appels).toEqual([]);

      reseau = () => new Response(null, { status: 204 });
      await t.reprendreLesFermetures();
      expect(fermetures().map((a) => a.init.credentials)).toEqual(["include"]);
      reseau = () => json(200, { utilisateur: COMPTE });
      expect(await auth.session()).toEqual(COMPTE);
    });

    it("une nouvelle connexion lève l'attente : elle n'est jamais refermée", async () => {
      const t = monter(false, null);
      const auth = creerAuthHttp();
      reseau = () => new TypeError("x");
      await auth.deconnexion();
      await souffler();
      reseau = () => json(200, { jeton: "x", utilisateur: AUTRE });
      expect(await auth.connexion("b@essai.local", "x")).toEqual(AUTRE);
      appels = [];
      await t.reprendreLesFermetures();
      expect(appels).toEqual([]);
      expect(await auth.session()).toEqual(AUTRE);
    });

    it("la connexion attend une fermeture en vol, et la reprise attend la connexion", async () => {
      const t = monter(false, null);
      const auth = creerAuthHttp();
      const ordre: string[] = [];
      reseau = async (chemin) => {
        ordre.push(`${chemin} part`);
        await souffler();
        ordre.push(`${chemin} revient`);
        return chemin === "/auth/deconnexion"
          ? json(500, {})
          : json(200, { jeton: "x", utilisateur: AUTRE });
      };
      await auth.deconnexion();
      const connexion = auth.connexion("b@essai.local", "x");
      const reprise = t.reprendreLesFermetures();
      await Promise.all([connexion, reprise]);
      expect(ordre).toEqual([
        "/auth/deconnexion part",
        "/auth/deconnexion revient",
        "/auth/connexion part",
        "/auth/connexion revient",
      ]);
    });

    it("une lecture de session en vol ne rouvre pas le compte fermé", async () => {
      monter(false, null);
      const auth = creerAuthHttp();
      let repondre!: (r: Response) => void;
      reseau = (chemin) =>
        chemin === "/auth/session"
          ? new Promise<Response>((ok) => (repondre = ok))
          : new TypeError("x");
      const lecture = auth.session();
      await vi.waitFor(() => expect(repondre).toBeTypeOf("function"));
      await auth.deconnexion();
      repondre(json(200, { utilisateur: COMPTE }));
      expect(await lecture).toBeNull();
      expect(await auth.session()).toBeNull();
    });
  });
});
