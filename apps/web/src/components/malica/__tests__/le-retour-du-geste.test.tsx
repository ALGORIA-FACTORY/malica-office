// @vitest-environment jsdom
/**
 * Le retour d'un geste (8 décembre 2026) : la ligne touchée revient sous les yeux, un halo de
 * 600 ms s'y pose — vert, ou ambre quand le moteur dit « à revoir » —, une région vivante le dit ;
 * sous « mouvement réduit », pas de halo. Et ce qui l'accompagne : le mot d'un champ, la date dans
 * la langue de la personne, l'avis « Pièce supprimée » qui s'efface seul.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));

import { useRetourDuGeste } from "@/hooks/use-retour-du-geste";
import { annoncerLaSuppression, avisEnAttente } from "@/lib/avis-de-suppression";
import type { EtatDuChamp } from "@/lib/fiche-de-la-piece";

import { AvisDeSuppression } from "../avis-de-suppression";
import { ChampDeDate } from "../champ-de-date";
import { MotDuChamp } from "../mot-du-champ";
import { NomDeLEmetteur } from "../nom-de-l-emetteur";

function Banc({ etat }: { etat: EtatDuChamp }) {
  const { signaler, region } = useRetourDuGeste();
  return (
    <>
      <div data-retour-cle="totals.vat">
        TVA <MotDuChamp etat={etat} />
      </div>
      <button type="button" onClick={() => signaler("totals.vat", "TVA corrigée")}>
        signal
      </button>
      <button type="button" onClick={() => signaler("statut", "Gardée", "ok")}>
        absent
      </button>
      {region}
    </>
  );
}

const corrige = (aRevoir: boolean): EtatDuChamp => ({
  genre: "corrige",
  aRevoir,
  raison: aRevoir ? "pme.lecture.raison.ne_ferme_pas" : null,
  par: null,
  parVous: true,
  confirme: false,
});

function mouvement(reduit: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: reduit }) as never;
}

describe("le retour d'un geste", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = vi.fn();
    mouvement(false);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("ramène la ligne, pose un halo vert 600 ms, et le dit à la région vivante", () => {
    render(<Banc etat={corrige(false)} />);
    fireEvent.click(screen.getByText("signal"));
    const ligne = document.querySelector<HTMLElement>('[data-retour-cle="totals.vat"]')!;
    expect(ligne.scrollIntoView).toHaveBeenCalled();
    expect(ligne.dataset["retour"]).toBe("ok");
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole("status").textContent).toBe("TVA corrigée · pme.champ.corrige.vous");
    act(() => vi.advanceTimersByTime(600));
    expect(ligne.dataset["retour"]).toBeUndefined();
  });

  it("le ton vient de la ligne relue : « total à revoir » donne un halo ambre", () => {
    render(<Banc etat={corrige(true)} />);
    fireEvent.click(screen.getByText("signal"));
    const ligne = document.querySelector<HTMLElement>('[data-retour-cle="totals.vat"]')!;
    expect(ligne.dataset["retour"]).toBe("attente");
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole("status").textContent).toContain("pme.champ.totalARevoir");
  });

  it("sous « mouvement réduit », la ligne revient sans glisser et sans halo ; la phrase reste", () => {
    mouvement(true);
    render(<Banc etat={corrige(false)} />);
    fireEvent.click(screen.getByText("signal"));
    const ligne = document.querySelector<HTMLElement>('[data-retour-cle="totals.vat"]')!;
    expect(ligne.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "auto" });
    expect(ligne.dataset["retour"]).toBeUndefined();
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole("status").textContent).toContain("TVA corrigée");
  });

  it("une ligne absente : rien ne casse, rien n'est annoncé à tort", () => {
    render(<Banc etat={corrige(false)} />);
    fireEvent.click(screen.getByText("absent"));
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("le mot d'un champ", () => {
  afterEach(cleanup);

  it("dit « Lu sur la pièce », « Prouvé par le calcul », « À vérifier » — le vocabulaire unique", () => {
    const { rerender } = render(<MotDuChamp etat={{ genre: "lu" }} />);
    expect(screen.getByText("pme.champ.lu")).toBeTruthy();
    rerender(<MotDuChamp etat={{ genre: "prouve" }} />);
    expect(screen.getByText(/pme\.champ\.prouve/)).toBeTruthy();
    rerender(
      <MotDuChamp
        etat={{ genre: "aVerifier", raison: "pme.lecture.raison.lecture_peu_sure" }}
        avecRaison
      />,
    );
    expect(screen.getByText(/pme\.champ\.aVerifier/)).toBeTruthy();
    expect(screen.getByText("pme.lecture.raison.lecture_peu_sure")).toBeTruthy();
    rerender(<MotDuChamp etat={{ genre: "inconnu" }} />);
    expect(screen.queryByText(/pme\.champ/)).toBeNull();
  });

  it("corrigé par un tiers : son nom ; une saisie de date se dit « Saisie par vous »", () => {
    const { rerender } = render(
      <MotDuChamp
        etat={{
          genre: "corrige",
          aRevoir: false,
          raison: null,
          par: "Amel Ben Salah",
          parVous: false,
          confirme: false,
        }}
      />,
    );
    expect(screen.getByText(/pme\.champ\.corrige\.par/).textContent).toContain("Amel Ben Salah");
    rerender(<MotDuChamp etat={corrige(false)} geste="saisie" />);
    expect(screen.getByText(/pme\.champ\.saisie\.vous/)).toBeTruthy();
  });
});

describe("le champ de date", () => {
  afterEach(cleanup);

  it("s'affiche jj/mm/aaaa en français, et garde la valeur ISO du sélecteur natif", () => {
    const changer = vi.fn();
    render(<ChampDeDate etiquette="Date" valeur="2026-12-08" onChange={changer} />);
    expect(screen.getByText("08/12/2026")).toBeTruthy();
    const champ = screen.getByLabelText("Date") as HTMLInputElement;
    expect(champ.value).toBe("2026-12-08");
    fireEvent.change(champ, { target: { value: "2026-12-07" } });
    expect(changer).toHaveBeenCalledWith("2026-12-07");
  });

  it("pendant l'enregistrement, le champ est éteint et marqué « en cours »", () => {
    render(<ChampDeDate etiquette="Date" valeur="2026-12-08" enCours onChange={vi.fn()} />);
    const champ = screen.getByLabelText("Date") as HTMLInputElement;
    expect(champ.disabled).toBe(true);
    expect(champ.closest("[data-en-cours]")).not.toBeNull();
  });
});

describe("la feuille du nom de l'émetteur", () => {
  afterEach(cleanup);

  it("n'enregistre pas un nom inchangé ; un nom changé part resserré", () => {
    const enregistrer = vi.fn();
    render(
      <NomDeLEmetteur
        actuel="MITEK"
        enCours={false}
        faitLe={0}
        erreur={null}
        onEnregistrer={enregistrer}
        onFermer={vi.fn()}
        onTermine={vi.fn()}
      />,
    );
    const bouton = screen.getByRole("button", { name: "pme.crayon.enregistrer" });
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("pme.piece.nom.label"), {
      target: { value: "  MyTek   SARL " },
    });
    fireEvent.click(bouton);
    expect(enregistrer).toHaveBeenCalledWith("MyTek SARL");
  });

  it("dit le refus sous la saisie ; pendant l'envoi, le bouton dit « Enregistrement… »", () => {
    render(
      <NomDeLEmetteur
        actuel="MITEK"
        enCours
        faitLe={0}
        erreur="Ce nom est trop long."
        onEnregistrer={vi.fn()}
        onFermer={vi.fn()}
        onTermine={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("Ce nom est trop long.");
    const bouton = screen.getByRole("button", { name: /pme\.crayon\.enregistrer/ });
    expect(bouton.getAttribute("data-etat")).toBe("cours");
    expect(bouton.textContent).toContain("pme.enregistrement.enCours");
  });
});

describe("l'avis « Pièce supprimée »", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("se dit une fois, avec le nom et la date, sans « Annuler », puis s'efface seul", () => {
    annoncerLaSuppression({ nom: "FOURNISSEUR SA", date: "2026-11-02" });
    render(<AvisDeSuppression />);
    const avis = screen.getByRole("status");
    expect(avis.textContent).toContain("pme.supprimee.titre");
    expect(avis.textContent).toContain("FOURNISSEUR SA · 02/11/2026");
    expect(screen.queryByRole("button")).toBeNull();
    // Lu : il ne se redira pas à la prochaine visite.
    expect(avisEnAttente()).toBeNull();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("sans suppression, la ligne reste vide", () => {
    render(<AvisDeSuppression />);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
