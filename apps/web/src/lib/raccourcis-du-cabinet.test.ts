// @vitest-environment jsdom
/**
 * Les raccourcis à une touche de la comptabilité du cabinet (`raccourcis-du-cabinet.ts`) : chaque
 * touche presse le bouton qui porte son nom, et rien ne part depuis un champ, un bouton qui a le
 * focus ou une fenêtre ouverte — une touche qui validerait une écriture par erreur coûte cher.
 */
import { afterEach, describe, expect, it } from "vitest";

import { boutonDuRaccourci } from "./raccourcis-du-cabinet";

const touche = (key: string, cible: EventTarget = document.body, extra: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, ...extra });
  Object.defineProperty(e, "target", { value: cible });
  return e;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("les raccourcis à une touche", () => {
  it("Entrée, C et E pressent le bouton qui porte leur nom", () => {
    document.body.innerHTML = `
      <button data-raccourci="valider">V</button>
      <button data-raccourci="complement">C</button>
      <button data-raccourci="ecriture-libre">E</button>`;
    expect(boutonDuRaccourci(touche("Enter"), document)?.textContent).toBe("V");
    expect(boutonDuRaccourci(touche("c"), document)?.textContent).toBe("C");
    expect(boutonDuRaccourci(touche("E"), document)?.textContent).toBe("E");
  });

  it("rien dans un champ, sur un bouton focalisé, avec un modificateur, ou sous une fenêtre", () => {
    document.body.innerHTML = `<input /><button data-raccourci="valider">V</button>`;
    const champ = document.querySelector("input")!;
    const bouton = document.querySelector("button")!;
    expect(boutonDuRaccourci(touche("Enter", champ), document)).toBeNull();
    expect(boutonDuRaccourci(touche("Enter", bouton), document)).toBeNull();
    expect(
      boutonDuRaccourci(touche("Enter", document.body, { ctrlKey: true }), document),
    ).toBeNull();
    document.body.insertAdjacentHTML("beforeend", `<div role="dialog"></div>`);
    expect(boutonDuRaccourci(touche("Enter"), document)).toBeNull();
  });

  it("un bouton éteint ne se presse pas", () => {
    document.body.innerHTML = `<button data-raccourci="valider" disabled>V</button>`;
    expect(boutonDuRaccourci(touche("Enter"), document)).toBeNull();
  });
});
