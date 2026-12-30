import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import {
  lireConfigurationAssistant,
  type ConfigurationDeLAssistant,
} from "./malica/assistant/configuration.ts";
import { GardeDesChiffres } from "./malica/assistant/garde.ts";
import { enChiffres } from "./malica/assistant/lettres-en-chiffres.ts";

const ADRESSE = process.env["DATABASE_URL_ADMIN"];

const SOURCES =
  "TVA à payer 4 200,000 TND ; facture 2 345,300 TND ; prix 2 000,000 TND ; loyer 15 000,000 TND ; taux 19 %";

const FAUX = [
  "Vous devez quatre mille trois cents dinars de TVA.",
  "Le taux est (**vingt-cinq pour cent**).",
  "Le taux est de dix-neuf virgule cinq pour cent.",
  "Deux mille trois cent cinquante-quatre dinars et trois cents millimes.",
  "Votre dette est de deux millions de dinars.",
  "Le prix est de trois mille euros.",
  "Le taux est de １３ %.",
  "عليك دفع خمسة آلاف دينار.",
  "تدفع بخمسة آلاف دينار.",
  "المبلغ ألف دينار.",
  "النسبة خمسة وعشرون في المائة.",
];

const JUSTES = [
  "Vous devez quatre mille deux cents dinars de TVA.",
  "Vous devez **quatre mille deux cents dinars** de TVA.",
  "Le taux est de dix-neuf pour cent.",
  "Deux mille trois cent quarante-cinq dinars et trois cents millimes.",
  "Le prix est de deux mille TND.",
  "Le taux est de １９ %.",
  "عليك دفع أربعة آلاف ومائتي دينار.",
  "المبلغ ألفا دينار.",
  "تدفع بخمسة عشر ألف دينار.",
  "النسبة تسعة عشر بالمائة.",
];

/** Un mot de nombre n'y affirme aucun montant. */
const SANS_MONTANT = [
  "Un client vous doit une facture, deux pièces manquent et trois écritures attendent.",
  "Les entreprises paient des millions de dinars de taxes.",
  "Le délai court sur un logement neuf, et un dinar reste un dinar.",
  "Mille mercis pour votre facture.",
  "بضعة آلاف دينار من الفواتير.",
];

describe("un montant écrit en lettres se juge comme en chiffres", { skip: !ADRESSE }, () => {
  let db: pg.Client;
  let configuration: ConfigurationDeLAssistant;

  before(async () => {
    db = new pg.Client({ connectionString: ADRESSE });
    await db.connect();
    await db.query("begin");
    await db.query("select set_config('malica.origine', 'serveur', true)");
    const { rows } = await db.query<{ c: unknown }>("select public.assistant_configuration() as c");
    await db.query("rollback");
    configuration = lireConfigurationAssistant(rows[0]!.c);
  });
  after(() => db.end());

  const dit = (phrase: string, question = "Combien ?", texte = SOURCES): string => {
    const garde = new GardeDesChiffres(question, configuration.garde, configuration.lettres);
    garde.ajouterSource({ cle: "k", genre: "piece", titre: "Pièce", objetId: null, texte });
    garde.ouvrirBloc();
    return garde.recevoirTexte(phrase) + garde.fermerBloc().aEmettre;
  };

  for (const phrase of FAUX) it(`retire : ${phrase}`, () => assert.equal(dit(phrase).trim(), ""));
  for (const phrase of [...JUSTES, ...SANS_MONTANT])
    it(`garde, telle qu'écrite : ${phrase}`, () => assert.equal(dit(phrase), phrase));

  it("une phrase sans montant ne change pas", () => {
    for (const phrase of SANS_MONTANT)
      assert.equal(enChiffres(phrase, configuration.lettres), phrase);
  });

  it("la question et la loi en lettres fondent une réponse en chiffres, et l'inverse", () => {
    const reponse = "Votre budget est de 5 000 dinars.";
    assert.equal(dit(reponse, "J'ai cinq mille dinars."), reponse);
    const enLettres = "Votre budget est de cinq mille dinars.";
    assert.equal(dit(enLettres, "J'ai 5 000 dinars."), enLettres);
    const taux = "La retenue est de 15 %.";
    assert.equal(dit(taux, "?", "une retenue de quinze pour cent du montant brut"), taux);
    assert.equal(dit(taux, "?", "une retenue sur le montant brut").trim(), "");
  });
});
