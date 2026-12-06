// @vitest-environment jsdom
/**
 * La page publique `/confidentialite` (décision du dirigeant, 6 décembre 2026) :
 *
 *   - elle ne nomme aucun prestataire ni pays d'hébergement — les prestataires
 *     changent, la page doit rester vraie ;
 *   - elle a une flèche de retour : l'historique quand il existe, la racine
 *     sinon (qui trie déjà entre la coque, la connexion et les espaces).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ peutRevenir: false, retour: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  Link: ({
    to,
    children,
    onClick,
    ...attributs
  }: {
    to: string;
    children: ReactNode;
    onClick?: (e: { preventDefault: () => void }) => void;
    [cle: string]: unknown;
  }) => (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e);
        // jsdom ne navigue pas : seul compte ce que la page a demandé au routeur.
        e.preventDefault();
      }}
      {...attributs}
    >
      {children}
    </a>
  ),
  useRouter: () => ({ history: { back: nav.retour } }),
  useCanGoBack: () => nav.peutRevenir,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));

const { Route } = await import("../routes/confidentialite");
const Page = (Route as unknown as { options: { component: ComponentType } }).options.component;

/** Prestataires et pays que la page ne doit plus jamais publier. */
const INTERDITS = [
  "Hetzner",
  "Storage Box",
  "Alibaba",
  "Model Studio",
  "DeepSeek",
  "Qwen",
  "Mistral",
  "Sentry",
  "Capgo",
  "Google Cloud",
  "Google Play",
  "Allemagne",
  "Singapour",
  "Union européenne",
  "ألمانيا",
  "سنغافورة",
  "الاتحاد الأوروبي",
];

beforeEach(() => {
  nav.peutRevenir = false;
  nav.retour.mockReset();
});
afterEach(cleanup);

describe("la page de confidentialité ne nomme aucun prestataire", () => {
  it.each(INTERDITS)("« %s » n'apparaît pas dans le texte public", (nom) => {
    const { container } = render(<Page />);
    expect(container.textContent?.toLowerCase()).not.toContain(nom.toLowerCase());
  });

  it("dit le rôle des sous-traitants et garde les droits, le contact et les durées", () => {
    const { container } = render(<Page />);
    const texte = container.textContent ?? "";
    expect(texte).toContain("serveurs exploités pour Algoria Factory");
    expect(texte).toContain("sous-traitants techniques");
    expect(texte).toContain("loi organique n° 2004-63");
    expect(texte).toContain("hello@algoria-factory.com");
    expect(texte).toContain("trente jours");
    expect(texte).toContain("dix ans");
    expect(texte).toContain("Mise à jour : 6 décembre 2026");
    expect(texte).toContain("مناولين تقنيين");
  });
});

describe("la page de confidentialité a un chemin de retour", () => {
  it("une flèche nommée, en tête de page", () => {
    render(<Page />);
    const fleche = screen.getByRole("link", { name: "common.retour" });
    expect(fleche.hasAttribute("data-confidentialite-retour")).toBe(true);
    expect(fleche.closest("header")).not.toBeNull();
    // Le glyphe se retourne en arabe.
    expect(fleche.querySelector("svg")?.getAttribute("class")).toContain("rtl:-scale-x-100");
  });

  it("revient dans l'historique quand il y en a un", () => {
    nav.peutRevenir = true;
    render(<Page />);
    fireEvent.click(screen.getByRole("link", { name: "common.retour" }));
    expect(nav.retour).toHaveBeenCalledTimes(1);
  });

  it("sans historique, mène à la racine sans toucher à l'historique", () => {
    render(<Page />);
    const fleche = screen.getByRole("link", { name: "common.retour" });
    expect(fleche.getAttribute("href")).toBe("/");
    fireEvent.click(fleche);
    expect(nav.retour).not.toHaveBeenCalled();
  });
});
