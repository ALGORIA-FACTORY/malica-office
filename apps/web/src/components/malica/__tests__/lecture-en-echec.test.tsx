// @vitest-environment jsdom
/** Une lecture en échec dit sa raison et se relance ; tant que tout se lit, rien ne se montre. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { I18nProvider } from "@/i18n";

const lecture = (echoue: boolean, isFetching = false) => ({
  isError: echoue,
  isFetching,
  error: echoue ? new Error("panne d'essai") : null,
  refetch: vi.fn(),
});

const montrer = (lectures: ReturnType<typeof lecture>[]) =>
  render(
    createElement(I18nProvider, null, createElement(LectureEnEchec, { lectures, ou: "essai" })),
  );

describe("une lecture en échec", () => {
  afterEach(cleanup);

  it("ne montre rien tant qu'aucune n'a échoué", () => {
    const { container } = montrer([lecture(false), lecture(false)]);
    expect(container.childElementCount).toBe(0);
  });

  it("se dit une seule fois, et « Réessayer » ne relance que celles qui ont échoué", () => {
    const lue = lecture(false);
    const echouees = [lecture(true), lecture(true)];
    montrer([lue, ...echouees]);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    for (const l of echouees) expect(l.refetch).toHaveBeenCalledTimes(1);
    expect(lue.refetch).not.toHaveBeenCalled();
  });

  it("ne se relance pas deux fois pendant qu'elle se relit", () => {
    montrer([lecture(true, true)]);
    expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  });
});
