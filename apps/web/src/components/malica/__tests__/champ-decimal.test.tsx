// @vitest-environment jsdom
/** Un nombre se tape comme on l'écrit, quelle que soit la langue du navigateur et de l'écran. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const langue = vi.hoisted(() => ({ locale: "fr" }));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (k: string) => k, locale: langue.locale }) }));

import { ChampDecimal } from "../champ-decimal";

const recu = vi.fn();
function Champ({ depart = "", ...props }: { depart?: string; signe?: boolean }) {
  const [valeur, setValeur] = useState(depart);
  return (
    <ChampDecimal
      aria-label="montant"
      valeur={valeur}
      borne={{ max: 5000, message: "trop" }}
      onChange={(v) => {
        recu(v);
        setValeur(v);
      }}
      {...props}
    />
  );
}
const champ = () => screen.getByLabelText<HTMLInputElement>("montant");
const taper = (value: string) => fireEvent.change(champ(), { target: { value } });

afterEach(() => {
  cleanup();
  recu.mockClear();
  langue.locale = "fr";
});

describe("un nombre à décimales", () => {
  it.each([
    ["1250,500", "1250.500"],
    ["1250.500", "1250.500"],
    ["1 250,5", "1250.5"],
    ["١٢٥٠٫٥", "1250.5"],
  ])("« %s » se lit %s, et le champ garde ce qui est tapé", (tape, relu) => {
    render(<Champ />);
    taper(tape);
    expect(recu).toHaveBeenLastCalledWith(relu);
    expect(champ().value).toBe(tape);
    expect(champ().validationMessage).toBe("");
  });

  it("se lit de gauche à droite, en arabe aussi", () => {
    langue.locale = "ar";
    render(<Champ signe />);
    expect(champ().dir).toBe("ltr");
  });

  it("la valeur de départ s'écrit dans la langue de l'écran", () => {
    render(<Champ depart="450.500" />);
    expect(champ().value).toBe("450,500");
    cleanup();
    langue.locale = "ar";
    render(<Champ depart="450.500" />);
    expect(champ().value).toBe("450.500");
  });

  it.each([
    ["1,250.500", "saisie.refus.illisible"],
    ["-5", "saisie.refus.negatif"],
    ["1,2345", "saisie.refus.tropPrecis"],
    ["6000", "trop"],
  ])("« %s » ne part pas, et le champ dit pourquoi", (tape, raison) => {
    render(<Champ />);
    taper(tape);
    expect(champ().validationMessage).toBe(raison);
    expect(champ().value).toBe(tape);
    taper("12");
    expect(champ().validationMessage).toBe("");
  });

  it("une quantité peut être négative, quand l'écran l'admet", () => {
    render(<Champ signe />);
    taper("-1,5");
    expect(recu).toHaveBeenLastCalledWith("-1.5");
    expect(champ().validationMessage).toBe("");
  });
});
