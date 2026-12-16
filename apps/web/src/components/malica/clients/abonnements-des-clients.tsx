/**
 * Abonnements — l'abonnement de chaque société cliente, d'un coup d'œil, et ses gestes.
 *
 * Un module du web seulement (`COMMERCE`) : il nomme des offres et des prix, absents de
 * l'application installée. Une carte par société : l'offre, son prix, et qui la paie selon la
 * base (`identity.etatDesClients`). Toucher une carte ouvre dessous les gestes de l'abonnement
 * — ceux de la fiche du client (`OngletAbonnement`), sans copie : proposer, changer, arrêter.
 * La facture Malica reste dans la vue Facturation des clients.
 */
import { sommeDecimale } from "@malica/socle/somme-decimale";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useMemo, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { OngletAbonnement } from "@/components/malica/clients/abonnement-du-client";
import { MalicaNote } from "@/components/malica/office-ui";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import {
  couverturesParLicence,
  payeeParLaSociete,
  peutAttribuer,
  type LigneClient,
} from "@/lib/etat-des-clients";
import { initialesDe } from "@/lib/initiales";
import { montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/clients/abonnements-des-clients";

type Etat = "paye" | "licence" | "propose" | "societe" | "sans";
type Filtre = "tous" | Etat;

const MOT: Record<Etat, MessageKey> = {
  paye: "cab.abos.etat.paye",
  licence: "cab.abos.etat.licence",
  propose: "cab.abos.etat.propose",
  societe: "cab.abos.etat.societe",
  sans: "cab.abos.etat.sans",
};
const TON: Record<Etat, "ok" | "az" | "ko" | undefined> = {
  paye: "ok",
  licence: "ok",
  propose: "az",
  societe: undefined,
  sans: "ko",
};

/** Qui paie, selon la base : l'accès payé, la licence partagée, la proposition, la société, ou rien. */
function etatDe(l: LigneClient): Etat {
  if (l.etat?.accesStatut === "propose") return "propose";
  if (l.etat?.accesStatut) return "paye";
  if (l.parLaLicence) return "licence";
  // Venue seule (on peut proposer de le prendre), ou invitée par une autre : le sien (D-01).
  if (l.etat && (!peutAttribuer(l.etat) || payeeParLaSociete(l.etat))) return "societe";
  return "sans";
}

export function AbonnementsDesClients() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const acces = useMonAcces(org.id);
  const expert = acces.data?.role === "expert";
  const [filtre, setFiltre] = useState<Filtre>("tous");
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [annonce, setAnnonce] = useState<string | null>(null);

  useMalicaPanel(<MalicaNote>{t("cab.cli.panel")}</MalicaNote>, [locale]);

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const etats = useQuery({
    queryKey: ["cab-etat-clients", org.id],
    queryFn: () => office().identity.etatDesClients(org.id),
  });
  const catalogue = useQuery({
    queryKey: ["catalogue-offres"],
    queryFn: () => office().facturation.catalogueDesOffres(),
  });
  const grille = useQuery({
    queryKey: ["cab-abo-offres"],
    queryFn: () => office().facturation.offresDuCabinet(),
  });

  const lignes: LigneClient[] = useMemo(() => {
    const etatDuClient = new Map((etats.data ?? []).map((e) => [e.tenantId, e]));
    return couverturesParLicence(
      (clients.data ?? [])
        .filter((c) => c.engagementStatus !== "termine")
        .map((c) => ({
          client: c,
          etat: etatDuClient.get(c.tenantId),
          fiche: undefined,
          mandat: undefined,
        })),
    );
  }, [clients.data, etats.data]);

  const offreDe = (code: string | null | undefined) =>
    code ? (grille.data ?? []).find((o) => o.code === code) : undefined;
  const libelle = (code: string | null | undefined) =>
    offreDe(code)?.libelle ??
    (catalogue.data ?? []).find((o) => o.code === code)?.libelle ??
    code ??
    null;
  const prix = (v: string) => montantEtDevise(montant(v, locale), org.currency);

  const panne = clients.error ?? etats.error;
  if (panne) {
    return (
      <p role="alert" className="cb-note" data-ton="ko">
        {texteDeLErreur(panne, OU, t("common.error"))}
      </p>
    );
  }
  if (clients.isPending || etats.isPending) return <p role="status">{t("common.loading")}</p>;

  const compte = (f: Filtre) =>
    f === "tous" ? lignes.length : lignes.filter((l) => etatDe(l) === f).length;
  // Les offres que la comptabilité paie pour ses clients, au prix mensuel hors taxe de la grille.
  const payeParVous = lignes
    .filter((l) => etatDe(l) === "paye")
    .map((l) => offreDe(l.etat?.accesOffre)?.prix_mensuel_ht)
    .filter((v): v is string => typeof v === "string");
  const visibles = filtre === "tous" ? lignes : lignes.filter((l) => etatDe(l) === filtre);
  const choisie = ouvert ? lignes.find((l) => l.client.tenantId === ouvert) : undefined;

  return (
    <div className="cb-page">
      <header className="cb-entete">
        <div className="cb-entete-titre">
          <h1 className="cb-titre">{t("cab.nav.abonnements")}</h1>
          {payeParVous.length > 0 ? (
            <Link to="/cabinet/honoraires" search={{ vue: "malica" }} className="cb-abos-total">
              <span>{t("cab.abos.total.libelle")}</span>
              <b className="num-cb">{montant(sommeDecimale(payeParVous), locale)}</b>
              <span>{t("cab.abos.total.unite", { devise: org.currency ?? "" })}</span>
            </Link>
          ) : null}
        </div>
        {/* Le total mène déjà à la facture Malica : le bouton ne revient que sans total. */}
        {payeParVous.length === 0 ? (
          <Link to="/cabinet/honoraires" search={{ vue: "malica" }} className="cb-bouton">
            {t("cab.abos.factureMalica")}
          </Link>
        ) : null}
      </header>

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("cab.abos.filtrer")}>
        {(["tous", "paye", "licence", "propose", "societe", "sans"] as const).map((f) => (
          <button
            key={f}
            type="button"
            className="cb-puce"
            aria-pressed={filtre === f}
            data-vide={compte(f) === 0 && f !== "tous" ? true : undefined}
            onClick={() => setFiltre(f)}
          >
            {f === "tous" ? t("cab.abos.tous") : t(MOT[f])}
            <span className="num-cb text-[12px] opacity-70">{compte(f)}</span>
          </button>
        ))}
      </div>

      {annonce ? (
        <p role="status" className="cb-note" data-ton="ok">
          {annonce}
        </p>
      ) : null}

      {visibles.length === 0 ? (
        <p className="cb-carte cb-bloc">{t("cab.abos.aucun")}</p>
      ) : (
        <ul className="cb-abos">
          {visibles.map((l) => {
            const e = etatDe(l);
            const code = e === "licence" ? l.parLaLicence : l.etat?.accesOffre;
            const offre = offreDe(code);
            return (
              <li key={l.client.tenantId}>
                <button
                  type="button"
                  className="cb-carte cb-abo"
                  aria-pressed={ouvert === l.client.tenantId}
                  onClick={() => setOuvert(ouvert === l.client.tenantId ? null : l.client.tenantId)}
                >
                  <span className="cb-abo-tete">
                    <span className="cb-ini">{initialesDe(l.client.name)}</span>
                    <span className="truncate">{l.client.name}</span>
                  </span>
                  <span className="cb-abo-offre">
                    <b>{libelle(code) ?? "—"}</b>
                    {offre && e !== "licence" ? (
                      <span className="num-cb">{prix(offre.prix_mensuel_ht)}</span>
                    ) : null}
                  </span>
                  <span className="cb-etiq" data-ton={TON[e]}>
                    <span className="cb-point" aria-hidden />
                    {t(MOT[e])}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {choisie ? (
        <section className="cb-carte cb-bloc" aria-labelledby="abonnement-choisi">
          <header>
            <span className="flex min-w-0 items-center gap-3">
              <span className="cb-ini">{initialesDe(choisie.client.name)}</span>
              <h2 id="abonnement-choisi" className="truncate">
                {choisie.client.name}
              </h2>
              <span className="cb-etiq" data-ton={TON[etatDe(choisie)]}>
                {t(MOT[etatDe(choisie)])}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <Link
                to="/cabinet/dossier/$clientId"
                params={{ clientId: choisie.client.tenantId }}
                search={{ onglet: "abo" }}
                className="cb-bouton"
                data-petit
              >
                {t("cab.abos.fiche")}
              </Link>
              <button
                type="button"
                className="cb-rond"
                aria-label={t("common.fermer")}
                onClick={() => setOuvert(null)}
              >
                <X size={16} aria-hidden />
              </button>
            </span>
          </header>
          <OngletAbonnement
            client={choisie.client}
            etat={choisie.etat}
            catalogue={catalogue.data ?? []}
            parLaLicence={choisie.parLaLicence ?? null}
            expert={expert}
            annoncer={setAnnonce}
          />
        </section>
      ) : null}
    </div>
  );
}
