/**
 * Payer en ligne — la page de paiement de la société (maquette D, 6 décembre 2026) et la page
 * de choix du moyen du cabinet (23 octobre 2026).
 *
 * Ce module n'est chargé QUE par les routes `/pme/payer/$paiementId` et
 * `/cabinet/payer/$paiementId`, en import différé et sous `COMMERCE` : dans
 * l'application Android, l'import disparaît du paquet avec la constante, et
 * rien de ce qui vend n'y entre (`outils/coque-sans-commerce.mjs`). Les deux
 * pages partagent leur logique (`hooks/use-paiement-en-ligne.ts`) et gardent
 * l'habillage de leur surface.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import malicaRepos from "@/assets/malica-repos.jpg";
import { LigneDeLAdresse } from "@/components/malica/adresse-du-compte";
import { CadreArrivee, MalicaSourit } from "@/components/malica/cadre-arrivee";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { EnTeteCabinet } from "@/components/malica/office-ui";
import { usePme } from "@/components/malica/pme-context";
import { RecapDuPaiement } from "@/components/malica/recap-du-paiement";
import { VirementALEmetteur } from "@/components/malica/virement-a-l-emetteur";
import { useInvitationDeMaComptabilite } from "@/hooks/use-invitation-de-ma-comptabilite";
import { useMonCabinet } from "@/hooks/use-mon-cabinet";
import { useChoixDuMoyen, useRetourDuPrestataire } from "@/hooks/use-paiement-en-ligne";
import { useRelireLAbonnement } from "@/hooks/use-relire-l-abonnement";
import { useI18n } from "@/i18n";
import { lArriveeEstEnCours } from "@/lib/arrivee-en-cours";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnLettres, montant } from "@/lib/lisible";
import { libelleDuPaiement, releveARegler } from "@/lib/paiement";
import { useRevenir } from "@/hooks/use-revenir";
import { office } from "@/verticals/malica-office/composition";

const routeSociete = getRouteApi("/_authenticated/pme/payer/$paiementId");

/**
 * La case des conditions générales de vente (CGV publiées, art. 2 : « le client les accepte en
 * cochant la case prévue avant de payer »). La version et son adresse viennent de la base ;
 * la version cochée part avec le paiement, qui la garde (20261231260000).
 */
function CaseDesCgv({
  cgv,
  cochee,
  cocher,
}: {
  cgv: { id: string; version: string; url: string } | null;
  cochee: boolean;
  cocher: (v: boolean) => void;
}) {
  const { t, locale } = useI18n();
  if (!cgv) return null;
  return (
    <div className="cgv" data-cgv>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={cochee}
          onChange={(e) => cocher(e.target.checked)}
          aria-describedby={cochee ? undefined : "cgv-requise"}
        />
        <span>
          {t("pme.payer.cgv.avant")}{" "}
          <a href={cgv.url} target="_blank" rel="noopener noreferrer" className="underline">
            {t("pme.payer.cgv.lien")}
          </a>{" "}
          {t("pme.payer.cgv.version", { version: dateEnLettres(cgv.version, locale) })}
        </span>
      </label>
      {cochee ? null : (
        <p className="et" id="cgv-requise">
          {t("pme.payer.cgv.requise")}
        </p>
      )}
    </div>
  );
}
/**
 * À qui la facture s'adressera : le payeur, tel que son compte le porte (raison sociale, matricule
 * fiscal, adresse). S'il en manque, on les demande ici et ils s'enregistrent dans son compte —
 * la facture les reprendra. La base refuse de payer tant qu'ils manquent (20261231310000).
 */
function BlocDuPayeur({
  payeur,
  completer,
}: {
  payeur: ReturnType<typeof useChoixDuMoyen>["payeur"];
  completer: ReturnType<typeof useChoixDuMoyen>["completerPayeur"];
}) {
  const { t } = useI18n();
  const [matricule, setMatricule] = useState("");
  const [adresse, setAdresse] = useState("");
  const f = payeur.data;
  if (!f) return <LectureEnEchec lectures={[payeur]} ou={OU_CABINET} />;
  const manque = !f.complet;
  return (
    <section className="payeur" data-payeur aria-labelledby="payeur-titre">
      <span className="kick" id="payeur-titre">
        {t("pme.payer.payeur.titre")}
      </span>
      <b>{f.nom}</b>
      {f.matricule ? <span className="num">{t("facture.pdf.mf", { mf: f.matricule })}</span> : null}
      {f.adresse ? <span className="whitespace-pre-line">{f.adresse}</span> : null}
      {manque ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            completer.mutate({ matricule: matricule.trim(), adresse: adresse.trim() });
          }}
        >
          <p className="et" role="status">
            {t("pme.payer.payeur.incomplet")}
          </p>
          {f.matricule ? null : (
            <label className="block">
              <span className="block text-sm">{t("pme.payer.payeur.matricule")}</span>
              <input
                className="w-full rounded-md border border-border bg-transparent px-2 py-1.5"
                value={matricule}
                onChange={(e) => setMatricule(e.target.value)}
                autoComplete="off"
                required
              />
            </label>
          )}
          {f.adresse ? null : (
            <label className="block">
              <span className="block text-sm">{t("pme.payer.payeur.adresse")}</span>
              <textarea
                className="w-full rounded-md border border-border bg-transparent px-2 py-1.5"
                rows={2}
                value={adresse}
                onChange={(e) => setAdresse(e.target.value)}
                autoComplete="street-address"
                required
              />
            </label>
          )}
          <button
            type="submit"
            className="rounded-md border border-foreground px-3 py-1.5 text-sm font-medium disabled:opacity-40"
            disabled={completer.isPending}
          >
            {t("pme.payer.payeur.enregistrer")}
          </button>
        </form>
      ) : (
        <span className="et">{t("pme.payer.payeur.duCompte")}</span>
      )}
    </section>
  );
}

const routeCabinet = getRouteApi("/_authenticated/cabinet/payer/$paiementId");
const OU_SOCIETE = "components/malica/payer-en-ligne#societe";
const OU_CABINET = "components/malica/payer-en-ligne#cabinet";

/** Le cadenas de la page sécurisée. */
function Cadenas() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect
        x="5"
        y="11"
        width="14"
        height="9"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M8 11V8a4 4 0 018 0v3" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

/**
 * Le payeur, sur la page de la société (maquette D) : « Facturé à », la raison sociale, le
 * matricule et l'adresse du siège, tels que la facture les imprimera (décision du 11 décembre
 * 2026 : la personne voit avant de payer ce que sa facture portera). S'il en manque, on les demande ici, et ils s'enregistrent dans son compte — la
 * facture les reprendra. La base refuse de payer tant qu'ils manquent (20261231310000).
 */
function FactureA({
  payeur,
  completer,
}: {
  payeur: ReturnType<typeof useChoixDuMoyen>["payeur"];
  completer: ReturnType<typeof useChoixDuMoyen>["completerPayeur"];
}) {
  const { t } = useI18n();
  const [matricule, setMatricule] = useState("");
  const [adresse, setAdresse] = useState("");
  const f = payeur.data;
  if (!f) return <LectureEnEchec lectures={[payeur]} ou={OU_SOCIETE} surface="societe" />;
  return (
    <>
      <div className="arv-payeur" data-payeur>
        <span>{t("pme.payer.payeur.titre")}</span>
        <span>
          {f.nom}
          {f.matricule ? <small>{t("facture.pdf.mf", { mf: f.matricule })}</small> : null}
          {f.adresse ? (
            <span className="arv-payeur-adresse" dir="auto" data-adresse>
              {f.adresse}
            </span>
          ) : null}
        </span>
      </div>
      {f.complet ? null : (
        <form
          className="arv-colonne"
          onSubmit={(e) => {
            e.preventDefault();
            completer.mutate({ matricule: matricule.trim(), adresse: adresse.trim() });
          }}
        >
          <p className="arv-msg" role="status">
            {t("pme.payer.payeur.incomplet")}
          </p>
          {f.matricule ? null : (
            <label className="arv-champ">
              {t("pme.payer.payeur.matricule")}
              <input
                value={matricule}
                onChange={(e) => setMatricule(e.target.value)}
                data-matricule
                autoComplete="off"
                required
              />
            </label>
          )}
          {f.adresse ? null : (
            <label className="arv-champ">
              {t("pme.payer.payeur.adresse")}
              <input
                value={adresse}
                onChange={(e) => setAdresse(e.target.value)}
                autoComplete="street-address"
                required
              />
            </label>
          )}
          <button
            type="submit"
            className="arv-bouton"
            data-genre="contour"
            disabled={completer.isPending}
          >
            {t("pme.payer.payeur.enregistrer")}
          </button>
        </form>
      )}
    </>
  );
}

/** Où mène « Continuer » après le paiement : l'étape suivante de l'arrivée, ou l'abonnement. */
function useApresLePaiement() {
  const navigate = useNavigate();
  const { tenantId } = usePme();
  const cabinet = useMonCabinet(tenantId);
  const invitation = useInvitationDeMaComptabilite(tenantId);
  const enArrivee = lArriveeEstEnCours();
  const dejaInvitee = Boolean(cabinet.data) || invitation.data?.statut === "en_attente";
  return {
    enArrivee,
    continuer: () =>
      void navigate(
        !enArrivee
          ? { to: "/pme/reglages", search: { page: "abonnement" } }
          : dejaInvitee
            ? { to: "/pme/suite", search: { etape: "telephone" } }
            : { to: "/pme/suite", search: { etape: "comptabilite" } },
      ),
  };
}

/**
 * Payer — la page de la société (maquette D, 6 décembre 2026), web et PWA seulement.
 *
 * Malica encourage, un seul bouton : le récapitulatif que la base a calculé, « Facturé à », la
 * case des conditions de vente, puis « Payer ». Tant que la case n'est pas cochée, Malica reste
 * immobile et le bouton gris ; cochée, Malica sourit, et son portrait mène au paiement comme le
 * bouton. Le choix entre carte, Flouci et E-dinar se fait sur la page du PRESTATAIRE, qui les
 * propose tous : on ne le fait pas faire deux fois. Le moyen transmis est le premier que la
 * base dit actif et accepté.
 *
 * Tout ce que la page montre vient des tables (20261023110000) : le montant, les moyens, leur
 * nom, s'ils sont actifs, le prestataire en service, les CGV en vigueur. Le prestataire ramène
 * ICI (`ECRANS_DE_RETOUR.societe`) : le paiement s'y vérifie auprès de lui, et la page dit en
 * grand « Paiement réussi » (D3) ou « Paiement refusé » (D4).
 */
export function PayerEnLigneSociete() {
  const { t, locale } = useI18n();
  const revenir = useRevenir();
  const navigate = useNavigate();
  const pme = usePme();
  const { paiementId } = routeSociete.useParams();
  const {
    paiements,
    choix,
    attente,
    paiement,
    prestataire,
    payer,
    message,
    empechement,
    cgv,
    cgvAcceptees,
    accepterLesCgv,
    payeur,
    completerPayeur,
    coordonneesCompletes,
  } = useChoixDuMoyen(paiementId, OU_SOCIETE);
  // Payé : l'abonnement change (offre, essai converti, ce qui est dû) ; tout se relit.
  const relire = useRelireLAbonnement();
  const retour = useRetourDuPrestataire(true, OU_SOCIETE, relire);
  const apres = useApresLePaiement();
  const essai = useQuery({
    queryKey: ["mon-essai", pme.tenantId],
    queryFn: () => office().facturation.monEssai(pme.tenantId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  // Remplacée pendant que la page était ouverte : on redemande laquelle payer, et la page qui nous
  // porte (`payer-au-prix-du-jour`) y conduit. Aucune : plus rien n'est dû, et on le dit.
  const suite = useQuery({
    queryKey: ["paiement-a-jour", paiementId],
    queryFn: () => office().facturation.paiementAJour(paiementId),
    enabled: paiement?.etat === "remplace",
    retry: false,
    gcTime: 0,
  });

  const revenuIci = retour.revenu === paiementId;
  const titre = t("arrivee.payer.titre");

  // D3 — le prestataire dit « payé ».
  if (revenuIci && retour.verdict === "paye") {
    return (
      <CadreArrivee>
        <span className="arv-espace" />
        <span className="arv-rond">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <h1 className="arv-centre">{t("arrivee.paye.titre")}</h1>
        <p className="arv-sous arv-centre" role="status">
          {retour.retour}
        </p>
        <span className="arv-espace" />
        <button type="button" className="arv-bouton" onClick={apres.continuer}>
          {t("arrivee.continuer")}
        </button>
      </CadreArrivee>
    );
  }

  // D4 — le prestataire dit « refusé » : réessayer, ou continuer sans payer.
  if (revenuIci && retour.verdict === "refuse") {
    const enEssai = essai.data?.etat === "en_cours";
    return (
      <CadreArrivee>
        <span className="arv-espace" />
        <span className="arv-rond" data-ton="erreur">
          <svg viewBox="0 0 24 24" aria-hidden>
            <path
              d="M7 7l10 10M17 7L7 17"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </span>
        <h1 className="arv-centre">{t("arrivee.refuse.titre")}</h1>
        <p className="arv-sous arv-centre" role="alert">
          {t("arrivee.refuse.sous")}
        </p>
        <span className="arv-espace" />
        <button
          type="button"
          className="arv-bouton"
          onClick={() => {
            retour.oublier();
            void navigate({
              to: "/pme/payer/$paiementId",
              params: { paiementId },
              search: {},
              replace: true,
            });
          }}
        >
          {t("arrivee.refuse.reessayer")}
        </button>
        <button type="button" className="arv-bouton" data-genre="second" onClick={apres.continuer}>
          {enEssai ? t("arrivee.refuse.essai") : t("arrivee.plusTard")}
        </button>
      </CadreArrivee>
    );
  }

  // Le moyen transmis : le premier que la base dit actif et accepté, dans son ordre.
  const moyen = (choix.data?.moyens ?? []).find((m) => empechement(m) === null) ?? null;
  const pret = Boolean(moyen) && coordonneesCompletes && cgvAcceptees && !payer.isPending;
  const lancer = () => {
    if (pret && moyen) payer.mutate(moyen.code);
  };
  const ouverts = (choix.data?.moyens ?? [])
    .filter((m) => empechement(m) === null)
    .map((m) => m.libelle);
  const listeDesMoyens = new Intl.ListFormat(locale, { type: "disjunction" }).format(ouverts);

  return (
    <CadreArrivee titre={titre} retour={() => revenir("/pme/reglages")}>
      <h1 className="arv-titre-pc">{titre}</h1>
      {attente || (paiement?.etat === "remplace" && suite.isFetching) ? (
        <p className="arv-msg" aria-busy>
          {t("common.loading")}
        </p>
      ) : paiements.isError || choix.isError ? (
        <p className="arv-msg" data-ton="erreur" role="alert">
          {texteDeLErreur(paiements.error ?? choix.error, OU_SOCIETE, t("common.error"))}
        </p>
      ) : !paiement || paiement.etat === "paye" || paiement.etat === "remplace" ? (
        <>
          <p className="arv-msg">{t("pme.payer.rienARegler")}</p>
          <span className="arv-espace" />
          <button type="button" className="arv-bouton" onClick={apres.continuer}>
            {t("arrivee.continuer")}
          </button>
        </>
      ) : (
        <>
          <div className="arv-malica">
            {pret ? (
              <a
                href="#payer"
                className="arv-malica-portrait"
                aria-label={t("arrivee.payer.bouton", {
                  montant: montant(paiement.montant_ttc, locale),
                  devise: paiement.devise,
                })}
                onClick={(e) => {
                  e.preventDefault();
                  lancer();
                }}
              >
                <MalicaSourit cote={208} />
              </a>
            ) : (
              <span className="arv-malica-portrait" data-repos>
                <img src={malicaRepos} alt="" width={208} height={208} />
              </span>
            )}
            <p className="arv-malica-texte">
              <span>{t("arrivee.payer.slogan1")}</span>
              <em>{t("arrivee.payer.slogan2")}</em>
            </p>
          </div>

          <div className="arv-recap">
            <div className="arv-recap-tete">
              <span>{libelleDuPaiement(paiement, t, locale)}</span>
              <b>{montant(paiement.montant_ttc, locale)}</b>
            </div>
            {/* Un règlement : les opérations qu'il paie, une ligne chacune sur la facture. */}
            {paiement.detail?.nature === "reglement" ? (
              <ul className="arv-recap-lignes" data-membres>
                {paiement.detail.membres.map((m) => (
                  <li key={m.paiement_id}>
                    <span>{libelleDuPaiement(m, t, locale)}</span>
                    <span>{montant(m.montant_ht, locale)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {/* Le détail que la base a calculé, sans rien recalculer, jusqu'au total. */}
            <RecapDuPaiement paiement={paiement} />
          </div>

          <FactureA payeur={payeur} completer={completerPayeur} />
          <LigneDeLAdresse
            dire={(adresse) => (
              <div className="arv-payeur" data-facture-envoyee-a>
                <span>{t("arrivee.payer.facture")}</span>
                <span>{adresse}</span>
              </div>
            )}
          />

          {/* Une société paie en ligne, jamais par virement (11 décembre 2026) : sans prestataire en
              service, la page le dit, sans banque ni bouton de paiement. */}
          {prestataire ? null : (
            <p className="arv-msg" data-carte-bientot>
              {t("pme.payer.carteBientot")}
            </p>
          )}

          {retour.simulateur && revenuIci && (!retour.verdict || retour.verdict === "erreur") ? (
            <div className="arv-colonne" data-simulateur>
              <p className="arv-msg">{t("pme.reglages.paiement.simulateur")}</p>
              {(["paye", "refuse"] as const).map((decision) => (
                <button
                  key={decision}
                  type="button"
                  className="arv-bouton"
                  data-genre="contour"
                  disabled={retour.simuler.isPending}
                  onClick={() => retour.simuler.mutate({ id: paiementId, decision })}
                >
                  {t(
                    decision === "paye"
                      ? "pme.reglages.paiement.simuler.payer"
                      : "pme.reglages.paiement.simuler.refuser",
                  )}
                </button>
              ))}
            </div>
          ) : null}

          {/* L'état du paiement n'a pas pu être lu : on le dit, et on le redemande avant de payer. */}
          {revenuIci && retour.verdict === "erreur" ? (
            <>
              <p className="arv-msg" data-ton="erreur" role="alert">
                {retour.retour}
              </p>
              {retour.verifierANouveau ? (
                <button
                  type="button"
                  className="arv-bouton"
                  data-genre="contour"
                  disabled={retour.verifier.isPending}
                  aria-busy={retour.verifier.isPending || undefined}
                  onClick={retour.verifierANouveau}
                >
                  {t("pme.payer.verifierANouveau")}
                </button>
              ) : null}
            </>
          ) : null}

          {retour.verdict === "attente" || message ? (
            <p className="arv-msg" aria-live="polite">
              {retour.verdict === "attente" ? retour.retour : message}
            </p>
          ) : null}

          <span className="arv-espace" />

          {coordonneesCompletes && cgv ? (
            <label className="arv-cgv" data-cgv>
              <input
                type="checkbox"
                checked={cgvAcceptees}
                onChange={(e) => accepterLesCgv(e.target.checked)}
              />
              {/* Le texte entier nomme la case, avec la version acceptée : celle que le paiement garde
                  (CGV, art. 2 ; décision du 11 décembre 2026). Toucher le texte coche, le lien ouvre. */}
              <span>
                {t("pme.payer.cgv.avant")}{" "}
                <a href={cgv.url} target="_blank" rel="noopener noreferrer">
                  {t("pme.payer.cgv.lien")}
                </a>{" "}
                {t("pme.payer.cgv.version", { version: dateEnLettres(cgv.version, locale) })}
              </span>
            </label>
          ) : null}

          {prestataire && !cgv ? (
            <p className="arv-msg" role="status">
              {t("pme.payer.cgv.absentes")}
            </p>
          ) : null}
          {prestataire ? (
            <button
              type="button"
              id="payer"
              className="arv-bouton"
              disabled={!pret}
              aria-busy={payer.isPending || undefined}
              onClick={lancer}
            >
              {payer.isPending
                ? t("auth.pending")
                : t("arrivee.payer.bouton", {
                    montant: montant(paiement.montant_ttc, locale),
                    devise: paiement.devise,
                  })}
            </button>
          ) : null}
          {ouverts.length > 0 ? (
            <p className="arv-securise">
              <Cadenas />
              {t("arrivee.payer.moyens", { moyens: listeDesMoyens })}
            </p>
          ) : null}
        </>
      )}
    </CadreArrivee>
  );
}

/**
 * Le choix du moyen de paiement, côté cabinet (23 octobre 2026).
 *
 * La même logique que la page de la société (`useChoixDuMoyen`) — moyens,
 * logos et noms lus en table, montant calculé par la base, page de carte du
 * PRESTATAIRE —, dans l'habillage de la console du cabinet. Le prestataire
 * ramène ICI (`ECRANS_DE_RETOUR.cabinet`) : le paiement s'y vérifie.
 */
export function PayerEnLigneCabinet() {
  const { t, locale } = useI18n();
  const { paiementId } = routeCabinet.useParams();
  const {
    paiements,
    choix,
    attente,
    paiement,
    prestataire,
    virement,
    payer,
    message,
    empechement,
    cgv,
    cgvAcceptees,
    accepterLesCgv,
    payeur,
    completerPayeur,
    coordonneesCompletes,
  } = useChoixDuMoyen(paiementId, OU_CABINET);
  const qc = useQueryClient();
  const retour = useRetourDuPrestataire(true, OU_CABINET, async () => {
    await qc.invalidateQueries({ queryKey: ["cab-abo-factures"] });
  });

  // Le relevé de ce lien n'est plus dû : celui qui l'est encore, s'il y en a un, se paie d'ici.
  const encoreDu = releveARegler(paiements.data ?? [], paiementId);

  return (
    <div className="space-y-6">
      <EnTeteCabinet
        surtitre={<>{t("cab.payer.kicker")}</>}
        titre={<>{t("pme.payer.titre")}</>}
        retour={
          <Link
            to="/cabinet/honoraires"
            search={{ vue: "malica" }}
            aria-label={t("pme.regler.retour")}
            className="mt-1 grid h-8 w-8 place-items-center rounded-full border border-border hover:bg-muted"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              aria-hidden
            >
              <path d="M14.5 5.5L8 12l6.5 6.5" strokeWidth="2" />
            </svg>
          </Link>
        }
      />

      {attente ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : paiements.isError || choix.isError ? (
        <p className="text-sm text-signal-stop" role="alert">
          {texteDeLErreur(paiements.error ?? choix.error, OU_CABINET, t("common.error"))}
        </p>
      ) : !paiement || paiement.etat === "paye" || paiement.etat === "remplace" ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("pme.payer.rienARegler")}</p>
          {encoreDu ? (
            <div className="rounded-lg border border-border p-4" data-encore-du>
              <p className="font-medium">{libelleDuPaiement(encoreDu, t, locale)}</p>
              <p className="num text-sm text-muted-foreground">
                {t("pme.reglages.paiement.montant", {
                  ttc: montant(encoreDu.montant_ttc, locale),
                  devise: encoreDu.devise,
                })}
              </p>
              <Link
                to="/cabinet/payer/$paiementId"
                params={{ paiementId: encoreDu.paiement_id }}
                className="mt-3 inline-block rounded-md border border-foreground px-3 py-1.5 text-sm font-medium"
              >
                {t("arrivee.payer.bouton", {
                  montant: montant(encoreDu.montant_ttc, locale),
                  devise: encoreDu.devise,
                })}
              </Link>
            </div>
          ) : null}
          <Link
            to="/cabinet/honoraires"
            search={{ vue: "malica" }}
            className="inline-block rounded-md border border-foreground px-3 py-1.5 text-sm font-medium"
          >
            {t("cab.regler.voir")}
          </Link>
        </div>
      ) : (
        <div className="w-full space-y-4">
          <div className="rounded-lg border border-border p-4">
            <p className="font-medium">{libelleDuPaiement(paiement, t, locale)}</p>
            <p className="num text-sm text-muted-foreground">
              {t("pme.reglages.paiement.montant", {
                ttc: montant(paiement.montant_ttc, locale),
                devise: paiement.devise,
              })}
            </p>
          </div>

          {prestataire ? null : (
            <p className="text-sm text-muted-foreground">{t("pme.reglages.paiement.ferme")}</p>
          )}
          {!prestataire && paiement.par_virement ? (
            <VirementALEmetteur
              banque={virement}
              aRegler={paiement.montant_ttc}
              devise={paiement.devise}
              className="space-y-2 rounded-lg border border-border p-4 text-sm [&_dd]:m-0 [&_dl>div]:flex [&_dl>div]:justify-between [&_dl>div]:gap-4 [&_dt]:text-muted-foreground"
            />
          ) : null}

          <div className="space-y-1 rounded-lg border border-border p-4 text-sm [&_.kick]:block [&_.kick]:text-xs [&_.kick]:uppercase [&_.kick]:text-muted-foreground [&_b]:block [&>section>span]:block">
            <BlocDuPayeur payeur={payeur} completer={completerPayeur} />
          </div>

          {coordonneesCompletes ? (
            <div className="text-sm">
              <CaseDesCgv cgv={cgv} cochee={cgvAcceptees} cocher={accepterLesCgv} />
            </div>
          ) : null}

          {prestataire && !cgv ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("pme.payer.cgv.absentes")}
            </p>
          ) : null}

          <ul className="space-y-2">
            {(choix.data?.moyens ?? []).map((m) => {
              const pourquoi = empechement(m);
              return (
                <li key={m.code}>
                  <button
                    type="button"
                    data-moyen={m.code}
                    disabled={
                      pourquoi !== null || !coordonneesCompletes || !cgvAcceptees || payer.isPending
                    }
                    aria-describedby={pourquoi ? `moyen-${m.code}` : undefined}
                    onClick={() => payer.mutate(m.code)}
                    className="flex w-full items-center gap-4 rounded-lg border border-border p-3 text-start hover:border-foreground disabled:cursor-default disabled:hover:border-border"
                  >
                    {/* Les marques se posent sur blanc, dans les deux thèmes. */}
                    <span className="grid h-10 w-16 shrink-0 place-items-center rounded-md bg-white p-1">
                      <img src={m.logo} alt="" className="max-h-full max-w-full object-contain" />
                    </span>
                    <span className="flex-1 font-medium">{m.libelle}</span>
                    {pourquoi ? (
                      <span id={`moyen-${m.code}`} className="text-xs text-muted-foreground">
                        {pourquoi}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>

          {prestataire ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              {prestataire.logo ? (
                <span className="grid h-7 place-items-center rounded bg-white px-1.5">
                  <img src={prestataire.logo} alt="" className="h-5 object-contain" />
                </span>
              ) : null}
              {t("pme.payer.securise", { prestataire: prestataire.libelle })}
            </p>
          ) : null}
        </div>
      )}
      {retour.simulateur &&
      retour.revenu === paiementId &&
      (!retour.retour || retour.verdict === "erreur") ? (
        <div className="w-full space-y-2 rounded-lg border border-border p-3">
          <p className="text-sm">{t("pme.reglages.paiement.simulateur")}</p>
          <div className="flex flex-wrap gap-2">
            {(["paye", "refuse"] as const).map((decision) => (
              <button
                key={decision}
                type="button"
                className="rounded-md border border-foreground px-2.5 py-1 text-[12px] font-medium disabled:opacity-40"
                disabled={retour.simuler.isPending}
                onClick={() => retour.simuler.mutate({ id: paiementId, decision })}
              >
                {t(
                  decision === "paye"
                    ? "pme.reglages.paiement.simuler.payer"
                    : "pme.reglages.paiement.simuler.refuser",
                )}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {retour.retour || message ? (
        <p className="text-sm" aria-live="polite">
          {retour.retour ?? message}
        </p>
      ) : null}
      {retour.verifierANouveau ? (
        <button
          type="button"
          className="rounded-md border border-foreground px-3 py-1.5 text-sm font-medium disabled:opacity-40"
          disabled={retour.verifier.isPending}
          aria-busy={retour.verifier.isPending || undefined}
          onClick={retour.verifierANouveau}
        >
          {t("pme.payer.verifierANouveau")}
        </button>
      ) : null}
    </div>
  );
}

const routeRegler = getRouteApi("/_authenticated/cabinet/regler/$factureId");
const OU_REGLER = "components/malica/payer-en-ligne#regler";

/**
 * Le bouton « Payer la facture » du courriel de la facture du mois (20261231300000) : il ouvre
 * ICI, connecté, le paiement de CETTE facture — son reste dû, préparé par la base — puis la page
 * de choix (case des CGV, payeur, Flouci). Pas de lien de prestataire dans le courriel : il
 * expirerait, et passerait outre ce que la base exige avant de payer. Déjà réglée, ou annulée : on le dit.
 */
export function ReglerLaFactureDuCabinet() {
  const { t } = useI18n();
  const { factureId } = routeRegler.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const preparer = useMutation({
    mutationFn: () => office().facturation.payerFacture(factureId),
    onSuccess: async (p) => {
      await qc.invalidateQueries({ queryKey: ["mes-paiements"] });
      await navigate({
        to: "/cabinet/payer/$paiementId",
        params: { paiementId: p.paiement_id },
        replace: true,
      });
    },
  });
  const { mutate, isIdle } = preparer;
  useEffect(() => {
    if (isIdle) mutate();
  }, [isIdle, mutate]);

  const refus = String((preparer.error as Error | null)?.message ?? "");
  const reglee = refus.startsWith("refus.paiement.facture_rien_a_regler");
  // Annulée n'est pas réglée : rien n'est à payer, et la base dit pourquoi.
  const annulee = refus.startsWith("refus.paiement.facture_annulee");
  return (
    <div className="space-y-6">
      <EnTeteCabinet surtitre={<>{t("cab.payer.kicker")}</>} titre={<>{t("cab.regler.titre")}</>} />
      {preparer.isError ? (
        <div className="space-y-3">
          <p className="text-sm" role={reglee || annulee ? "status" : "alert"}>
            {reglee
              ? t("cab.regler.dejaReglee")
              : texteDeLErreur(preparer.error, OU_REGLER, t("common.error"))}
          </p>
          <Link
            to="/cabinet/honoraires"
            search={{ vue: "malica" }}
            className="inline-block rounded-md border border-foreground px-3 py-1.5 text-sm font-medium"
          >
            {t("cab.regler.voir")}
          </Link>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" aria-busy>
          {t("cab.regler.prepare")}
        </p>
      )}
    </div>
  );
}
