// @vitest-environment jsdom
/**
 * Créer un client et inviter son dirigeant : si l'invitation est refusée, le client existe déjà.
 * L'écran le dit, ouvre sa fiche, et l'invitation se renvoie de là, l'adresse corrigée.
 */
import type { ClientSummary, EtatDuClient } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Comptabilité", jurisdiction: "TN" } }),
  useMalicaPanel: () => undefined,
}));

import { fr } from "@malica/socle/messages-fr";

import { FicheEnOnglets } from "@/components/malica/__tests__/fiche-en-onglets";
import { NouveauClient, type OngletFiche } from "@/components/malica/clients/fiche-client";
import { ErreurApi } from "@/lib/transport/erreurs";

import { laisserArriver, monter, serveur } from "./ecran-et-serveur-simules";

const CLIENT = {
  tenantId: "samia",
  name: "Atelier Samia",
  legalId: "1234567A/A/M/000",
  engagementStatus: "actif",
} as unknown as ClientSummary;
const ETAT = {
  tenantId: "samia",
  adresse: null,
  dirigeantPresent: false,
  invitationEmail: null,
} as unknown as EtatDuClient;
const FAUSSE = "samia@essai";
const JUSTE = "samia@essai.local";
const EXISTE_DEJA = /déjà dans Malica/;
const refus = () => Promise.reject(new ErreurApi("refus.invitation.adresse", 400));

const annonces: string[] = [];
/** La fiche d'un client dont le dirigeant a rejoint Malica, ouverte sur ses accès. */
const donnerUnePlace = async (courriel: string) => {
  serveur.repond({
    "identity.placePourLeClient": (_cabinet: string, _pme: string, email: string) => ({
      mode: "donnee",
      email,
      courriel,
      jeton: "j",
      lien: "https://essai.local/invitation#j",
    }),
  });
  monter(
    <FicheEnOnglets
      client={CLIENT}
      etat={{ ...ETAT, dirigeantPresent: true, accesStatut: "actif" } as EtatDuClient}
      mandat={undefined}
      offres={[]}
      expert
      ongletInitial="acces"
      annoncer={(texte) => void annonces.push(texte)}
      societesDeLaLicence={[]}
    />,
  );
  fireEvent.change(await screen.findByRole("textbox"), { target: { value: JUSTE } });
  fireEvent.click(screen.getByRole("button", { name: fr["cab.cli.acces.donner"] }));
  await waitFor(() => expect(serveur.demandes("identity.placePourLeClient")).toHaveLength(1));
  await laisserArriver();
};
/** La liste des clients, réduite à ce qui compte : la fenêtre, puis la fiche qu'elle ouvre. */
function Clients() {
  const [ouverte, setOuverte] = useState<{ id: string; onglet: OngletFiche } | null>(null);
  const annoncer = (texte: string) => void annonces.push(texte);
  return ouverte ? (
    <FicheEnOnglets
      client={{ ...CLIENT, tenantId: ouverte.id }}
      etat={{ ...ETAT, tenantId: ouverte.id }}
      mandat={undefined}
      offres={[]}
      expert
      ongletInitial={ouverte.onglet}
      annoncer={annoncer}
      societesDeLaLicence={[]}
    />
  ) : (
    <NouveauClient
      fermer={() => undefined}
      ouvrir={(id, onglet) => setOuverte({ id, onglet })}
      annoncer={annoncer}
    />
  );
}

let dossiers = 0;
beforeEach(() => {
  serveur.remettreAZero();
  annonces.length = 0;
  serveur.repond({
    "identity.examinerMatricule": { complet: true, lettre: "conforme", societe: "nouvelle" },
    "identity.ouvrirDossier": () => ({ id: `samia-${(dossiers += 1)}` }),
    "identity.ficheCourante": null,
    "identity.inviterContact": (_id: string, email: string) =>
      email === JUSTE ? { email, courriel: "envoye", lien: null, jeton: "j" } : refus(),
  });
});
afterEach(cleanup);

const creer = async (email: string) => {
  monter(<Clients />);
  const champs = await screen.findAllByRole("textbox");
  fireEvent.change(champs[0]!, { target: { value: "1234567A/A/M/000" } });
  fireEvent.change(champs[1]!, { target: { value: "Atelier Samia" } });
  if (email) fireEvent.change(champs[2]!, { target: { value: email } });
  await laisserArriver();
  fireEvent.click(screen.getByRole("button", { name: /^Ajouter/ }));
  await waitFor(() => expect(serveur.demandes("identity.ouvrirDossier")).toHaveLength(1));
  await laisserArriver();
};

describe("un client créé, son invitation refusée", () => {
  it("l'écran dit que le client est créé et pourquoi l'invitation n'est pas partie", async () => {
    await creer(FAUSSE);
    const alerte = await screen.findByRole("alert");
    expect(alerte.textContent).toMatch(/client.*(ajouté|créé)/i);
    expect(alerte.textContent).toMatch(/invitation/i);
    expect(alerte.textContent).toContain("ne ressemble pas à une adresse e-mail");
    expect(screen.queryByText(EXISTE_DEJA)).toBeNull();
    // À côté du champ à corriger, pas au pied de la page.
    expect(alerte.closest("section")?.contains(screen.getByDisplayValue(FAUSSE))).toBe(true);
  });

  it("l'adresse corrigée renvoie l'invitation, sans recréer le client", async () => {
    await creer(FAUSSE);
    const adresse = await screen.findByDisplayValue(FAUSSE);
    fireEvent.change(adresse, { target: { value: JUSTE } });
    fireEvent.submit(adresse.closest("form")!);
    await waitFor(() =>
      expect(serveur.demandes("identity.inviterContact").at(-1)?.[1]).toBe(JUSTE),
    );
    await laisserArriver();
    expect(serveur.demandes("identity.ouvrirDossier")).toHaveLength(1);
    const invites = serveur.demandes("identity.inviterContact").map(([id]) => id);
    expect(new Set(invites).size).toBe(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("une adresse juste ouvre le mandat, comme avant", async () => {
    await creer(JUSTE);
    expect(annonces).toEqual(["Client ajouté · invitation envoyée au dirigeant"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("une place donnée à un utilisateur du client", () => {
  const COPIER = { name: fr["pme.inviterCompta.copier"] };

  it("dont le courriel n'est pas parti : l'écran le dit et donne le lien à transmettre", async () => {
    await donnerUnePlace("echec");
    expect(
      screen.getByText(fr["pme.inviterCompta.nonPartie"].replace("{email}", JUSTE)),
    ).toBeTruthy();
    expect(screen.getByRole("button", COPIER)).toBeTruthy();
    expect(annonces).toEqual([]);
  });

  it("dont le courriel est parti : la place est donnée, comme avant", async () => {
    await donnerUnePlace("envoye");
    expect(annonces).toEqual([fr["cab.cli.place.donnee"]]);
    expect(screen.queryByRole("button", COPIER)).toBeNull();
  });
});
