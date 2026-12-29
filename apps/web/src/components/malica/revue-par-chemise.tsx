/**
 * LA REVUE D'UNE PIÈCE QUI N'EST PAS UNE FACTURE (maquette « Revue par chemise », approuvée par le
 * dirigeant le 24 décembre 2026).
 *
 * Un relevé bancaire ouvert à la revue parlait de facture, de sens et de règlement, et ne montrait
 * ni ses soldes, ni ses lignes, ni son rapprochement. Chaque chemise a maintenant son écran :
 *
 *  - un relevé : son compte, ses soldes, ses opérations, puis le rapprochement ;
 *  - une autre pièce (procès-verbal, déclaration, bail) : ce qu'elle dit, puis l'écriture libre.
 *
 * Rien n'est jugé ici : la vue de la lecture et `banque.releveLu` disent ce qui est lu, prouvé et
 * importable ; le crayon corrige à côté de la lecture, et le Socle rejuge.
 */
import type {
  BankAccount,
  BankBookLine,
  BankStatementLine,
  ClientSummary,
  RejetMotif,
  ReleveDUnePiece,
  SocleParams,
} from "@malica/socle/ports/repositories";
import type { ValeurDeLaVue, VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Pencil } from "lucide-react";
import { useId, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { useCrayonDeLaLecture } from "@/components/malica/crayon-de-la-lecture";
import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { CIBLE_DES_GESTES } from "@/components/malica/ecriture-du-cabinet";
import type { RetourEnvoye } from "@/components/malica/envoye";
import { RetournerAuClient } from "@/components/malica/retourner-au-client";
import { ValeurSituee, type Reperage } from "@/components/malica/valeur-situee";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n, type MessageKey } from "@/i18n";
import { deposerUnReleveLu, type CompteDuDepot } from "@/lib/deposer-un-releve-lu";
import { montantAVerifier, rendreLaValeur, type MiseEnForme } from "@/lib/ecran-de-la-famille";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { motifsParGeste } from "@/lib/motifs-du-retour";
import { joursAvecTolerance, pairesProposees } from "@/lib/paires-proposees";
import {
  cartesDeChamps,
  estUnReleve,
  resteACompleter,
  toutEstRenseigne,
  valeurDuRole,
} from "@/lib/revue-par-chemise";
import { zoneDeLaLigne, zoneDeLaValeur } from "@/lib/zone-de-la-valeur";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/revue-par-chemise";

type Crayon = ReturnType<typeof useCrayonDeLaLecture>;
type Ton = "ok" | "am" | "ko" | "az";

function Etiquette({ ton, children }: { ton: Ton; children: ReactNode }) {
  return (
    <span className="cb-etiq" data-ton={ton}>
      {children}
    </span>
  );
}

/** Le nom d'un champ : celui du référentiel, sinon celui du rôle. */
function useNomDuChamp() {
  const { t } = useI18n();
  return (x: ValeurDeLaVue) => x.champLibelle ?? t(`pme.vue.role.${x.role}` as MessageKey);
}

/** Une valeur à l'écran ; un montant que rien n'établit renvoie à la pièce (règle du 9 décembre). */
function useRendu(mise: MiseEnForme) {
  const { t } = useI18n();
  return (x: ValeurDeLaVue): string =>
    montantAVerifier(x)
      ? t("pme.champ.aVerifier")
      : [rendreLaValeur(x, mise), x.sensLibelle].filter(Boolean).join(" · ") ||
        t("pme.capture.lu.nonLu");
}

function BoutonDuCrayon({ libelle, ouvrir }: { libelle: string; ouvrir: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="cb-rv-crayon"
      aria-label={t("pme.crayon.titre", { champ: libelle })}
      onClick={ouvrir}
    >
      <Pencil size={16} aria-hidden />
    </button>
  );
}

function Champs({
  valeurs,
  mise,
  crayon,
  reperage,
}: {
  valeurs: readonly ValeurDeLaVue[];
  mise: MiseEnForme;
  crayon: Crayon;
  reperage: Reperage;
}) {
  const nom = useNomDuChamp();
  const rendu = useRendu(mise);
  return (
    <dl className="cb-rv-champs">
      {valeurs.map((x) => {
        const texte = rendu(x);
        const ouvrir = crayon.duChamp(x, nom(x));
        return (
          <div
            key={x.champ ?? x.role}
            className="cb-rv-champ"
            data-manque={resteACompleter(x) ? "" : undefined}
          >
            <dt>{nom(x)}</dt>
            <dd className={/\d/u.test(texte) ? "num" : undefined} dir="auto">
              <ValeurSituee nom={nom(x)} zone={zoneDeLaValeur(x)} reperage={reperage}>
                {texte}
              </ValeurSituee>
            </dd>
            {ouvrir ? <BoutonDuCrayon libelle={nom(x)} ouvrir={ouvrir} /> : null}
          </div>
        );
      })}
    </dl>
  );
}

function CarteDeChamps({
  titre,
  valeurs,
  mise,
  crayon,
  reperage,
  etat,
  children,
}: {
  titre: string;
  valeurs: readonly ValeurDeLaVue[];
  mise: MiseEnForme;
  crayon: Crayon;
  reperage: Reperage;
  /** L'état de la carte quand il ne se compte pas en champs (la fermeture des soldes). */
  etat?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const manquent = valeurs.filter(resteACompleter).length;
  return (
    <div className="cb-rv-carte">
      <div className="cb-rv-tete">
        <h3 className="cb-surtitre-maj">{titre}</h3>
        {etat ??
          (manquent > 0 ? (
            <Etiquette ton="am">{t("cab.revue.aCompleter.n", { count: manquent })}</Etiquette>
          ) : (
            <Etiquette ton="ok">{t("cab.revue.complet")}</Etiquette>
          ))}
      </div>
      <Champs valeurs={valeurs} mise={mise} crayon={crayon} reperage={reperage} />
      {children}
    </div>
  );
}

/** Ce que la pièce dit : le premier onglet de la revue. */
export function ContenuDeLaChemise({
  vue,
  releve,
  mise,
  crayon,
  reperage,
}: {
  vue: VueDeLaLecture;
  /** Le relevé face à la banque ; `null` : la pièce n'en est pas un, ou il n'est pas encore lu. */
  releve: ReleveDUnePiece | null;
  mise: MiseEnForme;
  crayon: Crayon;
  /** La zone de la pièce qu'une valeur touchée éclaire. */
  reperage: Reperage;
}) {
  const { t, locale } = useI18n();
  const { tete, soldes, autres } = cartesDeChamps(vue);
  const calcul = vue.calcul ?? null;
  const signe = (v: string | null) => (v === null ? "—" : montant(v, locale));
  const enEcart = calcul?.ecart != null && !/^-?[0.]+$/u.test(calcul.ecart);
  return (
    <div className="flex flex-col gap-3">
      <CarteDeChamps
        titre={t(calcul ? "cab.revue.compte" : "cab.revue.piece")}
        valeurs={tete}
        mise={mise}
        crayon={crayon}
        reperage={reperage}
      />
      {calcul ? (
        <CarteDeChamps
          titre={t("pme.vue.groupe.soldes")}
          valeurs={soldes}
          mise={mise}
          crayon={crayon}
          reperage={reperage}
          etat={
            releve?.importable ? (
              <Etiquette ton="ok">{t("cab.revue.ferme")}</Etiquette>
            ) : enEcart ? (
              <Etiquette ton="ko">
                {t("cab.revue.ecart", { montant: signe(calcul.ecart) })}
              </Etiquette>
            ) : (
              <Etiquette ton="am">{t("cab.revue.aCompleter")}</Etiquette>
            )
          }
        >
          {vue.rangees.length > 0 ? (
            <dl className="cb-rv-somme">
              <div>
                <dt>{t("cab.revue.credits")}</dt>
                <dd className="num" dir="ltr">
                  +{signe(calcul.credits)}
                </dd>
              </div>
              <div>
                <dt>{t("cab.revue.debits")}</dt>
                <dd className="num" dir="ltr">
                  −{signe(calcul.debits)}
                </dd>
              </div>
              <div>
                <dt>{t("cab.revue.soldeCalcule")}</dt>
                <dd className="num" dir="ltr">
                  <strong>{signe(calcul.solde)}</strong>
                </dd>
              </div>
            </dl>
          ) : null}
        </CarteDeChamps>
      ) : null}
      {calcul ? (
        <Operations vue={vue} mise={mise} crayon={crayon} reperage={reperage} />
      ) : (
        <Rangees vue={vue} mise={mise} reperage={reperage} />
      )}
      {autres.map((g) => (
        <CarteDeChamps
          key={g.code}
          titre={t(`pme.vue.groupe.${g.code}` as MessageKey)}
          valeurs={g.valeurs}
          mise={mise}
          crayon={crayon}
          reperage={reperage}
        />
      ))}
    </div>
  );
}

/** Les opérations d'un relevé : cinq colonnes, le solde après chacune, un crayon par ligne. */
function Operations({
  vue,
  mise,
  crayon,
  reperage,
}: {
  vue: VueDeLaLecture;
  mise: MiseEnForme;
  crayon: Crayon;
  reperage: Reperage;
}) {
  const { t, locale } = useI18n();
  const rendu = useRendu(mise);
  const ajouter = crayon.ligneDePlus(vue, t("cab.revue.ligneNouvelle"));
  return (
    <div className="cb-rv-carte">
      <div className="cb-rv-tete">
        <h3 className="cb-surtitre-maj">
          {t("cab.revue.operations")} · <span className="num">{vue.rangees.length}</span>
        </h3>
        {ajouter ? (
          <button type="button" className="cb-btn-fin" onClick={ajouter}>
            {t("cab.revue.ajouter")}
          </button>
        ) : null}
      </div>
      {vue.rangees.length === 0 ? (
        <p className="cb-rv-note">{t("cab.revue.aucuneLigne")}</p>
      ) : (
        <div className="cb-rv-defile">
          <table className="cb-rv-table cb-rv-operations">
            <thead>
              <tr>
                <th>{t("pme.vue.role.date")}</th>
                <th>{t("pme.vue.role.libelle")}</th>
                <th className="d">{t("pme.vue.role.debit")}</th>
                <th className="d">{t("pme.vue.role.credit")}</th>
                <th className="d">{t("cab.revue.soldeCalcule")}</th>
                <th>
                  <span className="sr-only">{t("pme.crayon.titre", { champ: "" })}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {vue.rangees.map((r) => {
                const de = (role: string) => r.valeurs.find((x) => x.role === role);
                const date = de("date");
                const libelle = de("libelle");
                // Le montant se lit sous sa colonne ; la devise est celle du compte, dite une fois.
                const somme = (role: "debit" | "credit") => {
                  const x = de(role);
                  if (!x || x.valeur === null) return "";
                  return montantAVerifier(x) ? t("pme.champ.aVerifier") : montant(x.valeur, locale);
                };
                const titre = t("pme.vue.rangee.releve_bancaire" as MessageKey, { n: r.rang });
                const ouvrir = crayon.deLaLigne(r, titre);
                const zone = zoneDeLaLigne(r.rang, r.valeurs);
                return (
                  <tr
                    key={r.rang}
                    data-signale={r.statut === "signale" ? "" : undefined}
                    data-eclaire={zone && reperage.zone?.field === zone.field ? "" : undefined}
                  >
                    <td className="num">{date ? rendu(date) : "—"}</td>
                    <td className="t" dir="auto">
                      <ValeurSituee nom={titre} zone={zone} reperage={reperage}>
                        {libelle ? rendu(libelle) : "—"}
                      </ValeurSituee>
                    </td>
                    {(["debit", "credit"] as const).map((role) => (
                      <td
                        key={role}
                        className="num d"
                        dir="ltr"
                        data-l={t(`pme.vue.role.${role}`)}
                        data-vide={somme(role) === "" ? "" : undefined}
                      >
                        {somme(role)}
                      </td>
                    ))}
                    <td className="num d" dir="ltr" data-l={t("pme.vue.role.solde")}>
                      {r.soldeCalcule == null ? "—" : montant(r.soldeCalcule, locale)}
                    </td>
                    <td>{ouvrir ? <BoutonDuCrayon libelle={titre} ouvrir={ouvrir} /> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Les rangées d'une autre pièce (résolutions, salariés), telles que la pièce les donne. */
function Rangees({
  vue,
  mise,
  reperage,
}: {
  vue: VueDeLaLecture;
  mise: MiseEnForme;
  reperage: Reperage;
}) {
  const { t } = useI18n();
  const rendu = useRendu(mise);
  if (vue.rangees.length === 0) return null;
  const titre = `pme.famille.onglet.rangees.${vue.grille}` as MessageKey;
  const nomme = t(titre);
  // Une colonne qu'aucune rangée ne porte n'apprend rien.
  const colonnes = vue.colonnes
    .map((role, i) => ({ role, i }))
    .filter(({ i }) => vue.rangees.some((r) => r.valeurs[i]?.valeur != null));
  return (
    <div className="cb-rv-carte">
      <div className="cb-rv-tete">
        <h3 className="cb-surtitre-maj">
          {nomme === titre ? t("cab.review.contenu.articles") : nomme} ·{" "}
          <span className="num">{vue.rangees.length}</span>
        </h3>
      </div>
      <div className="cb-rv-defile">
        <table className="cb-rv-table">
          <thead>
            <tr>
              {colonnes.map(({ role }) => (
                <th key={role}>{t(`pme.vue.role.${role}` as MessageKey)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {vue.rangees.map((r) => (
              <tr key={r.rang}>
                {colonnes.map(({ role, i }) => {
                  const x = r.valeurs[i];
                  const texte = !x || x.valeur === null ? "—" : rendu(x);
                  return (
                    <td
                      key={role}
                      className={/\d/u.test(texte) ? "num" : undefined}
                      data-l={t(`pme.vue.role.${role}` as MessageKey)}
                      dir="auto"
                    >
                      {x ? (
                        <ValeurSituee
                          nom={t(`pme.vue.role.${role}` as MessageKey)}
                          zone={zoneDeLaValeur(x, r.rang)}
                          reperage={reperage}
                        >
                          {texte}
                        </ValeurSituee>
                      ) : (
                        texte
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Envoyer les lignes d'un relevé au compte choisi, ou à celui qu'on ouvre d'abord. */
export function useEnvoiAuRapprochement({
  pieceId,
  client,
  onEnvoye,
}: {
  pieceId: string;
  client: ClientSummary | null;
  onEnvoye: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const relire = () =>
    Promise.all(
      [["releve-lu", pieceId], ["banque-comptes"], ["banque-lignes"], ["cab-queue"]].map(
        (queryKey) => qc.invalidateQueries({ queryKey }),
      ),
    );
  const envoi = useMutation({
    mutationFn: (vers: CompteDuDepot) => deposerUnReleveLu(client!.tenantId, pieceId, vers),
    onSuccess: onEnvoye,
    // Un compte ouvert dont l'envoi échoue se relit : la reprise ne l'ouvre pas deux fois.
    onSettled: relire,
  });
  return {
    envoyer: envoi.mutate,
    enCours: envoi.isPending,
    erreur: envoi.error ? texteDeLErreur(envoi.error, OU, t("common.error")) : null,
  };
}
type Envoi = ReturnType<typeof useEnvoiAuRapprochement>;

/** L'onglet « Rapprochement » d'un relevé. */
export function RapprochementDuReleve({
  vue,
  releve,
  client,
  jurisdiction,
  envoi,
}: {
  vue: VueDeLaLecture;
  releve: ReleveDUnePiece | null;
  client: ClientSummary | null;
  jurisdiction: string;
  envoi: Envoi;
}) {
  const { t, locale } = useI18n();
  const comptes = useQuery({
    queryKey: ["banque-comptes", client?.tenantId],
    queryFn: () => office().banque.listAccounts(client!.tenantId),
    enabled: client !== null,
  });
  const importees = releve?.importees ?? [];
  if (importees.length > 0 && client)
    return (
      <LignesALaBanque
        lignes={importees}
        compte={(comptes.data ?? []).find((c) => c.id === importees[0]!.compteId) ?? null}
        client={client}
        jurisdiction={jurisdiction}
        locale={locale}
        comptesLus={comptes}
      />
    );
  if (!releve?.importable || !client)
    return (
      <div className="cb-rv-carte">
        <div>
          <Etiquette ton="am">{t("cab.revue.rappro.releve")}</Etiquette>
        </div>
        <p className="cb-rv-note">{t("cab.revue.rappro.attend")}</p>
      </div>
    );
  if (comptes.isPending) return <p className="cb-rv-note">{t("common.loading")}</p>;
  if (comptes.isError) return <LectureEnEchec lectures={[comptes]} ou={OU} />;
  return (
    <div className="flex flex-col gap-3">
      <CompteDuReleve
        // Le compte à ouvrir se préremplit : un relevé corrigé entre-temps le reprend.
        key={`${releve.compteId ?? ""}|${releve.compteAOuvrir?.code ?? ""}`}
        vue={vue}
        releve={releve}
        comptes={(comptes.data ?? []).filter((c) => c.active)}
        devise={client.currency}
        envoi={envoi}
      />
      {envoi.erreur ? (
        <p role="alert" className="text-[13px] text-signal-stop">
          {envoi.erreur}
        </p>
      ) : null}
    </div>
  );
}

/** Le compte où vont les lignes : celui que le RIB désigne, un autre déjà ouvert, ou un nouveau. */
function CompteDuReleve({
  vue,
  releve,
  comptes,
  devise,
  envoi,
}: {
  vue: VueDeLaLecture;
  releve: ReleveDUnePiece;
  comptes: readonly BankAccount[];
  devise: string;
  envoi: Envoi;
}) {
  const { t } = useI18n();
  const id = useId();
  const designe = comptes.find((c) => c.id === releve.compteId) ?? null;
  const [choisi, setChoisi] = useState(designe?.id ?? "");
  const [code, setCode] = useState(releve.compteAOuvrir?.code ?? "");
  const banque = valeurDuRole(vue, "banque")?.valeur ?? null;
  const compte = valeurDuRole(vue, "compte")?.valeur ?? null;
  // La devise que le relevé imprime, sinon celle du dossier.
  const lue = valeurDuRole(vue, "devise")?.valeur?.trim().toUpperCase() ?? "";
  const nonLu = t("pme.capture.lu.nonLu");
  const choix =
    comptes.length > 0 ? (
      <label className="cb-rv-choix" htmlFor={id}>
        <span>{t("cab.revue.rappro.deja")}</span>
        <select id={id} value={choisi} onChange={(e) => setChoisi(e.target.value)}>
          <option value="">{t("cab.revue.rappro.choisir")}</option>
          {comptes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label} · {c.accountCode}
            </option>
          ))}
        </select>
      </label>
    ) : null;
  const envoyer = (
    <button
      type="button"
      className="cb-geste"
      data-plein=""
      disabled={!choisi || envoi.enCours}
      onClick={() => envoi.envoyer({ compteId: choisi })}
    >
      {t("cab.revue.rappro.envoyer")}
    </button>
  );
  if (designe)
    return (
      <div className="cb-rv-carte">
        <h3 className="cb-surtitre-maj">{t("cab.revue.compte")}</h3>
        {choix}
        <div className="cb-rv-pied cb-rv-fin">{envoyer}</div>
      </div>
    );
  return (
    <>
      <div className="cb-rv-carte">
        <div className="cb-rv-tete">
          <h3 className="cb-surtitre-maj">{t("cab.revue.rappro.ouvrir")}</h3>
          <Etiquette ton="az">{t("cab.revue.rappro.prerempli")}</Etiquette>
        </div>
        <dl className="cb-rv-champs">
          <div className="cb-rv-champ" data-manque={banque ? undefined : ""}>
            <dt>{t("pme.vue.role.banque")}</dt>
            <dd dir="auto">{banque ?? nonLu}</dd>
          </div>
          <div className="cb-rv-champ" data-manque={compte ? undefined : ""}>
            <dt>{t("pme.vue.role.compte")}</dt>
            <dd className="num">{compte ?? nonLu}</dd>
          </div>
          <div className="cb-rv-champ">
            <dt>
              <label htmlFor={`${id}-code`}>{t("cab.banque.newaccount.code")}</label>
            </dt>
            <dd className="num">
              {releve.compteAOuvrir ? (
                `${releve.compteAOuvrir.code} · ${releve.compteAOuvrir.libelle}`
              ) : (
                <input
                  id={`${id}-code`}
                  inputMode="numeric"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              )}
            </dd>
          </div>
        </dl>
        <div className="cb-rv-pied cb-rv-fin">
          <button
            type="button"
            className="cb-geste"
            data-plein=""
            disabled={!code.trim() || envoi.enCours}
            onClick={() =>
              envoi.envoyer({
                label: [banque, compte].filter(Boolean).join(" ") || t("cab.revue.compte"),
                iban: releve.rib,
                devise: /^[A-Z]{3}$/u.test(lue) ? lue : devise,
                code: code.trim(),
              })
            }
          >
            {t("cab.revue.rappro.ouvrirEtEnvoyer")}
          </button>
        </div>
      </div>
      {choix ? (
        <div className="cb-rv-carte">
          {choix}
          <div className="cb-rv-pied cb-rv-fin">{envoyer}</div>
        </div>
      ) : null}
    </>
  );
}

/** Les lignes du relevé à la banque : lettrées, à lettrer, à classer, comme au rapprochement. */
function LignesALaBanque({
  lignes,
  compte,
  client,
  jurisdiction,
  locale,
  comptesLus,
}: {
  lignes: readonly BankStatementLine[];
  compte: BankAccount | null;
  client: ClientSummary;
  jurisdiction: string;
  locale: string;
  comptesLus: UseQueryResult<BankAccount[]>;
}) {
  const { t } = useI18n();
  const jours = lignes.map((l) => l.at.slice(0, 10)).sort();
  const pack = useQuery({
    queryKey: ["ref-pack", jurisdiction],
    queryFn: () => office().referential.activePack(jurisdiction),
  });
  const params = useQuery<SocleParams>({
    queryKey: ["socle-params", pack.data?.id],
    queryFn: () => office().referential.socleParams(pack.data!.id),
    enabled: Boolean(pack.data),
  });
  // Une écriture du lendemain peut répondre à la dernière ligne du relevé.
  const { from, to } = joursAvecTolerance(
    jours[0]!,
    jours.at(-1)!,
    params.data?.rapprochementToleranceJours ?? 0,
  );
  const ecritures = useQuery<BankBookLine[]>({
    queryKey: ["banque-book", client.tenantId, compte?.accountCode, from, to],
    queryFn: () =>
      office().banque.bookLines({
        tenantId: client.tenantId,
        accountCode: compte!.accountCode,
        from,
        to,
      }),
    enabled: compte !== null && params.data !== undefined,
  });
  // Sans le journal ni les tolérances, « à classer » serait faux : la panne se dit à la place.
  const lectures = [comptesLus, pack, params, ecritures];
  if (lectures.some((l) => l.isError)) return <LectureEnEchec lectures={lectures} ou={OU} />;
  const paires =
    params.data && ecritures.data && compte
      ? pairesProposees(lignes, ecritures.data, compte.devise || client.currency, params.data)
      : null;
  const appariees = new Set((paires?.paires ?? []).map((p) => p.bank_id));
  const ouvertes = lignes.filter((l) => l.status === "ouverte");
  const aLettrer = ouvertes.filter((l) => appariees.has(l.id)).length;
  const chiffres = [
    { n: lignes.filter((l) => l.status === "rapprochee").length, mot: "cab.revue.rappro.lettrees" },
    { n: aLettrer, mot: "cab.banque.geste.alettrer" },
    { n: ouvertes.length - aLettrer, mot: "cab.banque.geste.aclasser" },
  ] as const;
  return (
    <div className="flex flex-col gap-3">
      <dl className="cb-rv-carte cb-rv-chiffres">
        {chiffres.map((c) => (
          <div key={c.mot}>
            <dd className="num">{c.n}</dd>
            <dt>{t(c.mot)}</dt>
          </div>
        ))}
      </dl>
      <ul className="cb-rv-carte cb-rv-lignes">
        {lignes.map((l) => (
          <li key={l.id}>
            <span>
              <span dir="auto">{l.label}</span>
              <span className="num cb-rv-note">
                <bdi>{dateEnChiffres(l.at.slice(0, 10), locale)}</bdi> ·{" "}
                <bdi>{montant(l.montant, locale)}</bdi>
              </span>
            </span>
            {l.status === "ouverte" ? (
              <Link
                to="/cabinet/rapprochement"
                search={{ compte: l.compteId, ligne: l.id }}
                onClick={() => ecrireDossierCourant({ id: client.tenantId, name: client.name })}
                className="cb-btn-fin"
              >
                {t(appariees.has(l.id) ? "cab.banque.match" : "cab.revue.rappro.classer")}
              </Link>
            ) : l.status === "rapprochee" ? (
              <Etiquette ton="ok">{t("cab.banque.action.lettre")}</Etiquette>
            ) : (
              <Etiquette ton="az">{t("cab.banque.status.ignoree")}</Etiquette>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Les contrôles d'une pièce de chemise : ceux de son type, jamais ceux d'une facture. */
export function ControlesDeLaChemise({
  vue,
  releve,
}: {
  vue: VueDeLaLecture;
  releve: ReleveDUnePiece | null;
}) {
  const { t } = useI18n();
  const controles: ReadonlyArray<readonly [MessageKey, boolean]> = estUnReleve(vue)
    ? [
        ["cab.revue.controle.soldes", releve?.importable ?? false],
        ["cab.revue.controle.devise", (valeurDuRole(vue, "devise")?.valeur ?? null) !== null],
        [
          "cab.revue.controle.compte",
          Boolean(releve && (releve.compteId !== null || releve.importees.length > 0)),
        ],
      ]
    : [["cab.revue.controle.champs", toutEstRenseigne(vue)]];
  return (
    <ul className="cb-rv-carte cb-rv-lignes">
      {controles.map(([cle, ok]) => (
        <li key={cle}>
          <span>{t(cle)}</span>
          <Etiquette ton={ok ? "ok" : "am"}>
            {t(ok ? "cab.revue.controle.conforme" : "cab.revue.aCompleter")}
          </Etiquette>
        </li>
      ))}
    </ul>
  );
}

/** La barre des gestes d'un relevé : vers le client, puis vers la banque. */
export function GestesDuReleve({
  pieceId,
  type,
  releve,
  motifs,
  retournee,
  classee,
  envoi,
  onRapprochement,
  onRetournee,
  onClassee,
}: {
  pieceId: string;
  /** Le type sous lequel le relevé se classe une fois ses lignes traitées. */
  type: string | null;
  releve: ReleveDUnePiece | null;
  motifs: readonly RejetMotif[];
  retournee: boolean;
  classee: boolean;
  envoi: Envoi;
  onRapprochement: () => void;
  onRetournee: (r: RetourEnvoye) => void;
  onClassee: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [feuille, setFeuille] = useState<"retour" | "complement" | null>(null);
  const [cible, setCible] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setCible(document.getElementById(CIBLE_DES_GESTES)), []);
  const { retour, complement } = motifsParGeste(motifs);
  const relire = () =>
    Promise.all(
      [["piece", pieceId], ["piece-audit", pieceId], ["cab-queue"]].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );
  const classer = useMutation({
    mutationFn: () => office().supervision.classerSansEcriture(pieceId, type!),
    onSuccess: async () => {
      await relire();
      onClassee();
    },
  });
  const importees = releve?.importees ?? [];
  const toutesTraitees = importees.length > 0 && importees.every((l) => l.status !== "ouverte");
  const barre = (
    <div className="cab-actions cb-revue-gestes">
      <button
        type="button"
        disabled={retournee}
        onClick={() => setFeuille("retour")}
        className="cb-geste-retour"
      >
        {t("cab.ecriture.retourner")}
      </button>
      {complement.length > 0 ? (
        <button
          type="button"
          disabled={retournee}
          onClick={() => setFeuille("complement")}
          className="cb-geste"
        >
          {t("cab.ecriture.complement")}
        </button>
      ) : null}
      {importees.length > 0 ? (
        <button
          type="button"
          className="cb-geste"
          data-plein={toutesTraitees && !classee ? undefined : ""}
          onClick={onRapprochement}
        >
          {t("cab.revue.rappro.voir")}
        </button>
      ) : (
        <button
          type="button"
          className="cb-geste"
          data-plein=""
          disabled={!releve?.importable || envoi.enCours}
          onClick={() => {
            onRapprochement();
            // Le RIB désigne le compte : rien à choisir, les lignes partent.
            if (releve?.compteId) envoi.envoyer({ compteId: releve.compteId });
          }}
        >
          {t("cab.revue.rappro.envoyer")}
        </button>
      )}
      {toutesTraitees && type && !classee ? (
        <button
          type="button"
          className="cb-geste"
          data-plein=""
          disabled={classer.isPending || retournee}
          onClick={() => classer.mutate()}
        >
          {t("cab.ecriture.sans.classer")}
        </button>
      ) : null}
    </div>
  );
  return (
    <>
      {cible ? createPortal(barre, cible) : barre}
      {classer.error ? (
        <p role="alert" className="text-[13px] text-signal-stop">
          {texteDeLErreur(classer.error, OU, t("common.error"))}
        </p>
      ) : null}
      {feuille ? (
        <RetournerAuClient
          pieceId={pieceId}
          motifs={feuille === "complement" ? complement : retour}
          titre={t(feuille === "complement" ? "cab.ecriture.complement" : "cab.retour.titre")}
          onFermer={() => setFeuille(null)}
          onRetournee={async (r) => {
            setFeuille(null);
            onRetournee({ ...r, le: new Date().toISOString() });
            await relire();
          }}
        />
      ) : null}
    </>
  );
}
