/**
 * La bibliothèque du cabinet — ses clients en cartes ; toucher une carte ouvre dessous le
 * panneau du client (`PanneauDuClient`) : ses mois, puis les pièces d'un mois par dossier.
 *
 * Les clients et les pièces viennent de la supervision du cabinet (`supervision.listClients`) ;
 * les pièces sont lues côté serveur, un mois à la fois quand le dossier est trop gros pour
 * tenir d'un coup. Chaque état (client, mois, dossier, pièce, journal) a sa propre adresse :
 * le retour du navigateur, le geste retour du téléphone et un lien partagé y ramènent.
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CarteDuClient } from "@/components/malica/bibliotheque/cartes-des-clients";
import {
  chiffresDeLaCarte,
  douzeMois,
  garde,
  useSommaires,
  type FiltreDesCartes,
} from "@/components/malica/bibliotheque/chiffres-des-cartes";
import type { Niveau } from "@/components/malica/bibliotheque/liste-des-pieces";
import { PanneauDuClient } from "@/components/malica/bibliotheque/panneau-du-client";
import { ClientsNonLus, ToutExporter } from "@/components/malica/bibliotheque/tout-exporter";
import { DeposerUnDocument } from "@/components/malica/deposer-un-document";
import { useCabinet } from "@/components/malica/cabinet-context";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { EmptyState } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/cabinet/bibliotheque")({
  staticData: { titre: "cab.biblio.title" },
  /*
   * Chaque état a son adresse — client, mois, dossier, pièce — pour que le retour du
   * navigateur, le geste retour du téléphone et un lien partagé ramènent au
   * même endroit (maquette du 4 novembre 2026). Un dossier sans mois est une chemise ouverte
   * (maquette du 23 décembre 2026) ; une pièce et le journal s'ouvrent dans l'un ou l'autre.
   */
  validateSearch: (s: Record<string, unknown>): Niveau => {
    const texte = (k: string) => (typeof s[k] === "string" ? (s[k] as string) : undefined);
    const client = texte("client");
    const mois = client && /^\d{4}-\d{2}$/.test(texte("mois") ?? "") ? texte("mois") : undefined;
    const dossier = client ? texte("dossier") : undefined;
    const ouvert = mois !== undefined || dossier !== undefined;
    return {
      ...(client ? { client } : {}),
      ...(mois ? { mois } : {}),
      ...(dossier ? { dossier } : {}),
      ...(ouvert && texte("piece") ? { piece: texte("piece") } : {}),
      ...(ouvert && (s["journal"] === true || s["journal"] === "true") ? { journal: true } : {}),
    };
  },
  component: Bibliotheque,
});

function Bibliotheque() {
  const { org } = useCabinet();
  const { t, locale } = useI18n();
  const recherche = Route.useSearch();
  const navigate = Route.useNavigate();
  const [filtre, setFiltre] = useState<FiltreDesCartes>("tous");
  const [depot, setDepot] = useState(false);
  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  // L'offre de chaque client, et les noms des offres (sans prix : ils restent dans le web).
  const etats = useQuery({
    queryKey: ["cab-etat-clients", org.id],
    queryFn: () => office().identity.etatDesClients(org.id),
  });
  const offres = useQuery({
    queryKey: ["catalogue-offres"],
    queryFn: () => office().facturation.catalogueDesOffres(),
  });
  // Les mandats en vigueur, et les archives : un mandat terminé garde ce que
  // la comptabilité a pris en charge, en lecture seule (1.6).
  const actifs = useMemo(
    () => (clients.data ?? []).filter((c) => c.engagementStatus === "actif" || c.archive),
    [clients.data],
  );
  const enCours = useMemo(() => actifs.filter((c) => !c.archive), [actifs]);
  const echeances = useQuery({
    queryKey: ["cab-echeances", org.id, enCours.map((c) => c.tenantId), locale],
    queryFn: () =>
      office().collab.echeances(
        enCours.map((c) => c.tenantId),
        locale,
      ),
    enabled: depot && enCours.length > 0,
  });
  const sommaires = useSommaires(org.id, actifs);
  const mois = useMemo(() => douzeMois(new Date()), []);
  // Comme la maquette : aucune carte choisie d'office ; toucher une carte ouvre son panneau dessous.
  const client = recherche.client ? actifs.find((c) => c.tenantId === recherche.client) : undefined;
  const choisir = (id: string) => {
    void navigate({ search: id === client?.tenantId ? {} : { client: id } });
  };
  // Le panneau du client s'ouvre sous les cartes : on l'amène sous les yeux.
  useEffect(() => {
    if (!recherche.client) return;
    document
      .getElementById("cb-panneau-client")
      ?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [recherche.client, clients.isSuccess]);
  if (clients.isPending) return <p role="status">{t("common.loading")}</p>;
  if (!clients.data)
    return <LectureEnEchec lectures={[clients]} ou="bibliothèque" surface="comptabilite" />;
  const libelleOffre = (tenantId: string) => {
    const e = (etats.data ?? []).find((x) => x.tenantId === tenantId);
    const code = e?.accesOffre ?? e?.forfaitOffre ?? null;
    return code ? ((offres.data ?? []).find((o) => o.code === code)?.libelle ?? code) : null;
  };
  const cartes = actifs.map((c, i) => {
    const s = sommaires[i]?.data;
    return { client: c, chiffres: s ? chiffresDeLaCarte(c, s.mois, mois) : null };
  });
  // « Tout exporter » : les pièces de chaque client par mois, tirées des mêmes sommaires.
  const aExporter = actifs.map((c, i) => {
    const sommaire = sommaires[i]?.data;
    if (!sommaire) return { id: c.tenantId, nom: c.name, parMois: null };
    const parMois = new Map<string, number>();
    for (const l of sommaire.mois) parMois.set(l.mois, (parMois.get(l.mois) ?? 0) + l.n);
    return { id: c.tenantId, nom: c.name, parMois };
  });
  const tousLus = aExporter.every((c) => c.parMois !== null);
  const enEchec = actifs.filter((_, i) => sommaires[i]?.isError && !sommaires[i]?.data);
  const totalPieces = cartes.reduce((n, c) => n + (c.chiffres?.total ?? 0), 0);
  const visibles = cartes.filter((c) =>
    c.chiffres
      ? garde(filtre, c.chiffres.etat)
      : filtre === "tous" || (filtre === "archives") === c.client.archive,
  );
  const FILTRES: FiltreDesCartes[] = ["tous", "aTraiter", "aJour", "archives"];
  return (
    <div className="cab-doclib cb-page">
      <>
        <header className="cb-entete">
          <div>
            <h1 className="cb-titre">{t("cab.biblio.title")}</h1>
            <p className="cb-surtitre">
              {t("cab.biblio.resume", {
                clients: t("cab.biblio.resume.clients", { count: actifs.length }),
                // Un total sans tous les clients serait faux : il attend qu'ils soient lus.
                pieces: tousLus ? t("cab.biblio.resume.pieces", { count: totalPieces }) : "—",
              })}
            </p>
          </div>
          <div className="cb-biblio-outils">
            <div className="cb-seg" role="group" aria-label={t("cab.biblio.filtre")}>
              {FILTRES.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filtre === f}
                  onClick={() => setFiltre(f)}
                >
                  {t(`cab.biblio.filtre.${f}`)}
                </button>
              ))}
            </div>
            <ToutExporter cabinetId={org.id} clients={aExporter} lectures={sommaires} mois={mois} />
            {enCours.length > 0 ? (
              <button type="button" className="cb-bouton" data-plein onClick={() => setDepot(true)}>
                <Upload className="h-4 w-4" aria-hidden />
                {t("cab.biblio.deposer")}
              </button>
            ) : null}
          </div>
        </header>
        <ClientsNonLus noms={enEchec.map((c) => c.name)} />
        <LectureEnEchec
          lectures={[clients, etats, offres, echeances, ...sommaires]}
          ou="bibliothèque"
          surface="comptabilite"
        />
        {actifs.length === 0 ? (
          <EmptyState>{t("cab.biblio.noClient")}</EmptyState>
        ) : visibles.length === 0 ? (
          tousLus ? (
            <p className="cb-note">{t("cab.biblio.filtre.vide")}</p>
          ) : null
        ) : (
          <div className="cb-cartes-clients">
            {visibles.map(({ client: c, chiffres }) => (
              <CarteDuClient
                key={c.tenantId}
                client={c}
                chiffres={chiffres}
                offre={libelleOffre(c.tenantId)}
                choisi={c.tenantId === client?.tenantId}
                onOuvrir={() => choisir(c.tenantId)}
              />
            ))}
          </div>
        )}
      </>
      {client ? (
        <section id="cb-panneau-client" className="cb-panneau-client" aria-label={client.name}>
          <PanneauDuClient
            key={client.tenantId}
            client={client}
            cabinetId={org.id}
            niveau={recherche}
          />
        </section>
      ) : null}
      {depot ? (
        <DeposerUnDocument
          clients={enCours.map((c) => ({ id: c.tenantId, nom: c.name }))}
          echeances={echeances.data ?? []}
          clientId={client && !client.archive ? client.tenantId : enCours[0]!.tenantId}
          onFermer={() => setDepot(false)}
          onDepose={() => setDepot(false)}
        />
      ) : null}
    </div>
  );
}
