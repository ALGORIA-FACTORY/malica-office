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
  "Germany",
  "Singapore",
  "European Union",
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
    expect(texte).toContain("Last updated: 29 December 2026");
    expect(texte).toContain("مناولين تقنيين");
  });
});

describe("la page de confidentialité est complète dans les trois langues", () => {
  const article = (langue: string) => {
    const { container } = render(<Page />);
    const a = container.querySelector<HTMLElement>(`article[lang="${langue}"]`);
    expect(a, langue).not.toBeNull();
    return a!;
  };

  it("français, arabe, puis anglais, avec les mêmes rubriques", () => {
    const { container } = render(<Page />);
    const articles = [...container.querySelectorAll("article")];
    expect(articles.map((a) => a.lang)).toEqual(["fr", "ar", "en"]);
    const forme = (a: Element) => [
      a.querySelectorAll("section").length,
      a.querySelectorAll("li").length,
      a.querySelectorAll('a[href^="mailto:"]').length,
    ];
    expect(forme(articles[2]!)).toEqual(forme(articles[0]!));
    expect(forme(articles[1]!)).toEqual(forme(articles[0]!));
  });

  it.each([
    [
      "fr",
      "Cette page est publiée en français et en arabe, avec la même valeur. En cas d'écart entre les deux, le sens le plus favorable à la personne concernée s'applique. La version anglaise est une traduction d'information.",
    ],
    [
      "ar",
      "تُنشر هذه الصفحة بالفرنسية والعربية بالقيمة نفسها. عند وجود اختلاف بينهما، يُعتمد المعنى الأكثر فائدة للشخص المعني. النسخة الإنجليزية ترجمة للإعلام فقط.",
    ],
    [
      "en",
      "This page is published in French and Arabic, which carry equal weight. If they differ, the meaning more favourable to the person concerned applies. This English version is a translation for information only.",
    ],
  ])("%s : dit quelle langue fait foi, juste sous le titre", (langue, mention) => {
    const dessous = article(langue).querySelector("h1")?.nextElementSibling;
    expect(dessous?.textContent).toBe(mention);
  });

  it("l'anglais a son ancre de suppression, et son objet de courriel", () => {
    const suppression = article("en").querySelector("section#deletion");
    expect(suppression).not.toBeNull();
    expect(suppression!.querySelector("a")?.getAttribute("href")).toBe(
      "mailto:hello@algoria-factory.com?subject=Deletion%20of%20my%20data",
    );
    expect(document.querySelectorAll("#deletion")).toHaveLength(1);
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

describe("les deux textes de la page disent la même chose", () => {
  /** Le texte d'un article, ses blancs ramenés à un seul. */
  const article = (langue: "fr" | "ar") => {
    const { container } = render(<Page />);
    const texte = container.querySelector(`article[lang="${langue}"]`)!;
    return { texte: texte.textContent!.replace(/\s+/g, " "), noeud: texte };
  };

  it("en arabe aussi : la photo de profil, ce qu'on en fait, qui la voit, et comment la retirer", () => {
    const { texte } = article("ar");
    expect(texte).toContain("صورة لملفك الشخصي");
    expect(texte).toContain("دون البيانات الوصفية للصورة الأصلية");
    expect(texte).toContain("ولا يراها إلا أعضاء المؤسسات التي تنتمي إليها وإدارة المنصة");
    expect(texte).toContain("يمكنك إزالتها في أي وقت من الإعدادات");
  });

  it("en arabe aussi : le mot de passe est une empreinte, et les documents sont gardés", () => {
    const { texte } = article("ar");
    expect(texte).toContain("محفوظة في شكل بصمة لا يمكن قراءتها أبدًا");
    expect(texte).toContain("الفواتير والتذاكر والإيصالات والوثائق");
  });

  it("la photo de profil est parmi ce qui est supprimé, dans les deux langues", () => {
    const supprime = (langue: "fr" | "ar", titre: string) =>
      [...article(langue).noeud.querySelectorAll("p")]
        .find((p) => p.querySelector("strong")?.textContent === titre)!
        .textContent!.replace(/\s+/g, " ");
    expect(supprime("fr", "Ce qui est supprimé")).toContain("photo de profil");
    cleanup();
    expect(supprime("ar", "ما يُحذف")).toContain("صورة ملفك الشخصي");
  });

  it("en arabe, le courriel de suppression porte l'objet que le texte annonce", () => {
    const { noeud } = article("ar");
    const lien = noeud.querySelector<HTMLAnchorElement>('a[href*="subject="]')!;
    expect(new URL(lien.href).searchParams.get("subject")).toBe("حذف بياناتي");
  });

  it("chaque texte porte sa date de mise à jour, dans sa langue et avec les mois d'usage en Tunisie", () => {
    const fr = /Mise à jour\s?: (\d{1,2}) (\p{L}+) (\d{4})/u.exec(article("fr").texte);
    expect(fr, "la date du texte français").not.toBeNull();
    cleanup();
    const ar = /آخر تحديث: (\d{1,2}) (\p{L}+) (\d{4})/u.exec(article("ar").texte);
    expect(ar, "la date du texte arabe").not.toBeNull();
    // Le même jour dans les deux langues.
    expect([ar![1], ar![3]]).toEqual([fr![1], fr![3]]);
    const mois = Array.from({ length: 12 }, (_, m) =>
      ["fr", "ar-TN"].map((l) =>
        new Intl.DateTimeFormat(l, { month: "long", timeZone: "UTC" }).format(Date.UTC(2026, m, 1)),
      ),
    );
    expect(mois).toContainEqual([fr![2], ar![2]]);
  });
});

describe("la page dit à la personne ce qu'elle a le droit de savoir", () => {
  const francais = () => {
    const { container } = render(<Page />);
    return container.querySelector('article[lang="fr"]')!.textContent!.replace(/\s+/g, " ");
  };

  it("ce qui est nécessaire, ce qui est facultatif", () => {
    expect(francais()).toMatch(/photo est facultative/i);
  });

  it("qu'elle peut retirer son accord, et à qui s'adresser si la réponse ne la satisfait pas", () => {
    const texte = francais();
    expect(texte).toMatch(/retirer votre accord/i);
    expect(texte).toContain("Instance nationale de protection des données personnelles");
  });

  it("que des sous-traitants envoient les courriels et reçoivent les paiements en ligne", () => {
    const texte = francais();
    expect(texte).toMatch(/envoi des courriels/i);
    expect(texte).toMatch(/paiement en ligne/i);
  });

  it("qui décide du traitement de ses pièces, et qui répond de son compte", () => {
    const texte = francais();
    expect(texte).toMatch(/décide du traitement/i);
    expect(texte).toMatch(/Algoria Factory est responsable/i);
  });

  it("que son compte se supprime à sa demande, et que les pièces se gardent au moins dix ans", () => {
    const texte = francais();
    expect(texte).not.toContain("Un compte fermé est supprimé");
    expect(texte).toMatch(/à votre demande, nous supprimons votre compte/i);
    expect(texte).toMatch(/au moins dix ans/i);
  });
});
