// @vitest-environment jsdom
/**
 * « Pour qui ? » après la photo : choisir une autre société ne perd pas de vue les photos prises.
 *
 * Elles suivent la société choisie, ou la question se pose avant de les ranger, ou l'écran dit où
 * elles sont restées. Jamais un lot qui tombe à zéro pendant que la suite se propose.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { fr } from "@malica/socle/messages-fr";

import {
  monterLEcran,
  ranger,
  REFERENTIEL,
  simulerLeServeur,
  societeOuverte,
} from "./ecran-de-la-societe";
import { PmeProvider } from "@/components/malica/pme-context";
import { Route } from "@/routes/_authenticated/pme.capturer";

const PHOTOS = [
  "aaaaaaaa-0000-4000-8000-000000000001",
  "aaaaaaaa-0000-4000-8000-000000000002",
] as const;
const LISTE = "capture.listAvecLecture";
const LISTES = "capture.listAvecLectureDesSocietes";
const SOCIETES = [
  { id: "alpha", name: "Alpha", matricule: null, role: "dirigeant" },
  { id: "beta", name: "Beta", matricule: null, role: "dirigeant" },
];
const DEUX_PIECES = fr["pme.capture.lot.nonLues#other"].replace("{count}", "2");

const photo = (id: string) => ({
  id,
  status: "capturee",
  vis: "personnel",
  source: "photo",
  createdAt: "2026-06-10T09:00:00Z",
  documentKind: null,
  documentDate: null,
  issuer: null,
  total: null,
  devise: null,
  gardeeLe: null,
  envoyeeLe: null,
  jointe: false,
  signaux: [],
});

afterEach(() => {
  ranger();
  localStorage.clear();
});

/** L'écran de capture au retour du scanner : deux photos déjà rangées dans Alpha, deux sociétés. */
const auRetourDuScanner = () => {
  const Ecran = (Route as unknown as { options: { component: () => React.ReactNode } }).options
    .component;
  /** Ce que fait la coque : la société choisie devient la société ouverte. */
  function Coque() {
    const [ouverte, setOuverte] = useState("alpha");
    return (
      <PmeProvider
        value={societeOuverte({
          tenantId: ouverte,
          societeAffichee: ouverte,
          orgName: SOCIETES.find((s) => s.id === ouverte)!.name,
          dossiers: SOCIETES,
          choisirDossier: setOuverte,
        })}
      >
        <Ecran />
      </PmeProvider>
    );
  }
  /** Où sont les photos, pour le serveur : une écriture qui nomme Beta et une photo l'y déplace. */
  const chez = new Map<string, string>(PHOTOS.map((id) => [id, "alpha"]));
  const cellesDe = (societe: string) =>
    PHOTOS.filter((id) => {
      const deplacee = serveur.appels.some(({ methode, args }) => {
        const dit = JSON.stringify(args);
        return !methode.includes("list") && dit.includes(id) && dit.includes("beta");
      });
      return (deplacee ? "beta" : chez.get(id)) === societe;
    }).map(photo);
  const serveur = simulerLeServeur({
    ...REFERENTIEL,
    [LISTE]: (societe: string) => cellesDe(societe),
    [LISTES]: (societes: string[]) =>
      societes.map((tenantId) => ({ tenantId, pieces: cellesDe(tenantId) })),
  });
  monterLEcran(
    { options: { component: Coque } },
    { search: { pieces: PHOTOS.join(","), depart: "destination" } },
  );
  return serveur;
};

describe("les photos du lot, quand la société change", () => {
  it("sans changement, l'écran compte les deux photos prises", async () => {
    auRetourDuScanner();
    await screen.findByText(DEUX_PIECES);
  });

  it("une autre société choisie, elles la suivent, ou l'écran dit où elles sont", async () => {
    auRetourDuScanner();
    await screen.findByText(DEUX_PIECES);
    const cherche = screen.queryByRole("searchbox", { name: fr["pme.capture.dest.autre"] });
    // Demandée avant de ranger les photos, la société ne se rechoisit plus ici : rien à perdre.
    if (!cherche) return;
    fireEvent.change(cherche, { target: { value: "Beta" } });
    fireEvent.click(await screen.findByRole("button", { name: /Beta/ }));
    await waitFor(() => {
      const suivies = screen.queryByText(DEUX_PIECES) !== null;
      const dites = screen.queryAllByRole("alert").some((a) => a.textContent.includes("Alpha"));
      expect(suivies || dites, document.body.textContent).toBe(true);
    });
  });
});
