/**
 * Tour › Catalogue des références (TOU-14) : ce que la base tient pour vrai — chaque taux, seuil ou paramètre,
 * avec sa SOURCE, sa date d'effet et le degré de confiance que la base lui donne. L'incertain s'affiche tel quel
 * (« à confirmer », « non trouvé ») ; un pack de juridiction non ratifié se dit non ratifié (la ratification est
 * un acte humain, jamais celui de l'IA ni du code). Lecture seule : une référence ne se saisit pas ici ; la TVA
 * et le droit de timbre ont leur écran (Fiscalité), les autres passent par une migration datée.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Fleche } from "@/components/malica/fleche";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { ConfianceDeReference } from "@malica/socle/ports/repositories";

import { ALERTE, CARTE, CHAMP, OU, SECONDAIRE, TEXTE, TITRE, dateLisible } from "./commun";
import { Squelette, Vide } from "./ui";

/** La taille d'une page du catalogue : une constante d'affichage. */
const PAGE = 100;
const CONFIANCES = [
  "confirme",
  "a_confirmer",
  "non_trouve",
] as const satisfies readonly ConfianceDeReference[];

/** Les couleurs de fonction : acquis, à confirmer, introuvable. */
const TON: Record<ConfianceDeReference, string> = {
  confirme: "text-etat-ok bg-etat-ok/10",
  a_confirmer: "text-etat-warn bg-etat-warn/10",
  non_trouve: "text-etat-stop bg-etat-stop/10",
};

export function LeCatalogueDeReferences() {
  const { t } = useI18n();
  const [confiance, setConfiance] = useState<ConfianceDeReference | "">("");
  const [recherche, setRecherche] = useState("");
  const [decalage, setDecalage] = useState(0);
  const texte = recherche.trim();
  const q = useQuery({
    queryKey: ["tour-catalogue", confiance, texte, decalage],
    queryFn: () =>
      office().tour.catalogue({
        ...(confiance === "" ? {} : { confiance }),
        ...(texte === "" ? {} : { recherche: texte }),
        limite: PAGE,
        decalage,
      }),
  });
  const c = q.data;
  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.catalogue.titre")}</h2>
      <p className={TEXTE}>{t("tour.catalogue.aide")}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          value={confiance}
          onChange={(e) => {
            setConfiance(e.target.value as ConfianceDeReference | "");
            setDecalage(0);
          }}
          aria-label={t("tour.catalogue.confiance")}
          className={CHAMP}
        >
          <option value="">{t("tour.catalogue.toutes")}</option>
          {CONFIANCES.map((k) => (
            <option key={k} value={k}>
              {t(`tour.catalogue.confiance.${k}`)}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={recherche}
          onChange={(e) => {
            setRecherche(e.target.value);
            setDecalage(0);
          }}
          aria-label={t("tour.catalogue.chercher")}
          placeholder={t("tour.catalogue.chercher")}
          className={CHAMP}
          dir="ltr"
        />
      </div>
      {q.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(q.error, OU, t("common.error"))}
        </p>
      ) : !c ? (
        <Squelette lignes={4} />
      ) : (
        <>
          {c.packs.length > 0 ? (
            <ul className="space-y-1 text-[12.5px]">
              {c.packs.map((p) => (
                <li
                  key={`${p.juridiction}-${p.version}`}
                  data-pack
                  className="flex flex-wrap gap-x-3"
                >
                  <span className="font-medium" dir="ltr">
                    {p.juridiction} · {p.version} · {p.devise}
                  </span>
                  <span className="text-muted-foreground">
                    {t("tour.catalogue.pack.depuis", { date: dateLisible(p.depuis) })}
                  </span>
                  {p.ratifie ? (
                    <span className="text-etat-ok">
                      {t("tour.catalogue.pack.ratifie", {
                        date: p.ratifie_le ? dateLisible(p.ratifie_le) : "—",
                      })}
                    </span>
                  ) : (
                    <span className={ALERTE}>{t("tour.catalogue.pack.nonRatifie")}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-[12.5px] text-muted-foreground">
            {t("tour.catalogue.total", { count: c.total })}
          </p>
          {c.lignes.length === 0 ? (
            <Vide titre={t("tour.catalogue.vide")} texte={t("tour.catalogue.videAide")} />
          ) : (
            <ul className="divide-y divide-border border border-border">
              {c.lignes.map((r) => (
                <li
                  key={`${r.domaine}-${r.juridiction}-${r.code}-${r.depuis}`}
                  data-reference
                  data-confiance={r.confiance}
                  className="grid gap-x-4 gap-y-1 px-3 py-3 text-[12.5px] sm:grid-cols-[1fr_auto]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="break-all font-mono text-[12.5px] font-medium" dir="ltr">
                      {r.code}
                    </p>
                    <p>
                      <bdi>{r.libelle}</bdi>
                    </p>
                    <p className="text-muted-foreground">
                      {r.source === "" ? t("tour.catalogue.sansSource") : <bdi>{r.source}</bdi>}
                    </p>
                    <p className="text-muted-foreground">
                      <span dir="ltr">
                        {r.juridiction} · {dateLisible(r.depuis)}
                        {r.jusqu_au ? (
                          <>
                            {" "}
                            <Fleche /> {dateLisible(r.jusqu_au)}
                          </>
                        ) : null}
                      </span>
                      {r.en_vigueur ? "" : ` · ${t("tour.catalogue.horsVigueur")}`}
                    </p>
                    {r.note ? (
                      <p className="break-words">
                        <bdi>{r.note}</bdi>
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-start gap-1 sm:items-end">
                    <span className="num break-all text-[13px] font-medium" dir="ltr">
                      {r.valeur}
                    </span>
                    <span
                      className={`inline-flex h-6 items-center px-2 text-[11.5px] font-medium ${TON[r.confiance]}`}
                    >
                      {t(`tour.catalogue.confiance.${r.confiance}`)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {c.total > PAGE ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={decalage === 0}
                onClick={() => setDecalage(Math.max(0, decalage - PAGE))}
                className={`${SECONDAIRE} min-h-[44px]`}
              >
                {t("tour.catalogue.precedent")}
              </button>
              <button
                type="button"
                disabled={decalage + PAGE >= c.total}
                onClick={() => setDecalage(decalage + PAGE)}
                className={`${SECONDAIRE} min-h-[44px]`}
              >
                {t("tour.catalogue.suivant")}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
