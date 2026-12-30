/**
 * La société — la bienvenue, puis la fiche que la carte fiscale a remplie.
 *
 *   — **Bienvenue** : un compte sans société. Un seul geste, photographier sa carte ; un lien pour
 *     qui ne l'a pas sous la main, un pour un fichier, un pour une comptabilité.
 *   — **C'est bien vous ?** : la raison sociale et le matricule lus, à corriger s'il le faut, et le
 *     téléphone. « Je n'ai pas ma carte » ouvre la même fiche, vide.
 *
 * La lecture propose, la personne confirme : rien n'est créé avant « C'est bien moi ».
 *
 * Les juridictions viennent du référentiel (R5, R8) : une option s'affiche parce qu'un pack est en
 * vigueur, jamais parce qu'un code l'a écrite. La devise n'est pas demandée : elle appartient au
 * pack de la juridiction, pour ne pas tenir une comptabilité dans une monnaie qui n'est pas la sienne.
 *
 * La société créée, la carte photographiée entre dans la bibliothèque, et l'accueil s'ouvre : l'offre,
 * la comptabilité et le téléphone se proposent là où ils servent. Une comptabilité créée entre dans
 * son espace, ou revient à l'invitation qui l'attendait.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { files, FichierNonPdf, type PickedFile } from "@/capabilities/files";
import { LigneDeLAdresse } from "@/components/malica/adresse-du-compte";
import { CadreArrivee, PortraitDeMalica } from "@/components/malica/cadre-arrivee";
import { ChampDuMatricule } from "@/components/malica/champ-du-matricule";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { ChampDuTelephone, type SaisieDuTelephone } from "@/components/malica/champ-du-telephone";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { useArriveeVue } from "@/hooks/use-arrivee-vue";
import { usePriseDeVue } from "@/hooks/use-prise-de-vue";
import { useI18n } from "@/i18n";
import { ouvrirLaSociete } from "@/lib/active-org";
import { deposerUnPapier, TYPE_DE_LA_CARTE } from "@/lib/deposer-un-papier";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { noterAuJournal } from "@/lib/journal-atelier";
import { RAISON_LONGUE } from "@/lib/lecture";
import { nomPourSaluer } from "@/lib/nom-de-la-personne";
import { nomDuPays } from "@/lib/nom-du-pays";
import { visibiliteALaCapture } from "@/lib/visibilite-a-la-capture";
import { office } from "@/verticals/malica-office/composition";
import { codeDeLecture } from "@malica/socle/issue-de-lecture";
import type { TelephoneExamine } from "@malica/socle/ports/repositories";

const OU = "routes/_authenticated/onboarding";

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
  // `nature` : une comptabilité, depuis « Je suis comptable », une invitation à tenir celle d'une
  // société, ou le site. `suite` : la comptabilité créée revient à l'invitation qui l'attendait (seule suite admise).
  validateSearch: (
    search: Record<string, unknown>,
  ): { nature?: "cabinet"; suite?: "/invitation" } => ({
    ...(search["nature"] === "cabinet" ? { nature: "cabinet" as const } : {}),
    ...(search["suite"] === "/invitation" ? { suite: "/invitation" as const } : {}),
  }),
  component: Onboarding,
});

/** Ce que la carte a dit, et la carte elle-même, à ranger une fois la société créée. */
interface CarteLue {
  nom: string;
  matricule: string;
  papier: () => Promise<PickedFile | null>;
}

function Onboarding() {
  const navigate = useNavigate();
  const { nature } = Route.useSearch();
  const orgs = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => office().identity.listMyOrganizations(),
  });
  const juridictions = useJuridictions();
  // `null` : la bienvenue. Sinon la fiche, remplie par la carte ou vide.
  const [fiche, setFiche] = useState<{ carte: CarteLue | null; jurisdiction: string } | null>(null);

  if (orgs.isPending) return <CadreArrivee>{null}</CadreArrivee>;
  // Sans la liste, rien ne dit si c'est un compte neuf : la fiche ne s'ouvre pas à sa place.
  if (orgs.data === undefined)
    return (
      <CadreArrivee>
        <LectureEnEchec lectures={[orgs]} ou={OU} surface="societe" />
        <span className="arv-espace" />
        <SeDeconnecter className="arv-bouton" data-genre="second" />
      </CadreArrivee>
    );
  // Qui a déjà une organisation en ajoute une : la fiche, sans bienvenue.
  const premiere = orgs.data.length === 0;
  if (premiere && nature !== "cabinet" && !fiche)
    return (
      <Bienvenue
        lecture={juridictions}
        onFiche={(carte, jurisdiction) => setFiche({ carte, jurisdiction })}
      />
    );
  return (
    <VotreSociete
      key={nature ?? "pme"}
      juridictions={juridictions}
      carte={fiche?.carte ?? null}
      jurisdictionChoisie={fiche?.jurisdiction ?? ""}
      retour={() => {
        if (!premiere) void navigate({ to: "/office" });
        else if (nature === "cabinet") void navigate({ to: "/onboarding", search: {} });
        else setFiche(null);
      }}
    />
  );
}

type LectureDesJuridictions = ReturnType<typeof useJuridictions>;

/** Les juridictions en vigueur : une option s'affiche parce qu'un pack l'est, jamais par le code. */
function useJuridictions() {
  return useQuery({
    queryKey: ["juridictions"],
    queryFn: () => office().referential.juridictions(),
  });
}

/** Le menu des juridictions, seulement quand il y a un choix à faire. */
function ChoixDeLaJuridiction({
  juridictions,
  valeur,
  onChange,
}: {
  juridictions: readonly { jurisdiction: string; currency: string }[];
  valeur: string;
  onChange: (jurisdiction: string) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <label className="arv-champ">
      {t("onboarding.jurisdiction")}
      <select value={valeur} onChange={(e) => onChange(e.target.value)} required>
        <option value="" disabled>
          {t("onboarding.jurisdiction.choose")}
        </option>
        {juridictions.map((j) => (
          <option key={j.jurisdiction} value={j.jurisdiction}>
            {t("arrivee.societe.juridiction", {
              pays: nomDuPays(j.jurisdiction, locale),
              devise: j.currency,
            })}
          </option>
        ))}
      </select>
    </label>
  );
}

function Bienvenue({
  lecture: lues,
  onFiche,
}: {
  lecture: LectureDesJuridictions;
  onFiche: (carte: CarteLue | null, jurisdiction: string) => void;
}) {
  const { t } = useI18n();
  const juridictions = lues.data ?? [];
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 5 * 60_000,
  });
  const prenom = nomPourSaluer(profil.data);
  const [choix, setChoix] = useState("");
  const jurisdiction = choix || (juridictions.length === 1 ? juridictions[0]!.jurisdiction : "");
  const [erreur, setErreur] = useState<string | null>(null);

  const lecture = useMutation({
    mutationFn: async (carte: { image: Blob; papier: CarteLue["papier"] }) => {
      const { carte: lue } = await office().malica.lireCarte({
        jurisdiction,
        fichier: carte.image,
      });
      return {
        nom: lue.raison_sociale ?? "",
        matricule: lue.matricule_fiscal ?? "",
        papier: carte.papier,
      };
    },
    onMutate: () => setErreur(null),
    onSuccess: (lue) => {
      if (lue.nom || lue.matricule) onFiche(lue, jurisdiction);
      else setErreur(t(RAISON_LONGUE["lecture.illisible"]));
    },
    onError: (e: unknown) => {
      // La lecture parle en codes : la même phrase que pour une pièce.
      const code = e instanceof Error ? codeDeLecture(e.message) : null;
      setErreur(code ? t(RAISON_LONGUE[code]) : texteDeLErreur(e, OU, t("common.error")));
    },
  });
  const importer = useMutation({
    // Une carte se lit sur une face : un seul fichier.
    mutationFn: async (moyen: "photo" | "fichier") =>
      (await files.choisir(moyen, false))[0] ?? null,
    onMutate: () => setErreur(null),
    onSuccess: (pris) => {
      if (pris) lecture.mutate({ image: pris.blob, papier: () => Promise.resolve(pris) });
    },
    onError: (e: unknown) =>
      setErreur(
        e instanceof FichierNonPdf
          ? t("pme.file.pasUnPdf", { noms: e.noms.join(", ") })
          : texteDeLErreur(e, OU, t("common.error")),
      ),
  });
  const prise = usePriseDeVue({
    pagesMax: 1,
    surPages: (pages, dejaCadree) => {
      const image = pages[0];
      // L'œil lit l'image ; la bibliothèque garde un PDF, comme pour toute pièce photographiée.
      if (image)
        lecture.mutate({
          image,
          papier: () => files.scanPages([image], { dejaCadree }, "carte"),
        });
    },
    surRepli: () => importer.mutate("photo"),
  });
  const sansJuridiction = jurisdiction === "";
  const occupe = lecture.isPending || importer.isPending;

  return (
    <CadreArrivee>
      <span className="arv-espace" />
      <PortraitDeMalica />
      <h1 className="arv-centre">
        {prenom ? t("arrivee.bienvenue.titre", { prenom }) : t("arrivee.bienvenue.titre.seul")}
      </h1>
      <p className="arv-sous arv-centre" role="status">
        {t(lecture.isPending ? "arrivee.bienvenue.lecture" : "arrivee.bienvenue.sous")}
      </p>
      {/* Sans elles, la carte ne se lit pas : on dit pourquoi les gestes attendent. */}
      <LectureEnEchec lectures={[lues]} ou={OU} surface="societe" />
      {juridictions.length > 1 ? (
        <ChoixDeLaJuridiction
          juridictions={juridictions}
          valeur={jurisdiction}
          onChange={setChoix}
        />
      ) : null}
      {erreur ? (
        <p role="alert" className="arv-msg" data-ton="erreur">
          {erreur}
        </p>
      ) : null}
      <span className="arv-espace" />
      <button
        type="button"
        className="arv-bouton"
        disabled={occupe || sansJuridiction}
        aria-busy={occupe || undefined}
        onClick={prise.photographier}
      >
        {occupe ? t("auth.pending") : t("arrivee.bienvenue.photographier")}
      </button>
      <button
        type="button"
        className="arv-bouton"
        data-genre="second"
        disabled={occupe}
        onClick={() => onFiche(null, jurisdiction)}
      >
        {t("arrivee.bienvenue.sansCarte")}
      </button>
      <p className="arv-pied">
        <button
          type="button"
          className="arv-lien"
          disabled={occupe || sansJuridiction}
          onClick={() => importer.mutate("fichier")}
        >
          {t("arrivee.bienvenue.importer")}
        </button>
        {" · "}
        <Link to="/onboarding" search={{ nature: "cabinet" }} className="arv-lien">
          {t("arrivee.bienvenue.comptable")}
        </Link>
      </p>
      {/* Un compte sans société n'a pas d'autre écran : on doit pouvoir partir d'ici (A-03).
          Tant que l'adresse se corrige, « Modifier » porte aussi la sortie. */}
      <LigneDeLAdresse
        dire={(adresse) => (
          <p className="arv-pied">
            {t("arrivee.bienvenue.compte")} {adresse}
          </p>
        )}
      >
        <p className="arv-pied">
          <SeDeconnecter className="arv-lien" data-discret />
        </p>
      </LigneDeLAdresse>
      {prise.ecran}
    </CadreArrivee>
  );
}

/** La société ou la comptabilité, à confirmer ou à remplir. */
function VotreSociete({
  juridictions,
  carte,
  jurisdictionChoisie,
  retour,
}: {
  juridictions: LectureDesJuridictions;
  carte: CarteLue | null;
  jurisdictionChoisie: string;
  retour: () => void;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const arrivee = useArriveeVue();
  const { nature, suite } = Route.useSearch();
  const kind = nature ?? "pme";
  const [name, setName] = useState(carte?.nom ?? "");
  const [legalId, setLegalId] = useState(carte?.matricule ?? "");
  const [identifiantUnique, setIdentifiantUnique] = useState("");
  const [jurisdiction, setJurisdiction] = useState(jurisdictionChoisie);
  const [telephone, setTelephone] = useState<SaisieDuTelephone>({ pays: "", saisie: "" });
  const [examenDuTelephone, setExamenDuTelephone] = useState<TelephoneExamine | null>(null);
  const [essaye, setEssaye] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        // La société créée est celle de l'en-tête ; elle vient d'être confirmée ici, l'ancienne
        // vérification n'a plus lieu d'être.
        ouvrirLaSociete(tenantId);
        arrivee.marquerVue();
        if (carte) void ranger(carte, tenantId);
        await navigate({ to: "/pme" });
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

  return (
    <CadreArrivee retour={retour}>
      <form onSubmit={onSubmit} className="arv-colonne">
        <h1>
          {t(
            carte
              ? "arrivee.societe.lue"
              : kind === "cabinet"
                ? "arrivee.compta.titre"
                : "arrivee.societe.titre",
          )}
        </h1>
        {carte ? <p className="arv-sous">{t("arrivee.societe.lue.sous")}</p> : null}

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
          {carte ? null : <span className="arv-aide">{t("pme.bienvenue.matricule.aide")}</span>}
        </label>

        {/* La carte confirmée tient en trois champs ; l'identifiant du registre se tape sans elle. */}
        {carte ? null : (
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
        )}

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
          <ChoixDeLaJuridiction
            juridictions={juridictions.data ?? []}
            valeur={choisie}
            onChange={setJurisdiction}
          />
        )}

        {error ? (
          <p role="alert" className="arv-msg" data-ton="erreur">
            {error}
          </p>
        ) : null}

        <span className="arv-espace" />

        <button type="submit" disabled={pending} className="arv-bouton">
          {pending
            ? t("auth.pending")
            : t(carte ? "arrivee.societe.confirmer" : "arrivee.continuer")}
        </button>
        {/* La flèche ramène à la bienvenue, qui a sa sortie : elle ne se redit pas sous la carte lue. */}
        {carte ? null : (
          <p className="arv-pied">
            <SeDeconnecter className="arv-lien" data-discret />
          </p>
        )}
      </form>
    </CadreArrivee>
  );
}

/**
 * La carte qui a rempli la fiche entre dans la bibliothèque, par le chemin de toute pièce. La société
 * existe déjà : un rangement manqué se note, il ne retient personne à l'entrée.
 */
async function ranger(carte: CarteLue, tenantId: string): Promise<void> {
  try {
    const pris = await carte.papier();
    if (!pris) return;
    await deposerUnPapier(pris, {
      tenantId,
      entityId: null,
      vis: visibiliteALaCapture({ mandatActif: false }),
      documentKind: TYPE_DE_LA_CARTE,
    });
  } catch (e) {
    noterAuJournal(OU, e);
  }
}
