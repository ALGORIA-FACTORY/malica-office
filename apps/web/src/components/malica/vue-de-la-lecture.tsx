/**
 * Le détail d'une pièce typée, relu à « Vérifier la lecture » : les soldes et les lignes d'un
 * relevé, le quorum, l'affectation et les résolutions avec leurs voix d'un procès-verbal.
 *
 * Recette du 27 novembre 2026 (OCR-26, OCR-27) : l'écran n'en montrait que l'en-tête ; un solde
 * faux ou une voix mal lue passaient sans que la personne puisse relire la somme. Ici chaque valeur
 * se montre, une valeur non lue se dit « je n'ai pas lu » (jamais zéro, jamais le silence), et ce
 * qui se ferme — ou ne se ferme pas, avec la ligne en cause — se dit par un MOT, pas par la seule
 * couleur.
 *
 * Aucun calcul ici ni aucun verdict : la vue vient du serveur (`capture.vueDeLaLecture`, règle du
 * Socle). Pour un procès-verbal, l'écran dit expressément qu'il ne juge pas la validité d'une
 * décision. Les textes sont ceux de `pme.vue.*` (fr, en, ar), propriétés logiques pour l'arabe.
 */
import { useQuery } from "@tanstack/react-query";

import { useI18n, type MessageKey } from "@/i18n";
import { phraseDeFermeture, rendreLaValeur } from "@/lib/ecran-de-la-famille";
import { office } from "@/verticals/malica-office/composition";

const cle = (c: string) => c as MessageKey;

export function VueDeLaLecture({
  pieceId,
  devise,
  jour,
}: {
  pieceId: string;
  /** La devise des montants : celle de la pièce, à défaut celle du dossier. */
  devise: string;
  /** La date, mise en forme pour la langue ; null si non lue. */
  jour: (iso: string | null) => string | null;
}) {
  const { t, locale } = useI18n();
  const lecture = useQuery({
    queryKey: ["vue-de-la-lecture", pieceId, locale],
    queryFn: () => office().capture.vueDeLaLecture(pieceId, locale),
  });
  const vue = lecture.data;
  // Une pièce lue sans grille n'a rien à relire : son écran dit que le type n'est pas reconnu.
  if (!vue || (vue.groupes.length === 0 && vue.rangees.length === 0)) return null;

  const mise = { t, locale, devise, jour };
  const rendre = (x: Parameters<typeof rendreLaValeur>[0]) => rendreLaValeur(x, mise);
  // Le sens se dit par le libellé de son code (le référentiel, dans la langue de l'écran) ;
  // « C » et « D » imprimés tels quels ont leur texte ; toute autre écriture se dit telle quelle.
  const sens = (x: { sens: string | null; sensLibelle: string | null }): string | null =>
    x.sensLibelle ?? (x.sens === "C" || x.sens === "D" ? t(cle(`pme.vue.sens.${x.sens}`)) : x.sens);
  const nonLu = t("pme.capture.lu.nonLu");
  const rangeeDit = (n: number) => t(cle(`pme.vue.rangee.${vue.grille}`), { n });

  const f = vue.fermeture;
  const phrase = phraseDeFermeture(vue, mise);

  return (
    <section className="vue-lue" aria-label={t("pme.vue.titre")} data-grille={vue.grille}>
      {vue.groupes.map((g) => (
        <div
          key={g.code}
          className="vue-groupe"
          role="group"
          aria-label={t(cle(`pme.vue.groupe.${g.code}`))}
        >
          <h3>{t(cle(`pme.vue.groupe.${g.code}`))}</h3>
          <dl>
            {g.valeurs.map((x) => {
              const rendu = rendre(x);
              return (
                <div key={x.role}>
                  <dt>{t(cle(`pme.vue.role.${x.role}`))}</dt>
                  <dd className={rendu === null ? "am" : undefined} data-type={x.type}>
                    {rendu ?? nonLu}
                    {rendu !== null && sens(x) ? <small> ({sens(x)})</small> : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      ))}

      {vue.rangees.length > 0 ? (
        <div className="vue-rangees">
          <h3>{t(cle(`pme.vue.rangees.${vue.grille}`))}</h3>
          <div className="vue-defile">
            <table aria-label={t(cle(`pme.vue.rangees.${vue.grille}`))}>
              <thead>
                <tr>
                  <th scope="col">
                    <span aria-hidden>#</span>
                  </th>
                  {vue.colonnes.map((c) => (
                    <th key={c} scope="col">
                      {t(cle(`pme.vue.role.${c}`))}
                    </th>
                  ))}
                  <th scope="col">{t("pme.vue.statut")}</th>
                </tr>
              </thead>
              <tbody>
                {vue.rangees.map((r) => (
                  <tr key={r.rang} data-statut={r.statut}>
                    <th scope="row" aria-label={rangeeDit(r.rang)}>
                      {r.rang}
                    </th>
                    {r.valeurs.map((x, i) => {
                      const rendu = rendre(x);
                      return (
                        <td
                          key={x.role}
                          data-label={t(cle(`pme.vue.role.${vue.colonnes[i]}`))}
                          data-type={x.type}
                        >
                          {rendu ?? (
                            // Une case vide d'une ligne n'est pas « non lue » : un débit n'a pas de crédit.
                            <span role="img" aria-label={t("pme.vue.videDeLigne")}>
                              —
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td data-label={t("pme.vue.statut")} className="vue-statut">
                      {r.statut === "lu" ? null : t(cle(`pme.vue.statut.${r.statut}`))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {phrase !== null && f !== null ? (
        <p className="vue-fermeture" role="status" data-fermeture={f.statut}>
          {phrase}
        </p>
      ) : null}
      <p className="vue-note">{t(cle(`pme.vue.note.${vue.grille}`))}</p>
    </section>
  );
}
