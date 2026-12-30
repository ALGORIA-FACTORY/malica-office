/**
 * Le prorata de TVA d'une année (CTVA art. 9), dans la carte de la TVA du dossier : le pourcentage
 * définitif, ce que les livres ne classent pas, et la régularisation de janvier.
 *
 * La base calcule et refait le compte ; ici la comptabilité répond, choisit et confirme.
 */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { ProrataDeLAnnee, ReponsesDuProrata } from "@malica/socle/ports/repositories";
import { estNul, sommeDecimale } from "@malica/socle/somme-decimale";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";

import { CHAMP, ETIQUETTE } from "@/components/malica/dessin-de-fenetre";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { LignesDEcriture } from "@/components/malica/lignes-d-ecriture";
import { EtatDuLivre } from "@/components/malica/page-de-livre";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/prorata-de-l-annee";

const enPourcent = (v: string, locale: string) => `${montant(v, locale)}\u00a0%`;

/** Une ligne par année au prorata ; rien pour une société qui déduit tout. */
export function ProratasDuDossier({ clientId, annee }: { clientId: string; annee: number }) {
  const { t, locale } = useI18n();
  const [ouverte, setOuverte] = useState<number | null>(null);
  const annees = useQuery({
    queryKey: ["annees-au-prorata", clientId, annee],
    queryFn: () => office().office.anneesAuProrata(clientId, annee),
  });
  if (annees.isError) return <LectureEnEchec lectures={[annees]} ou={OU} />;
  if (!annees.data?.length) return null;
  return (
    <>
      <ul className="cb-dos-tva-mois">
        {annees.data.map((a) => (
          <li key={a.annee}>
            <button type="button" onClick={() => setOuverte(a.annee)}>
              <span>{t("cab.prorata.titre", { annee: a.annee })}</span>
              {a.prorata !== null ? (
                <EtatDuLivre ton="ok">
                  <span className="num">{enPourcent(a.prorata, locale)}</span>
                </EtatDuLivre>
              ) : a.annee < annee ? (
                <EtatDuLivre ton="am">{t("cab.prorata.aConfirmer")}</EtatDuLivre>
              ) : (
                <span className="cb-note">{t("cab.prorata.enCours")}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {ouverte === null ? null : (
        <FenetreDuGeste
          large
          titre={t("cab.prorata.titre", { annee: ouverte })}
          lede={t("cab.prorata.lede")}
          onFermer={() => setOuverte(null)}
        >
          <Prorata clientId={clientId} annee={ouverte} />
        </FenetreDuGeste>
      )}
    </>
  );
}

function Prorata({ clientId, annee }: { clientId: string; annee: number }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const ids = useId();
  const [reponses, setReponses] = useState<ReponsesDuProrata>({});
  const [choix, setChoix] = useState({ biens: true, charges: true, reporter: true });
  const lecture = useQuery({
    queryKey: ["prorata-de-l-annee", clientId, annee, reponses, locale],
    queryFn: () => office().office.prorataDeLAnnee(clientId, annee, reponses, locale),
    placeholderData: keepPreviousData,
  });
  const plan = useQuery({
    queryKey: ["plan-du-dossier", clientId],
    queryFn: () => office().parametrage.plan(clientId, null),
    staleTime: 5 * 60 * 1000,
  });
  const p = lecture.data;
  const agir = useMutation({
    mutationFn: async (calcul: ProrataDeLAnnee) =>
      calcul.confirme
        ? office().office.annulerLeProrata(clientId, annee)
        : office().office.confirmerLeProrata(clientId, annee, {
            reponses,
            prorata: calcul.prorata!,
            achats: calcul.achats,
            ...choix,
          }),
    // La TVA de janvier, son échéance et la fiche en dépendent.
    onSettled: () => qc.invalidateQueries(),
  });
  if (lecture.isError || plan.isError) return <LectureEnEchec lectures={[lecture, plan]} ou={OU} />;
  if (!p) return <p className="cb-note">{t("common.loading")}</p>;

  const rendu = (v: string | null) => (v === null ? "—" : montant(v, locale));
  const repondre = (cle: string, r: { recette?: string; taux?: string }) =>
    setReponses((s) => ({ ...s, [cle]: { ...s[cle], ...r } }));
  const motDuCode = (code: string) => p.codes.find((c) => c.code === code)?.libelle ?? code;
  const lignes = p.lignes.filter((l) => p.confirme || (l.biens ? choix.biens : choix.charges));
  const groupes = [true, false].map((biens) => ({
    biens,
    achats: p.achats.filter((a) => a.biens === biens),
  }));
  const case_ = (cle: keyof typeof choix, texte: string, note?: string) => (
    <label className="flex min-h-[44px] items-center gap-3 text-[14px]">
      <input
        type="checkbox"
        className="cb-case"
        checked={choix[cle]}
        onChange={(e) => setChoix((c) => ({ ...c, [cle]: e.target.checked }))}
      />
      <span>
        {texte}
        {note ? <span className="cb-note block">{note}</span> : null}
      </span>
    </label>
  );

  return (
    <div className="grid gap-6">
      <dl className="cb-dos-tva">
        <Montant mot={t("cab.prorata.provisoire")}>
          {p.provisoires.map((v) => enPourcent(v, locale)).join(" · ")}
        </Montant>
        <Montant mot={t("cab.prorata.definitif")} total>
          {p.prorata === null ? "—" : enPourcent(p.prorata, locale)}
        </Montant>
      </dl>

      <section className="grid gap-3" aria-labelledby={`${ids}-recettes`}>
        <h3 id={`${ids}-recettes`} className="cb-surtitre-maj">
          {t("cab.prorata.recettes")}
        </h3>
        <p className="cb-note">{t("cab.prorata.recettes.regle")}</p>
        {p.recettes.length === 0 ? (
          <p className="cb-note">{t("cab.prorata.recettes.vide")}</p>
        ) : (
          <ul className="grid gap-3">
            {p.recettes.map((r) => (
              <li key={r.cle} className="grid gap-2">
                <span className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className="min-w-0">
                    {r.code
                      ? motDuCode(r.code)
                      : t("cab.prorata.recette.sansTaux", { compte: r.compte ?? "" })}
                    {r.libelle ? (
                      <span className="cb-note block" dir="auto">
                        {r.libelle}
                      </span>
                    ) : null}
                  </span>
                  <span className="num shrink-0" dir="ltr">
                    {rendu(r.denominateur ?? sommeDecimale([r.ht, r.tva], p.decimales))}
                  </span>
                </span>
                {r.demandee && !p.confirme ? (
                  <Classer
                    recette={r}
                    calcul={p}
                    onRepondre={(reponse) => repondre(r.cle, reponse)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {p.aDire > 0 ? (
          <p role="status" className="cb-note" data-ton="am">
            {t("cab.prorata.aDire", { count: p.aDire })}
          </p>
        ) : (
          <dl className="cb-dos-tva">
            <Montant mot={t("cab.prorata.recettes.soumises")}>{rendu(p.numerateur)}</Montant>
            <Montant mot={t("cab.prorata.recettes.toutes")}>{rendu(p.denominateur)}</Montant>
          </dl>
        )}
        {p.ventesNonInscrites > 0 ? (
          <p className="cb-note" data-ton="am">
            {t("cab.prorata.nonInscrites", { count: p.ventesNonInscrites })}
          </p>
        ) : null}
      </section>

      {p.achats.length > 0 || p.aPart.length > 0 ? (
        <section className="grid gap-3" aria-labelledby={`${ids}-achats`}>
          <h3 id={`${ids}-achats`} className="cb-surtitre-maj">
            {t("cab.prorata.achats")}
          </h3>
          {groupes.flatMap(({ biens, achats }) =>
            achats.map((a) => (
              <div key={`${biens}-${a.code}-${a.provisoire}`} className="grid gap-2">
                <p className="text-[14px] font-medium">
                  {t("cab.prorata.groupe", {
                    nature: t(biens ? "cab.prorata.biens" : "cab.prorata.charges"),
                    taux: motDuCode(a.code),
                    prorata: montant(a.provisoire, locale),
                  })}
                </p>
                <dl className="cb-dos-tva">
                  <Montant mot={t("cab.prorata.supportee")}>{rendu(a.supportee)}</Montant>
                  <Montant mot={t("cab.prorata.deduite")}>{rendu(a.deduite)}</Montant>
                  {a.ecart === null ? null : (
                    <>
                      <Montant mot={t("cab.prorata.due")}>{rendu(a.due)}</Montant>
                      <Montant
                        total
                        mot={t(
                          !a.regularisable || estNul(a.ecart, p.decimales)
                            ? "cab.prorata.ecart.nul"
                            : a.ecart.startsWith("-")
                              ? "cab.prorata.ecart.moins"
                              : "cab.prorata.ecart.plus",
                        )}
                      >
                        {rendu(a.ecart.replace(/^-/, ""))}
                      </Montant>
                    </>
                  )}
                </dl>
                {a.regularisable === false ? (
                  <p className="cb-note">
                    {t("cab.prorata.biens.sousSeuil", { seuil: montant(p.seuil, locale) })}
                  </p>
                ) : null}
              </div>
            )),
          )}
          {p.aPart.map((a) => (
            <p key={a.raison} className="cb-note" data-ton="am">
              {t(a.raison === "en_entier" ? "cab.prorata.enEntier" : "cab.prorata.sansTaux", {
                count: a.ecritures,
                montant: rendu(a.tva),
              })}
            </p>
          ))}
        </section>
      ) : null}

      {p.prorata === null ? null : (
        <section className="grid gap-3" aria-labelledby={`${ids}-ecriture`}>
          <h3 id={`${ids}-ecriture`} className="cb-surtitre-maj">
            {t("cab.prorata.ecriture", {
              mois: new Intl.DateTimeFormat(langueDesNombres(locale), {
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              }).format(new Date(`${p.regularisation}T00:00:00Z`)),
            })}
          </h3>
          {p.confirme ? null : (
            <div>
              {p.lignes.some((l) => l.biens)
                ? case_(
                    "biens",
                    t("cab.prorata.regulariser.biens"),
                    t("cab.prorata.biens.regle", { seuil: montant(p.seuil, locale) }),
                  )
                : null}
              {p.lignes.some((l) => !l.biens)
                ? case_(
                    "charges",
                    t("cab.prorata.regulariser.charges"),
                    t("cab.prorata.charges.regle"),
                  )
                : null}
              {case_(
                "reporter",
                t("cab.prorata.reporter", {
                  prorata: montant(p.prorata, locale),
                  annee: annee + 1,
                }),
              )}
            </div>
          )}
          {lignes.length === 0 ? (
            <p className="cb-note">{t("cab.prorata.rien")}</p>
          ) : (
            <LignesDEcriture
              plan={plan.data ?? []}
              locale={locale}
              lignes={lignes.map((l) => ({
                compte: l.compte,
                libelle: t(l.biens ? "cab.prorata.biens" : "cab.prorata.charges"),
                debit: l.debit,
                credit: l.credit,
                sens: null,
              }))}
            />
          )}
        </section>
      )}

      {agir.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(agir.error, OU, t("common.error"))}
        </p>
      ) : null}
      {p.confirme ? (
        <div className="grid gap-2">
          <p className="cb-note" data-ton="ok">
            {t("cab.prorata.confirmeLe", { date: dateEnChiffres(p.confirme.le, locale) })}
          </p>
          {p.confirme.ecritureId ? (
            <>
              <p className="cb-note">{t("cab.prorata.annulerNote")}</p>
              <button
                type="button"
                className="cb-bouton"
                disabled={agir.isPending}
                onClick={() => agir.mutate(p)}
              >
                {agir.isPending ? t("common.loading") : t("cab.prorata.annuler")}
              </button>
            </>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-2">
          {p.ouvert ? null : (
            <p className="cb-note">
              {t("cab.prorata.tropTot", { date: dateEnChiffres(p.regularisation, locale) })}
            </p>
          )}
          <button
            type="button"
            className="cb-bouton"
            data-plein=""
            disabled={
              agir.isPending || lecture.isPlaceholderData || !p.ouvert || p.prorata === null
            }
            onClick={() => agir.mutate(p)}
          >
            {agir.isPending ? t("common.loading") : t("cab.prorata.confirmer")}
          </button>
        </div>
      )}
    </div>
  );
}

function Montant({
  mot,
  total = false,
  children,
}: {
  mot: string;
  total?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-total={total ? "" : undefined}>
      <dt>{mot}</dt>
      <dd className="num" dir="ltr">
        {children}
      </dd>
    </div>
  );
}

/** Ce que les livres ne disent pas d'une recette : sa classe, et le taux qu'elle aurait porté. */
function Classer({
  recette: r,
  calcul,
  onRepondre,
}: {
  recette: ProrataDeLAnnee["recettes"][number];
  calcul: ProrataDeLAnnee;
  onRepondre: (r: { recette?: string; taux?: string }) => void;
}) {
  const { t } = useI18n();
  const aUnTaux = calcul.classes.find((c) => c.code === r.recette)?.tvaNonExigee ?? false;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className={ETIQUETTE}>{t("cab.prorata.recette.classer")}</span>
        <select
          className={CHAMP}
          value={r.recette ?? ""}
          onChange={(e) => onRepondre({ recette: e.target.value })}
        >
          <option value="" disabled>
            {t("cab.prorata.recette.choisir")}
          </option>
          {calcul.classes.map((c) => (
            <option key={c.code} value={c.code}>
              {c.libelle}
            </option>
          ))}
        </select>
      </label>
      {aUnTaux ? (
        <label className="block">
          <span className={ETIQUETTE}>{t("cab.prorata.recette.taux")}</span>
          <select
            className={CHAMP}
            value={r.taux ?? ""}
            onChange={(e) => onRepondre({ taux: e.target.value })}
          >
            <option value="" disabled>
              {t("cab.prorata.recette.choisir")}
            </option>
            {calcul.codes
              .filter((c) => c.positif)
              .map((c) => (
                <option key={c.code} value={c.code}>
                  {c.libelle}
                </option>
              ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
