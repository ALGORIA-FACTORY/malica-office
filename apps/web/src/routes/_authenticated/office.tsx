/**
 * Le choix d'un espace — la porte d'entrée après la connexion.
 *
 * Écran commun aux PME et aux cabinets : la personne y voit ses organisations (société ou
 * cabinet), leurs établissements et le référentiel fiscal en vigueur, et choisit où entrer.
 * Quand un seul espace existe, on y entre directement, sans passer par cet écran ; dans la
 * coque mobile, on va toujours à l'espace du dirigeant.
 *
 * Le style intuitif (6 décembre 2026) : trois espaces seulement — Société, Comptabilité, Tour —
 * trois grandes cartes dont chacune est le bouton, peu de texte, la bascule clair / sombre. Celui
 * qu'on n'a pas encore se crée depuis sa carte. La tour ne paraît qu'aux opérateurs de la
 * plateforme : elle suit la même lecture que la tour elle-même (`tour.suisJePlateforme`). Le
 * détail technique des organisations (rôle, validation, juridiction, devise) n'est plus ici : il
 * vit dans les Réglages de chaque espace. Les données viennent de
 * `identity.listMyOrganizations` et de la supervision du cabinet.
 *
 * Qui voit cet écran : les opérateurs d'ALGORIA, un compte qui a une société ET une
 * comptabilité, ou qui a une invitation à lire. Les autres entrent directement dans leur espace.
 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { CIBLE_COQUE } from "@/capabilities/coque";
import { useEffect } from "react";

import { CadreArrivee } from "@/components/malica/cadre-arrivee";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { InvitationsPourMoi } from "@/components/malica/InvitationsPourMoi";
import { LienMonEspaceParti } from "@/components/malica/mon-espace-parti";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { useMesEspaces } from "@/hooks/use-mes-espaces";
import { useI18n } from "@/i18n";
import { nomPourSaluer } from "@/lib/nom-de-la-personne";
import { compterLesMandatsActifs } from "@/lib/portefeuille-actif";
import { office } from "@/verticals/malica-office/composition";

export const Route = createFileRoute("/_authenticated/office")({
  staticData: { titre: "espaces.vos" },
  head: () => ({
    meta: [
      {
        name: "description",
        content: "Vos espaces Malica Office : votre société, votre comptabilité.",
      },
      { property: "og:title", content: "Vos espaces — Malica Office" },
      {
        property: "og:description",
        content: "Votre société, votre comptabilité.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OfficeHome,
});

function OfficeHome() {
  const { t } = useI18n();
  const navigate = useNavigate();

  /*
   * La tour s'ouvre d'ici, et d'ici seulement (décision du dirigeant, 5
   * novembre 2026) : une carte aux seuls opérateurs d'ALGORIA. Un opérateur
   * n'est donc jamais renvoyé d'office vers son seul espace. La même lecture
   * décide du retour « Vos espaces » dans l'espace PME (`useMesEspaces`).
   */
  const { organisations: orgsQuery, plateforme, pmeOrgs, cabinetOrgs, operateur } = useMesEspaces();

  // Les dossiers de chacune de ses comptabilités : la carte de l'une ne compte pas ceux de l'autre.
  const clientsDesCabinets = useQueries({
    queries: cabinetOrgs.map((o) => ({
      queryKey: ["cab-clients", o.id],
      queryFn: () => office().supervision.listClients(o.id),
    })),
  });

  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 5 * 60_000,
  });

  // Les invitations adressées à la personne : un compte neuf qui en a une la lit ici.
  const invitations = useQuery({
    queryKey: ["invitations-pour-moi"],
    queryFn: () => office().collab.invitationsPourMoi(),
    retry: false,
  });

  // Un seul espace disponible : on y entre directement, sans écran intermédiaire.
  useEffect(() => {
    // Dans la coque, il n'y a qu'un espace : celui du dirigeant. Le cabinet
    // reste sur le web, quel que soit le compte.
    if (CIBLE_COQUE) {
      void navigate({ to: "/pme", replace: true });
      return;
    }
    // Une lecture en échec n'est pas une liste vide : on ne décide que sur ce qui a été lu.
    if (!orgsQuery.isSuccess || plateforme.isPending || operateur) return;
    /*
     * Un compte neuf, sans société ni invitation, entre directement dans la création de
     * sa société (le dirigeant, 22 novembre 2026 : « l'invitation de la comptabilité dès le
     * premier écran ») : c'est là que se donne l'e-mail de sa comptabilité. Celui qui a reçu
     * une invitation reste ici pour la lire.
     */
    /*
     * Pilote, 23 novembre 2026 : la société venait d'être créée, l'écran revenait à la
     * création. La liste en cache (vide) répondait avant la relecture ; un second envoi
     * se heurtait alors à « une seule société ». On ne renvoie à la création que sur
     * une liste relue, jamais sur une liste en cache en train de se relire.
     */
    if (orgsQuery.isFetching || invitations.isFetching) return;
    if (!invitations.isSuccess) return;
    if (pmeOrgs.length === 0 && cabinetOrgs.length === 0 && invitations.data.length === 0) {
      void navigate({ to: "/onboarding", replace: true });
      return;
    }
    /*
     * Recette D du 3 décembre 2026 (D-05) : la dirigeante d'une société, invitée comme
     * collaboratrice d'un cabinet, était renvoyée dans sa société sans jamais voir l'invitation.
     * Une invitation reçue garde la personne ici, où elle se lit et se rejoint.
     */
    if (invitations.data.length > 0) return;
    if (pmeOrgs.length > 0 && cabinetOrgs.length === 0) void navigate({ to: "/pme" });
    if (cabinetOrgs.length > 0 && pmeOrgs.length === 0) void navigate({ to: "/cabinet" });
  }, [
    orgsQuery.isSuccess,
    orgsQuery.isFetching,
    plateforme.isPending,
    operateur,
    pmeOrgs.length,
    cabinetOrgs.length,
    invitations.isSuccess,
    invitations.isFetching,
    invitations.data,
    navigate,
  ]);

  const prenom = nomPourSaluer(profil.data);
  const lesEspacesSontLus = orgsQuery.data !== undefined;

  return (
    <CadreArrivee panneau={false}>
      <div className="arv-espaces">
        <h1>{prenom ? t("espaces.bonjour", { prenom }) : t("espaces.bonjour.seul")}</h1>

        {/* Une invitation reçue se lit et se rejoint ici (D-05). */}
        <div className="arv-espaces-avis">
          <InvitationsPourMoi />
        </div>

        <LectureEnEchec
          lectures={[orgsQuery, plateforme, ...clientsDesCabinets]}
          ou="routes/_authenticated/office"
          surface="societe"
        />

        <div className="arv-espaces-cartes">
          {/* Trois espaces, pas un de plus (le dirigeant, 6 décembre 2026) : la société, la
              comptabilité, et la tour aux seuls opérateurs. Chaque carte entière est le bouton ;
              l'espace qui n'existe pas encore se crée depuis sa carte. Une personne de plusieurs
              comptabilités a une carte par comptabilité, à son nom : chacune mène à la sienne. */}
          {lesEspacesSontLus ? (
            <Link
              to={pmeOrgs.length > 0 ? "/pme" : "/onboarding"}
              className="arv-carte"
              data-genre={pmeOrgs.length > 0 ? undefined : "creer"}
              data-espace="pme"
            >
              <span className="arv-carte-icone">
                <IconeSociete />
              </span>
              <span className="arv-carte-nom">
                <b>{t("espaces.societe")}</b>
                <span>
                  {pmeOrgs.length > 0
                    ? t("espaces.societes", { count: pmeOrgs.length })
                    : t("espaces.pasEncore")}
                </span>
              </span>
              <span className="arv-carte-fin">
                {pmeOrgs.length > 0 ? (
                  <>
                    <Initiales noms={pmeOrgs.map((o) => o.name)} />
                    <Chevron />
                    <FlecheRonde />
                  </>
                ) : (
                  <Creer />
                )}
              </span>
            </Link>
          ) : null}

          {cabinetOrgs.map((o, i) => {
            const clients = clientsDesCabinets[i]?.data;
            const seule = cabinetOrgs.length === 1;
            return (
              <Link
                key={o.id}
                to="/cabinet"
                search={seule ? {} : { societe: o.id }}
                className="arv-carte"
                data-espace="cabinet"
              >
                <span className="arv-carte-icone">
                  <IconeComptabilite />
                </span>
                <span className="arv-carte-nom">
                  <b>{seule ? t("espaces.comptabilite") : o.name}</b>
                  {/* Des dossiers qui ne sont pas lus ne se comptent pas « 0 ». */}
                  <span>
                    {clients
                      ? t("espaces.dossiers", { count: compterLesMandatsActifs(clients) })
                      : null}
                  </span>
                </span>
                <span className="arv-carte-fin">
                  <Initiales noms={[o.name]} />
                  <Chevron />
                  <FlecheRonde />
                </span>
              </Link>
            );
          })}
          {lesEspacesSontLus && cabinetOrgs.length === 0 ? (
            <Link
              to="/onboarding"
              search={{ nature: "cabinet" }}
              className="arv-carte"
              data-genre="creer"
              data-espace="cabinet"
            >
              <span className="arv-carte-icone">
                <IconeComptabilite />
              </span>
              <span className="arv-carte-nom">
                <b>{t("espaces.comptabilite")}</b>
                <span>{t("espaces.pasEncore")}</span>
              </span>
              <span className="arv-carte-fin">
                <Creer />
              </span>
            </Link>
          ) : null}

          {operateur ? (
            <Link to="/tour" className="arv-carte" data-genre="tour" data-espace="tour">
              <span className="arv-carte-icone">
                <IconeTour />
              </span>
              <span className="arv-carte-nom">
                <b>{t("espaces.tour")}</b>
                <span>{t("espaces.tour.sous")}</span>
              </span>
              <span className="arv-carte-fin">
                <Chevron />
                <FlecheRonde />
              </span>
            </Link>
          ) : null}
        </div>

        {/* Son Mon espace des sociétés quittées : il part avec le compte (lot 4). */}
        <LienMonEspaceParti className="arv-lien" />

        <span className="arv-espace" />
        <p className="arv-pied">
          <SeDeconnecter className="arv-lien" data-discret />
        </p>
      </div>
    </CadreArrivee>
  );
}

/** Les initiales des deux premières organisations : « Algoria Factory » → AF. */
function Initiales({ noms }: { noms: readonly string[] }) {
  return (
    <span className="arv-initiales" aria-hidden>
      {noms.slice(0, 2).map((nom, i) => (
        <span key={i}>
          {nom
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((mot) => mot.charAt(0).toLocaleUpperCase())
            .join("")}
        </span>
      ))}
    </span>
  );
}

function Creer() {
  const { t } = useI18n();
  return (
    <span className="arv-creer">
      <svg viewBox="0 0 24 24" aria-hidden>
        <path
          d="M12 5v14M5 12h14"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
      {t("espaces.creer")}
    </span>
  );
}

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        d="M9 5.5l6.5 6.5L9 18.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** La flèche ronde des cartes du poste de bureau (le chevron du téléphone s'efface). */
function FlecheRonde() {
  return (
    <span className="arv-fleche-ronde" aria-hidden>
      <svg viewBox="0 0 24 24">
        <path
          d="M5 12h14M13 6l6 6-6 6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function IconeSociete() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 9.5L4.5 4h15L21 9.5" />
      <path d="M3 9.5a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0" />
      <path d="M5 12.5V20h14v-7.5" />
      <path d="M10 20v-4.5h4V20" />
    </svg>
  );
}

function IconeComptabilite() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="5" y="3" width="14" height="18" rx="2.5" />
      <path d="M8.5 7.5h7" />
      <path d="M8.5 12h1M11.5 12h1M14.5 12h1M8.5 15.5h1M11.5 15.5h1M14.5 15.5h1" />
    </svg>
  );
}

function IconeTour() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7 4h10l-1.5 5h-7z" />
      <path d="M9.5 9L8 21M14.5 9L16 21M8.6 15h6.8" />
      <path d="M12 4V2" />
    </svg>
  );
}
