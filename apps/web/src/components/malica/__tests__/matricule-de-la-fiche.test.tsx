// @vitest-environment jsdom
/**
 * Le matricule de la fiche, comparé à la carte lue (7 décembre 2026) : conforme, différent
 * (et corrigé seulement après confirmation), absent, illisible ou partiel (rien de proposé).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FormatDuMatricule } from "@malica/socle/matricule";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, string>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

import { etatDuMatricule } from "@/lib/etat-du-matricule";
import { MatriculeDeLaFiche } from "../matricule-de-la-fiche";

/** Une forme de lecture d'essai, au gabarit de celle que le pack porte. */
const FORMAT: FormatDuMatricule = {
  noyau: 7,
  groupes: ["lettre", "lettre", 3],
  separateur: "/",
  etiquettes: [],
  controle: {
    poids: [7, 6, 5, 4, 3, 2, 1],
    modulo: 23,
    alphabet: "ABCDEFGHJKLMNPQRSTVWXYZ",
    effet: "avertit",
  },
  confusions: [
    { chiffre: "0", glyphe: "O" },
    { chiffre: "1", glyphe: "L" },
  ],
};
const INSCRIT = "1234567R/A/M/000";
const AUTRE = "7654321C/A/M/000";

const afficher = (inscrit: string | null, lu: string | null | undefined) => {
  const onCorriger = vi.fn();
  render(
    <MatriculeDeLaFiche
      inscrit={inscrit}
      lu={lu}
      format={FORMAT}
      lecture={false}
      enCours={false}
      onCorriger={onCorriger}
    />,
  );
  return onCorriger;
};

afterEach(cleanup);

describe("le matricule de la fiche", () => {
  it("se montre verrouillé, sans statut tant qu'aucune carte n'est lue", () => {
    afficher(INSCRIT, undefined);
    expect(screen.getByText(INSCRIT).getAttribute("dir")).toBe("ltr");
    expect(document.querySelector(".etat")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("conforme : la pastille verte, aucun geste — même écrit autrement sur la carte", () => {
    afficher(INSCRIT, "MF : 1234567 r / a / m / 000");
    const etat = screen.getByText("fiche.mf.conforme");
    expect(etat.getAttribute("data-k")).toBe("fait");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("différent : les deux valeurs, puis une confirmation avant toute correction", () => {
    const onCorriger = afficher(INSCRIT, AUTRE);
    expect(screen.getByText("fiche.mf.different").getAttribute("data-k")).toBe("attente");
    expect(screen.getByText(INSCRIT)).toBeTruthy();
    expect(screen.getByText(/fiche\.mf\.surLaCarte/).textContent).toContain(AUTRE);

    fireEvent.click(screen.getByRole("button", { name: "fiche.mf.corriger" }));
    expect(onCorriger).not.toHaveBeenCalled();
    const question = screen.getByText(/fiche\.mf\.confirmer/).textContent ?? "";
    expect(question).toContain(INSCRIT);
    expect(question).toContain(AUTRE);

    // Annuler ne corrige rien ; confirmer passe la forme complète de la carte.
    fireEvent.click(screen.getByRole("button", { name: "fiche.mf.non" }));
    expect(onCorriger).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "fiche.mf.corriger" }));
    fireEvent.click(screen.getByRole("button", { name: "fiche.mf.oui" }));
    expect(onCorriger).toHaveBeenCalledWith(AUTRE);
  });

  it("absent du dossier : la carte propose de l'inscrire, confirmé", () => {
    const onCorriger = afficher(null, AUTRE);
    expect(screen.getByText("fiche.mf.absent")).toBeTruthy();
    expect(screen.getByText("fiche.mf.aInscrire")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "fiche.mf.inscrire" }));
    expect(screen.getByText(/fiche\.mf\.confirmerInscrire/).textContent).toContain(AUTRE);
    fireEvent.click(screen.getByRole("button", { name: "fiche.mf.oui" }));
    expect(onCorriger).toHaveBeenCalledWith(AUTRE);
  });

  it("illisible ou partiel sur la carte : dit, rien n'est proposé", () => {
    afficher(INSCRIT, null);
    expect(screen.getByText("fiche.mf.illisible")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    afficher(INSCRIT, "7654321/A/M/000");
    expect(screen.getByText("fiche.mf.partiel")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("une lettre de contrôle fausse avertit au pack qui avertit, et ne se propose pas s'il bloque", () => {
    const faux = "7654321A/A/M/000";
    expect(etatDuMatricule(INSCRIT, faux, FORMAT)).toEqual({
      statut: "different",
      proposition: faux,
      lettre: true,
    });
    const bloque = { ...FORMAT, controle: { ...FORMAT.controle!, effet: "bloque" as const } };
    expect(etatDuMatricule(INSCRIT, faux, bloque)?.proposition).toBeNull();
  });

  it("une société archivée lit le statut, sans geste", () => {
    render(
      <MatriculeDeLaFiche
        inscrit={INSCRIT}
        lu={AUTRE}
        format={FORMAT}
        lecture
        enCours={false}
        onCorriger={() => undefined}
      />,
    );
    expect(screen.getByText("fiche.mf.different")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("numéro non lu, cases concordantes : orange, honnête, rien n'est proposé ni déclaré conforme", () => {
    const cases = { cle: null, groupes: ["A", "M", "000"] };
    expect(etatDuMatricule(INSCRIT, null, FORMAT, cases)).toEqual({
      statut: "cases",
      proposition: null,
      lettre: false,
    });
    render(
      <MatriculeDeLaFiche
        inscrit={INSCRIT}
        lu={null}
        cases={cases}
        format={FORMAT}
        lecture={false}
        enCours={false}
        onCorriger={() => undefined}
      />,
    );
    expect(screen.getByText("fiche.mf.cases").getAttribute("data-k")).toBe("attente");
    expect(screen.queryByText("fiche.mf.conforme")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("une case qui diffère, une case manquante ou une clé relue autre : pas de concordance", () => {
    expect(
      etatDuMatricule(INSCRIT, null, FORMAT, { cle: null, groupes: ["N", "M", "000"] })?.statut,
    ).toBe("illisible");
    expect(
      etatDuMatricule(INSCRIT, null, FORMAT, { cle: null, groupes: ["A", null, "000"] })?.statut,
    ).toBe("illisible");
    expect(
      etatDuMatricule(INSCRIT, null, FORMAT, { cle: "7654321C", groupes: ["A", "M", "000"] })
        ?.statut,
    ).toBe("illisible");
    // sans matricule inscrit, rien à comparer
    expect(
      etatDuMatricule(null, null, FORMAT, { cle: null, groupes: ["A", "M", "000"] })?.statut,
    ).toBe("illisible");
  });
});
