/**
 * Le courriel d'invitation et son envoi par Brevo.
 *
 *   node --experimental-strip-types --test src/courriel/courriel.test.ts
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { configurationCourriel, envoyerParBrevo, type Expedition } from "./brevo.ts";
import { courrielInvitation, envoyerInvitation } from "./invitation.ts";
import { textesDEssai } from "./libelles-d-essai.ts";

const INVITATION = {
  cabinet: "Cabinet d'Expertises CADG",
  pme: "ALGORIA FACTORY SARL",
  lien: "https://app.malica.tn/invitation/" + "a".repeat(64),
  expireLe: new Date("2026-10-18T10:00:00Z"),
  textes: textesDEssai("fr", "ar"),
};

describe("le courriel d'invitation", () => {
  it("dit qui invite, pour quel dossier, et porte le lien", () => {
    const c = courrielInvitation(INVITATION);
    assert.match(c.sujet, /Cabinet d'Expertises CADG/);
    for (const texte of [c.html, c.texte]) {
      assert.ok(texte.includes("ALGORIA FACTORY SARL"), "le nom du dossier");
      assert.ok(texte.includes(INVITATION.lien), "le lien");
    }
    assert.ok(c.html.includes(`href="${INVITATION.lien}"`), "le bouton mène au lien");
  });

  it("dit jusqu'à quand le lien vaut, en date lisible", () => {
    const c = courrielInvitation(INVITATION);
    assert.match(c.texte, /18 octobre 2026/);
    assert.match(c.html, /18 octobre 2026/);
  });

  it("échappe ce que le cabinet a saisi", () => {
    const c = courrielInvitation({ ...INVITATION, pme: `<script>alert("x")</script> & fils` });
    assert.ok(!c.html.includes("<script>"), "aucune balise injectée");
    assert.ok(c.html.includes("&lt;script&gt;"));
    assert.ok(c.html.includes("&amp; fils"));
  });

  it("refuse un lien qui n'est pas http(s)", () => {
    assert.throws(() => courrielInvitation({ ...INVITATION, lien: "javascript:alert(1)" }));
  });

  it("tient sans feuille externe ; sa seule image est le repère, servi par l'appli elle-même", () => {
    const c = courrielInvitation(INVITATION);
    const origine = new URL(INVITATION.lien).origin;
    assert.ok(!/<link\b/i.test(c.html), "aucune feuille externe");
    const images = [...c.html.matchAll(/<img\b[^>]*src="([^"]+)"/gi)].map((m) => m[1]!);
    assert.ok(images.length > 0, "le repère rG");
    for (const src of images) assert.ok(src.startsWith(`${origine}/courriel/rg-`), src);
    assert.match(c.html, /alt="Malica Office"/, "bloquée, l'image laisse son nom");
    assert.match(c.html, /^<!doctype html>/i);
  });
});

describe("l'invitation bilingue", () => {
  /** Le bloc d'une langue dans la carte, sans celui de l'autre. */
  const bloc = (html: string, langue: string, dir: string) => {
    const debut = html.indexOf(`<td lang="${langue}" dir="${dir}">`);
    assert.ok(debut > 0, `le bloc ${langue}`);
    const suivant = html.indexOf('<td lang="', debut + 1);
    return html.slice(debut, suivant > 0 ? suivant : html.indexOf('class="m-pad" lang='));
  };

  it("un seul courriel : le français puis l'arabe, chacun avec son bouton vers le même lien", () => {
    const { html, texte } = courrielInvitation(INVITATION);
    assert.ok(html.indexOf('<td lang="fr" dir="ltr">') < html.indexOf('<td lang="ar" dir="rtl">'));
    for (const [langue, dir, bouton] of [
      ["fr", "ltr", "Rejoindre mon espace"],
      ["ar", "rtl", "الانضمام إلى فضائي"],
    ] as const) {
      const b = bloc(html, langue, dir);
      assert.ok(b.includes(`href="${INVITATION.lien}"`), langue);
      assert.ok(b.includes(bouton), bouton);
    }
    assert.ok(texte.indexOf("Rejoindre mon espace") < texte.indexOf("الانضمام إلى فضائي"));
    assert.equal(texte.split(INVITATION.lien).length - 1, 2, "le lien, dans chaque langue");
  });

  it("la date se dit dans chaque langue ; en arabe, avec les mois de Tunisie", () => {
    const expireLe = new Date("2027-01-05T10:00:00Z");
    const { texte } = courrielInvitation({ ...INVITATION, expireLe });
    assert.match(texte, /5 janvier 2027/);
    assert.match(texte, /5 جانفي 2027/);
    const anglais = courrielInvitation({ ...INVITATION, expireLe, textes: textesDEssai("en") });
    assert.match(anglais.texte, /5 January 2027/);
  });

  it("le matricule et l'adresse gardent leur sens dans le bloc arabe", () => {
    const carte = {
      matricule: "1234567A/A/M/000",
      offre: null,
      payeur: null,
      invitant: null,
      comptabiliteInvitee: null,
    };
    const b = bloc(courrielInvitation({ ...INVITATION, carte }).html, "ar", "rtl");
    assert.match(b, /dir="ltr">1234567A\/A\/M\/000</);
    assert.match(b, new RegExp(`dir="ltr"><a [^>]*href="${INVITATION.lien}"`));
  });

  it("l'objet dit les deux langues, ou le français seul au-delà de 120 caractères", () => {
    const court = courrielInvitation({ ...INVITATION, cabinet: "Compta Nord" }).sujet;
    assert.equal(
      court,
      "Compta Nord vous ouvre votre espace Malica · Compta Nord يفتح لكم فضاءكم على Malica",
    );
    const nom = "Société d'Expertise Comptable et de Conseil du Grand Tunis";
    assert.equal(
      courrielInvitation({ ...INVITATION, cabinet: nom }).sujet,
      `${nom} vous ouvre votre espace Malica`,
    );
  });

  it("en anglais au choix : une seule langue, sans bloc arabe", () => {
    const c = courrielInvitation({ ...INVITATION, textes: textesDEssai("en") });
    assert.match(c.html, /<html lang="en" dir="ltr">/);
    assert.match(c.html, /Join my space/);
    assert.doesNotMatch(c.html, /dir="rtl"|Rejoindre mon espace/);
  });

  it("sans nom de comptabilité, chaque langue dit le sien", () => {
    const { texte } = courrielInvitation({ ...INVITATION, cabinet: null });
    assert.match(texte, /Votre comptabilité a ouvert le dossier/);
    assert.match(texte, /فتح محاسبكم ملف/);
  });
});

describe("la carte de l'invitation (maquettes E06, E07)", () => {
  const CARTE = {
    matricule: "1234567A/A/M/000",
    offre: "Team",
    payeur: "comptabilite" as const,
    invitant: null,
    comptabiliteInvitee: null,
  };

  it("au dirigeant : la société, son matricule, sa comptabilité et son offre", () => {
    const c = courrielInvitation({ ...INVITATION, carte: CARTE });
    assert.match(c.html, />AF</, "les initiales de la société");
    assert.match(c.html, /1234567A\/A\/M\/000/);
    assert.match(c.html, /Team · prise en charge par la comptabilité/);
    assert.match(c.texte, /Lien personnel, valable jusqu'au 18 octobre 2026/);
  });

  it("à la comptabilité : qui invite, l'offre à la charge de la société, le mandat", () => {
    const c = courrielInvitation({
      ...INVITATION,
      cabinet: null,
      pour: "comptabilite",
      carte: {
        ...CARTE,
        payeur: "societe",
        invitant: "Personne Essai",
        comptabiliteInvitee: "Cabinet Essai",
      },
    });
    assert.match(c.html, /Personne Essai<\/strong> vous invite à tenir la comptabilité de/);
    assert.match(c.html, /Son abonnement reste à sa charge\./);
    assert.match(c.html, /Team · à sa charge/);
    assert.match(c.html, /actif dès votre accord/);
    assert.match(c.html, /Demande de mandat/);
    assert.match(c.html, /Cabinet Essai/, "la pastille : sa comptabilité");
  });
});

describe("la configuration d'envoi", () => {
  it("sans clé, rien n'est configuré — et on le dit", () => {
    assert.equal(configurationCourriel({}), null);
  });

  it("avec clé, expéditeur et adresse publique, elle est complète", () => {
    const c = configurationCourriel({
      BREVO_API_KEY: "cle",
      MALICA_COURRIEL_EXPEDITEUR: "w.barouni@algoria-factory.com",
      MALICA_COURRIEL_NOM: "Malica Office",
      MALICA_URL_PUBLIQUE: "http://localhost:8080/",
    });
    assert.deepEqual(c, {
      cle: "cle",
      expediteur: { email: "w.barouni@algoria-factory.com", nom: "Malica Office" },
      urlPublique: "http://localhost:8080",
    });
  });

  it("une clé sans expéditeur ni adresse publique est une erreur, pas un silence", () => {
    assert.throws(
      () => configurationCourriel({ BREVO_API_KEY: "cle" }),
      /MALICA_COURRIEL_EXPEDITEUR/,
    );
  });
});

describe("l'envoi par Brevo", () => {
  const expedition: Expedition = {
    cle: "cle-secrete",
    expediteur: { email: "w.barouni@algoria-factory.com", nom: "Malica Office" },
    destinataire: "contact@algoria-factory.com",
    sujet: "Sujet",
    html: "<p>corps</p>",
    texte: "corps",
  };

  it("poste le courriel transactionnel à l'API de Brevo, la clé en en-tête", async () => {
    let appel: { url: string; init: RequestInit } | undefined;
    const faux = async (url: string | URL | Request, init?: RequestInit) => {
      appel = { url: String(url), init: init ?? {} };
      return new Response(JSON.stringify({ messageId: "<m@brevo>" }), { status: 201 });
    };
    const r = await envoyerParBrevo(expedition, faux as typeof fetch);
    assert.equal(r.messageId, "<m@brevo>");
    assert.equal(appel!.url, "https://api.brevo.com/v3/smtp/email");
    assert.equal(appel!.init.method, "POST");
    const entetes = new Headers(appel!.init.headers);
    assert.equal(entetes.get("api-key"), "cle-secrete");
    const corps = JSON.parse(String(appel!.init.body));
    assert.deepEqual(corps.sender, {
      email: "w.barouni@algoria-factory.com",
      name: "Malica Office",
    });
    assert.deepEqual(corps.to, [{ email: "contact@algoria-factory.com" }]);
    assert.equal(corps.htmlContent, "<p>corps</p>");
    assert.equal(corps.textContent, "corps");
  });

  it("un refus de Brevo remonte avec son statut, sans la clé", async () => {
    const faux = async () => new Response('{"message":"unauthorized"}', { status: 401 });
    await assert.rejects(envoyerParBrevo(expedition, faux as typeof fetch), (e: Error) => {
      assert.match(e.message, /401/);
      assert.ok(!e.message.includes("cle-secrete"));
      return true;
    });
  });
});

describe("l'envoi d'une invitation", () => {
  const invitation = {
    cabinet: "Cabinet d'Expertises CADG",
    pme: "ALGORIA FACTORY SARL",
    email: "contact@algoria-factory.com",
    jeton: "b".repeat(64),
    preuve: "p".repeat(43),
    expireLe: new Date("2026-10-18T10:00:00Z"),
    textes: textesDEssai("fr", "ar"),
  };
  const config = {
    cle: "cle",
    expediteur: { email: "w.barouni@algoria-factory.com", nom: "Malica Office" },
    urlPublique: "http://localhost:8080",
  };

  it("sans configuration : rien ne part, et le lien reste à transmettre", async () => {
    const r = await envoyerInvitation(invitation, null);
    assert.deepEqual(r, { courriel: "non_configure", lien: null });
  });

  it("configuré : le courriel part, et porte le lien de l'adresse publique", async () => {
    let corps: { to: { email: string }[]; htmlContent: string } | undefined;
    const faux = async (_u: string | URL | Request, init?: RequestInit) => {
      corps = JSON.parse(String(init?.body));
      return new Response("{}", { status: 201 });
    };
    const r = await envoyerInvitation(invitation, config, faux as typeof fetch);
    const lien = "http://localhost:8080/invitation#" + "b".repeat(64);
    assert.deepEqual(r, { courriel: "envoye", lien });
    assert.deepEqual(corps!.to, [{ email: "contact@algoria-factory.com" }]);
    assert.ok(corps!.htmlContent.includes(lien));
  });

  it("Brevo refuse : l'invitation vaut quand même, et le lien reste à transmettre", async () => {
    const faux = async () => new Response("{}", { status: 401 });
    const r = await envoyerInvitation(invitation, config, faux as typeof fetch);
    assert.equal(r.courriel, "echec");
    assert.equal(r.lien, "http://localhost:8080/invitation#" + "b".repeat(64));
  });
});
