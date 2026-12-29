/**
 * Tour › Intégrité de l'application Android : les contrôles Play Integrity que le journal conserve.
 * Le compte par issue d'abord, puis les derniers verdicts : la société, la version, l'appareil, la
 * reconnaissance de l'application et de sa licence par Play, Play Protect, l'activité récente et le
 * risque d'accès. En observation seulement : le serveur consigne, il ne refuse jamais un appareil.
 * Lecture seule ; la base ne rend ce journal qu'à l'opérateur (`plateforme.integrite_de_l_application`).
 */
import { useQuery } from "@tanstack/react-query";
import type { VerdictDIntegriteDeLaTour } from "@malica/socle/ports/repositories";

import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

import { CARTE, OU, TEXTE, TITRE, dateLisible, ltr } from "./commun";
import { BandeauDeChiffres, Marque, Squelette, Vide } from "./ui";

const ISSUES = {
  ok: { cle: "tour.integrite.issue.ok", ton: "ok" },
  refus: { cle: "tour.integrite.issue.refus", ton: "stop" },
  erreur: { cle: "tour.integrite.issue.erreur", ton: "warn" },
} as const satisfies Record<
  VerdictDIntegriteDeLaTour["issue"],
  { cle: MessageKey; ton: "ok" | "stop" | "warn" }
>;

type Mots = Readonly<Record<string, MessageKey>>;

/** Les mots de Play et du serveur, dits dans la langue. Un mot nouveau chez Google se lit tel quel. */
const PARTOUT: Mots = {
  unevaluated: "tour.integrite.nonEvalue",
  inconnu: "tour.integrite.nonDit",
};
const APPAREIL: Mots = {
  fort: "tour.integrite.appareil.fort",
  certifie: "tour.integrite.appareil.certifie",
  basique: "tour.integrite.appareil.basique",
  aucun: "tour.integrite.appareil.aucun",
};
const MOTIF: Mots = {
  defi: "tour.integrite.motif.defi",
  paquet: "tour.integrite.motif.paquet",
  perime: "tour.integrite.motif.perime",
};
const APPLICATION: Mots = {
  play_recognized: "tour.integrite.application.play_recognized",
  unrecognized_version: "tour.integrite.application.unrecognized_version",
};
const LICENCE: Mots = {
  licensed: "tour.integrite.licence.licensed",
  unlicensed: "tour.integrite.licence.unlicensed",
};
const ACTIVITE: Mots = {
  level_1: "tour.integrite.activite.level_1",
  level_2: "tour.integrite.activite.level_2",
  level_3: "tour.integrite.activite.level_3",
  level_4: "tour.integrite.activite.level_4",
};
const PROTECT: Mots = {
  no_issues: "tour.integrite.protect.no_issues",
  no_data: "tour.integrite.protect.no_data",
  possible_risk: "tour.integrite.protect.possible_risk",
  medium_risk: "tour.integrite.protect.medium_risk",
  high_risk: "tour.integrite.protect.high_risk",
};
const RISQUE: Mots = {
  known_installed: "tour.integrite.risque.known_installed",
  known_capturing: "tour.integrite.risque.known_capturing",
  known_overlays: "tour.integrite.risque.known_overlays",
  known_controlling: "tour.integrite.risque.known_controlling",
  unknown_installed: "tour.integrite.risque.unknown_installed",
  unknown_capturing: "tour.integrite.risque.unknown_capturing",
  unknown_overlays: "tour.integrite.risque.unknown_overlays",
  unknown_controlling: "tour.integrite.risque.unknown_controlling",
};

export function LIntegriteDeLApplication() {
  const { t, locale } = useI18n();
  const q = useQuery({ queryKey: ["tour-integrite"], queryFn: () => office().tour.integrite() });

  return (
    <div className={CARTE} data-carte="integrite">
      <h2 className={TITRE}>{t("tour.integrite")}</h2>
      {q.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(q.error, OU, t("common.error"))}
        </p>
      ) : q.isPending ? (
        <Squelette lignes={3} />
      ) : (
        <>
          <p className={TEXTE}>{t("tour.integrite.sous", { jours: q.data.jours })}</p>
          {q.data.derniers.length === 0 ? (
            <Vide titre={t("tour.integrite.vide")} texte={t("tour.integrite.videAide")} />
          ) : (
            <>
              <BandeauDeChiffres
                chiffres={[
                  {
                    cle: "ok",
                    libelle: t("tour.integrite.compte.ok"),
                    valeur: quantite(String(q.data.compte.ok), locale),
                  },
                  {
                    cle: "refus",
                    libelle: t("tour.integrite.compte.refus"),
                    valeur: quantite(String(q.data.compte.refus), locale),
                    ton: "stop",
                  },
                  {
                    cle: "erreur",
                    libelle: t("tour.integrite.compte.erreur"),
                    valeur: quantite(String(q.data.compte.erreur), locale),
                    ton: "warn",
                  },
                ]}
              />
              <ul className="divide-y divide-border">
                {q.data.derniers.map((v) => (
                  <UnVerdict key={v.id} verdict={v} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Un contrôle : son issue, d'où il vient, puis ce que Play a dit, un mot par ligne au téléphone. */
function UnVerdict({ verdict: v }: { verdict: VerdictDIntegriteDeLaTour }) {
  const { t } = useI18n();
  const d = v.detail;
  const dire = (mots: Mots, mot: string) => {
    const cle = mots[mot] ?? PARTOUT[mot];
    return cle ? t(cle) : ltr(mot);
  };
  const champs: Array<[MessageKey, string | null]> = [
    // Le motif n'est dit que s'il explique un contrôle non conforme.
    ["tour.integrite.champ.motif", d.motif && d.motif !== "ok" ? dire(MOTIF, d.motif) : null],
    ["tour.integrite.champ.appareil", d.appareil ? dire(APPAREIL, d.appareil) : null],
    ["tour.integrite.champ.application", d.application ? dire(APPLICATION, d.application) : null],
    ["tour.integrite.champ.licence", d.licence ? dire(LICENCE, d.licence) : null],
    ["tour.integrite.champ.play_protect", d.play_protect ? dire(PROTECT, d.play_protect) : null],
    ["tour.integrite.champ.activite", d.activite ? dire(ACTIVITE, d.activite) : null],
    ["tour.integrite.champ.android", d.android ? String(d.android) : null],
    [
      "tour.integrite.champ.risque_d_acces",
      d.risque_d_acces
        ? d.risque_d_acces
            .split(",")
            .map((r) => dire(RISQUE, r))
            .join(" · ")
        : null,
    ],
  ];
  return (
    <li className="space-y-1.5 py-3" data-verdict={v.issue}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Marque ton={ISSUES[v.issue].ton}>{t(ISSUES[v.issue].cle)}</Marque>
        <p className={`${TEXTE} num`} dir="ltr">
          {dateLisible(v.le, true)}
        </p>
      </div>
      <p className="break-words text-[13px] font-medium">
        {v.societe ?? t("tour.integrite.horsDossier")}
        {v.version ? <span className="text-muted-foreground"> · {ltr(v.version)}</span> : null}
      </p>
      {/* Le message technique tel quel : la tour est l'outil des opérateurs, pas du client. */}
      {d.erreur ? <p className={`${TEXTE} break-words`}>{d.erreur}</p> : null}
      <dl className="grid gap-x-6 gap-y-1 text-[12.5px] sm:grid-cols-2">
        {champs.map(([cle, valeur]) =>
          valeur ? (
            <div key={cle} className="flex min-w-0 flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t(cle)}</dt>
              <dd className="min-w-0 break-words">{valeur}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </li>
  );
}
