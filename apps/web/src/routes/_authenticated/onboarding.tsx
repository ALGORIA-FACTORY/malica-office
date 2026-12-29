/**
 * La société — la bienvenue, la reprise, puis la création de l'organisation (maquettes A3, A4
 * et B, 6 décembre 2026).
 *
 * Trois écrans, un seul endroit :
 *
 *   — **Bienvenue** (`?accueil=email|google`), juste après la création de l'accès : le compte
 *     existe, on le dit. L'adresse d'un accès créé par e-mail attend son lien de confirmation ;
 *     celle d'un compte Google est déjà prouvée.
 *   — **Reprise** : un compte sans société qui revient (une arrivée abandonnée). Les étapes
 *     faites et celle qui attend, « Reprendre », ou se déconnecter.
 *   — **Votre société** : société ou comptabilité, la raison sociale, le matricule fiscal ; la
 *     juridiction se dit, elle ne se choisit que s'il y en a plusieurs.
 *
 * Les juridictions proposées viennent du référentiel (R5, R8) : une option s'affiche parce
 * qu'un pack est en vigueur, jamais parce qu'un code l'a écrite. La devise n'est pas
 * demandée : elle appartient au pack de la juridiction, pour ne pas tenir une comptabilité
 * dans une monnaie qui n'est pas la sienne.
 *
 * La société créée, la vérification d'avant n'a plus lieu d'être : c'est ici que la personne a
 * tapé sa raison sociale et son matricule. L'arrivée est marquée vue, la société devient celle
 * de l'en-tête, et l'on passe à l'offre (`/pme/suite`). La comptabilité s'invite à l'étape 4.
 * Une comptabilité créée entre dans son espace par le choix des espaces.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ChampDuTelephone, type SaisieDuTelephone } from "@/components/malica/champ-du-telephone";
import { ChampDuMatricule } from "@/components/malica/champ-du-matricule";
import { CadreArrivee, ListeDesEtapes } from "@/components/malica/cadre-arrivee";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { useArriveeVue } from "@/hooks/use-arrivee-vue";
import { useI18n } from "@/i18n";
import { ouvrirLaSociete } from "@/lib/active-org";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { nomPourSaluer } from "@/lib/nom-de-la-personne";
import { nomDuPays } from "@/lib/nom-du-pays";
import { office } from "@/verticals/malica-office/composition";
import type { OrgKind, TelephoneExamine } from "@malica/socle/ports/repositories";

type Accueil = "email" | "google";

export const Route = createFileRoute("/_authenticated/onboarding")({
  staticData: { titre: "arrivee.societe.titre" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Créez votre société ou votre comptabilité dans Malica Office : raison sociale et matricule fiscal.",
      },
      { property: "og:title", content: "Votre société — Malica Office" },
      {
        property: "og:description",
        content: "Raison sociale et matricule fiscal de votre organisation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  // Depuis une invitation à tenir la comptabilité d'une société, ou « Créer ma comptabilité »
  // sur le site, l'écran s'ouvre déjà sur « comptabilité ». `accueil` : l'accès vient d'être créé.
  // `suite` : la comptabilité créée revient à l'invitation qui l'attendait (seule suite admise).
  validateSearch: (
    search: Record<string, unknown>,
  ): { nature?: "cabinet"; accueil?: Accueil; suite?: "/invitation" } => ({
    ...(search["nature"] === "cabinet" ? { nature: "cabinet" as const } : {}),
    ...(search["suite"] === "/invitation" ? { suite: "/invitation" as const } : {}),
    ...(search["accueil"] === "email" || search["accueil"] === "google"
      ? { accueil: search["accueil"] }
      : {}),
  }),
  component: Onboarding,
});

/** L'écran, pour le journal des pannes. */
const OU = "routes/_authenticated/onboarding";

function Onboarding() {
  const navigate = useNavigate();
  const { accueil } = Route.useSearch();
  // L'écran d'avant le formulaire est passé : « Continuer » ou « Reprendre ».
  const [introPassee, setIntroPassee] = useState(false);
  const orgs = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => office().identity.listMyOrganizations(),
  });

  // Un compte qui a déjà une organisation vient en ajouter une : ni bienvenue ni reprise.
  const intro: "bienvenue" | "reprise" | null = introPassee
    ? null
    : accueil
      ? "bienvenue"
      : orgs.data?.length === 0
        ? "reprise"
        : null;

  if (!accueil && orgs.isPending) return <CadreArrivee>{null}</CadreArrivee>;
  // Sans la liste, rien ne dit si c'est un compte neuf : le formulaire ne s'ouvre pas à sa place.
  if (!accueil && orgs.data === undefined)
    return (
      <CadreArrivee>
        <LectureEnEchec lectures={[orgs]} ou={OU} surface="societe" />
        <span className="arv-espace" />
        <SeDeconnecter className="arv-bouton" data-genre="second" />
      </CadreArrivee>
    );
  if (intro === "bienvenue")
    return <Bienvenue via={accueil!} onContinuer={() => setIntroPassee(true)} />;
  if (intro === "reprise") return <Reprise onReprendre={() => setIntroPassee(true)} />;
  return (
    <VotreSociete
      retour={() => (introPassee ? setIntroPassee(false) : void navigate({ to: "/office" }))}
    />
  );
}

/** Le prénom pour saluer, s'il a été donné ; sinon le salut nu. */
function usePrenom(): string | null {
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 5 * 60_000,
  });
  return nomPourSaluer(profil.data);
}

function IconeCourriel() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect
        x="3"
        y="5"
        width="18"
        height="14"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M3.5 6.5L12 13l8.5-6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function IconeGoogle() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden>
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.6 17.7 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"
      />
      <path
        fill="#FBBC05"
        d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"
      />
    </svg>
  );
}

/** A3 — le compte est créé, on le dit. */
function Bienvenue({ via, onContinuer }: { via: Accueil; onContinuer: () => void }) {
  const { t } = useI18n();
  const prenom = usePrenom();
  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  const adresse = useQuery({
    queryKey: ["adresse-confirmee"],
    queryFn: () => office().auth.adresseConfirmee(),
    retry: false,
    enabled: via === "email",
  });
  return (
    <CadreArrivee etape="acces">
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
      <h1 className="arv-centre">
        {prenom ? t("arrivee.bienvenue.titre", { prenom }) : t("arrivee.bienvenue.titre.seul")}
      </h1>
      <p className="arv-sous arv-centre">{t("arrivee.bienvenue.cree")}</p>
      {via === "google" && compte.data ? (
        <span className="arv-etiquette">
          <IconeGoogle />
          {compte.data.email}
        </span>
      ) : null}
      {via === "email" && adresse.data === false ? (
        <span className="arv-etiquette" role="status">
          <IconeCourriel />
          {t("arrivee.bienvenue.lien")}
        </span>
      ) : null}
      <span className="arv-espace" />
      <button type="button" className="arv-bouton" onClick={onContinuer}>
        {t("arrivee.continuer")}
      </button>
    </CadreArrivee>
  );
}

/** A4 — un compte sans société revient : on reprend où il était. */
function Reprise({ onReprendre }: { onReprendre: () => void }) {
  const { t } = useI18n();
  const prenom = usePrenom();
  return (
    <CadreArrivee>
      <h1>{prenom ? t("arrivee.reprise.titre", { prenom }) : t("arrivee.reprise.titre.seul")}</h1>
      <p className="arv-sous">{t("arrivee.reprise.sous")}</p>
      <ListeDesEtapes courante="societe" className="arv-liste" />
      <span className="arv-espace" />
      <button type="button" className="arv-bouton" onClick={onReprendre}>
        {t("arrivee.reprise.reprendre")}
      </button>
      {/* Un compte sans société n'a pas d'autre écran : il doit pouvoir partir d'ici (A-03). */}
      <SeDeconnecter className="arv-bouton" data-genre="second" />
    </CadreArrivee>
  );
}

/** B — la société (ou la comptabilité) : raison sociale, matricule fiscal. */
function VotreSociete({ retour }: { retour: () => void }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const arrivee = useArriveeVue();
  const { nature, suite } = Route.useSearch();
  const [kind, setKind] = useState<OrgKind>(nature ?? "pme");
  const [name, setName] = useState("");
  const [legalId, setLegalId] = useState("");
  const [identifiantUnique, setIdentifiantUnique] = useState("");
  const [jurisdiction, setJurisdiction] = useState("");
  const [telephone, setTelephone] = useState<SaisieDuTelephone>({ pays: "", saisie: "" });
  const [examenDuTelephone, setExamenDuTelephone] = useState<TelephoneExamine | null>(null);
  const [essaye, setEssaye] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Les juridictions viennent du référentiel : une option s'affiche parce qu'un
  // pack est en vigueur, jamais parce qu'un code l'a écrite.
  const juridictions = useQuery({
    queryKey: ["juridictions"],
    queryFn: () => office().referential.juridictions(),
  });

  // Une seule juridiction disponible : elle est choisie d'office. Ce n'est pas
  // un défaut en dur — c'est le référentiel qui n'en propose qu'une.
  const choisie =
    jurisdiction || (juridictions.data?.length === 1 ? juridictions.data[0]!.jurisdiction : "");
  const devise = juridictions.data?.find((j) => j.jurisdiction === choisie)?.currency ?? "";

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setEssaye(true);
    // Le téléphone est exigé : une saisie que la base a déjà refusée ne part pas, son erreur est
    // dite sous le champ. La porte le refuserait de toute façon.
    if (examenDuTelephone !== null && examenDuTelephone.raison !== null) return;
    setPending(true);
    setError(null);
    try {
      if (!choisie || !devise) throw new Error(t("onboarding.jurisdiction.required"));
      const tenantId = await office().identity.createOrganization({
        kind,
        name: name.trim(),
        legalId: legalId.trim() || null,
        jurisdiction: choisie,
        // La devise n'est pas demandée : elle appartient au pack de la
        // juridiction. Laisser l'utilisateur en choisir une autre reviendrait à
        // tenir une comptabilité tunisienne en euros.
        currency: devise,
        // Le mode reste « mandate », le défaut de la base : sans comptabilité engagée la
        // société tient seule ses livres (`app.livres_tenus_par_le_cabinet`), et la
        // comptabilité invitée à l'étape 4 les tient dès que le mandat est actif.
        validationMode: "mandate",
        adresse: null,
        // Facultatif et jamais bloquant : la porte avertit, l'inscription continue.
        identifiantUnique: identifiantUnique.trim() || null,
        telephone,
      });
      await queryClient.invalidateQueries();
      if (kind === "pme") {
        // La société créée est celle de l'en-tête ; elle a été confirmée ici, l'ancienne
        // vérification n'a plus lieu d'être : on passe à l'offre.
        ouvrirLaSociete(tenantId);
        arrivee.marquerVue();
        await navigate({ to: "/pme/suite", search: { etape: "forfait" } });
      } else {
        // Venue d'une invitation à tenir une comptabilité : elle y revient pour accepter le mandat.
        await navigate({ to: suite ?? "/office" });
      }
    } catch (err) {
      setError(texteDeLErreur(err, OU, t("onboarding.error")));
    } finally {
      setPending(false);
    }
  }

  const titre = t("arrivee.societe.titre");
  return (
    <CadreArrivee titre={titre} retour={retour} etape="societe">
      <form onSubmit={onSubmit} className="arv-colonne">
        <h1 className="arv-titre-pc">{titre}</h1>
        <div className="arv-segment" role="radiogroup" aria-label={t("onboarding.kind")}>
          {(["pme", "cabinet"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
            >
              {k === "pme" ? t("arrivee.societe.pme") : t("arrivee.societe.cabinet")}
            </button>
          ))}
        </div>

        <label className="arv-champ">
          {t("onboarding.name")}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoComplete="organization"
          />
        </label>

        <label className="arv-champ">
          {t("pme.recu.matricule")}
          <ChampDuMatricule
            jurisdiction={choisie}
            value={legalId}
            onChange={setLegalId}
            data-matricule
          />
          <span className="arv-aide">{t("pme.bienvenue.matricule.aide")}</span>
        </label>

        <label className="arv-champ">
          {t("onboarding.identifiantUnique")}
          <input
            value={identifiantUnique}
            // Collé et en majuscule, comme le matricule : « 1958330 v » s'écrit « 1958330V »
            // (ni espace ni séparateur, la lettre en majuscule même tapée en minuscule).
            onChange={(e) =>
              setIdentifiantUnique(e.target.value.replace(/[^\p{L}\p{Nd}]/gu, "").toUpperCase())
            }
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            dir="ltr"
            data-identifiant-unique
          />
          <span className="arv-aide">{t("onboarding.identifiantUnique.aide")}</span>
        </label>

        <ChampDuTelephone
          juridiction={choisie}
          value={telephone}
          onChange={setTelephone}
          onExamen={setExamenDuTelephone}
          montrerErreur={essaye}
        />

        {/*
         * Une seule juridiction en vigueur : elle est déjà choisie (voir `choisie`). Un menu à
         * une seule option ne demande rien ; on la dit, en une pastille. Plusieurs juridictions :
         * le menu revient.
         */}
        <LectureEnEchec lectures={[juridictions]} ou={OU} surface="societe" />
        {juridictions.isError && !juridictions.data ? null : juridictions.data?.length === 1 ? (
          <span className="arv-puce" data-juridiction-unique>
            {t("arrivee.societe.juridiction", {
              pays: nomDuPays(juridictions.data[0]!.jurisdiction, locale),
              devise: juridictions.data[0]!.currency,
            })}
          </span>
        ) : (
          <label className="arv-champ">
            {t("onboarding.jurisdiction")}
            <select
              value={choisie}
              onChange={(e) => setJurisdiction(e.target.value)}
              required
              disabled={juridictions.isPending}
            >
              <option value="" disabled>
                {t("onboarding.jurisdiction.choose")}
              </option>
              {(juridictions.data ?? []).map((j) => (
                <option key={j.jurisdiction} value={j.jurisdiction}>
                  {t("arrivee.societe.juridiction", {
                    pays: nomDuPays(j.jurisdiction, locale),
                    devise: j.currency,
                  })}
                </option>
              ))}
            </select>
          </label>
        )}

        {error ? (
          <p role="alert" className="arv-msg" data-ton="erreur">
            {error}
          </p>
        ) : null}

        <span className="arv-espace" />

        <button type="submit" disabled={pending} className="arv-bouton">
          {pending ? t("auth.pending") : t("arrivee.continuer")}
        </button>
        {/* Un compte sans société n'a pas d'autre écran : il doit pouvoir partir d'ici (A-03). */}
        <p className="arv-pied">
          <SeDeconnecter className="arv-lien" data-discret />
        </p>
      </form>
    </CadreArrivee>
  );
}
