import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { ecrireLeMontantEnLettres } from "@malica/socle/montant-ecrit-en-lettres";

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
  "المبلغ ألفان ومائة دينار.",
  "You owe five thousand dinars.",
  "You owe fifty Tunisian dinars.",
  "The rate is twenty-five percent.",
  "The rate is nineteen point five per cent.",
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
  "المبلغ أربعة آلاف ومائتا دينار.",
  "You owe four thousand two hundred Tunisian dinars.",
  "Two thousand three hundred and forty-five dinars and three hundred millimes.",
  "The rate is nineteen percent.",
];

/** Un mot de nombre n'y affirme aucun montant. */
const SANS_MONTANT = [
  "Un client vous doit une facture, deux pièces manquent et trois écritures attendent.",
  "Les entreprises paient des millions de dinars de taxes.",
  "Le délai court sur un logement neuf, et un dinar reste un dinar.",
  "Mille mercis pour votre facture.",
  "بضعة آلاف دينار من الفواتير.",
  "One client owes you an invoice, two documents are missing and ten days remain.",
  "Companies pay thousands of dinars in tax.",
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

  it("tout montant que le produit sait écrire se relit au même montant, dans les trois langues", () => {
    const latin = {
      majeure: { singulier: "dinar", pluriel: "dinars" },
      mineure: { singulier: "millime", pluriel: "millimes" },
    };
    const arabe = {
      majeure: { singulier: "دينار", pluriel: "دنانير", duel: "ديناران", accusatif: "دينارا" },
      mineure: { singulier: "مليم", pluriel: "مليمات", duel: "مليمان", accusatif: "مليما" },
    };
    const montants = [3, 11, 21, 71, 80, 99, 100, 101, 200, 999];
    for (const multiple of [1e3, 1e6, 1e9])
      for (const n of [2, 3, 11, 71, 100, 200])
        for (const reste of [0, 100, 1_100, 2_345]) montants.push(n * multiple + reste);
    for (const [langue, noms] of [
      ["fr", latin],
      ["en", latin],
      ["ar", arabe],
    ] as const)
      for (const montant of montants)
        for (const millimes of ["", ".345"]) {
          const ecrit = ecrireLeMontantEnLettres(`${montant}${millimes}`, 3, langue, noms);
          assert.equal(
            Number.parseFloat(enChiffres(ecrit, configuration.lettres)),
            Number(`${montant}${millimes}`),
            ecrit,
          );
        }
  });

  it("une moitié se compte : « un million et demi » ne passe pas pour un million", () => {
    for (const [phrase, valeur] of [
      ["un demi-million de dinars", 500_000],
      ["un million et demi de dinars", 1_500_000],
      ["deux millions et demi de dinars", 2_500_000],
      ["2 millions et demi de dinars", 2_500_000],
      ["deux et demi pour cent", 2.5],
      ["half a million dinars", 500_000],
      ["one and a half million dinars", 1_500_000],
      ["two and a half million dinars", 2_500_000],
      ["نصف مليون دينار", 500_000],
      ["مليون ونصف دينار", 1_500_000],
      ["مليون ونصف المليون دينار", 1_500_000],
      ["ألفان ونصف دينار", 2_500],
    ] as const)
      assert.equal(Number.parseFloat(enChiffres(phrase, configuration.lettres)), valeur, phrase);
    for (const phrase of [
      "la moitié des factures",
      "half of the invoices",
      "une demi-journée",
      "نصف الفواتير",
    ])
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
