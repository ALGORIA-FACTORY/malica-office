/**
 * Inviter quelqu'un dans son dossier — UN seul geste, depuis le 19 octobre 2026.
 *
 * ================================================================= POURQUOI
 *
 * L'écran des réglages portait TROIS invitations pour la même chose : « Qui
 * entre dans ce dossier » (dirigeant ou collaborateur), « Inviter un siège »
 * sous chaque société, et « Inviter un propriétaire ». Relevé sur l'appareil :
 * trois champs d'adresse, deux vocabulaires (« dirigeant », « propriétaire »),
 * et des chemins qui ne disaient pas la même chose sur le prix.
 *
 * Il n'en reste qu'un, dans les mots des trois rôles décidés le 19 octobre :
 *
 *   `proprietaire` — dirige la société avec le propriétaire principal, sur une
 *                    place payée, sans toucher l'abonnement ;
 *   `utilisateur`  — le quotidien, sur une place.
 *
 * Les deux passent par la porte qui compte les places et ne s'ouvre qu'au
 * propriétaire principal (`proprietaire_inviter`, `siege_inviter`) : la base
 * refuse la place de trop, l'écran montre le refus.
 *
 * ======================================================= PAS DE MOT DE PASSE
 *
 * On n'ouvre pas un compte pour quelqu'un d'autre. L'invitation nomme une
 * ADRESSE ; la personne crée son compte elle-même, et l'invitation
 * l'attend dans son portail. Son mot de passe ne passe par personne.
 *
 * ============================================ LE RÔLE SE CHOISIT EN LE LISANT
 *
 * Maquette validée du 2 novembre 2026 : chaque rôle est une carte qui dit ce
 * qu'il permet, et le prix d'une place (web et PWA seulement) est lu dans la
 * grille (`usePrixEnPlus`). Un propriétaire occupe une place au même prix
 * qu'un utilisateur : c'est un rôle donné par le propriétaire principal.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useImperativeHandle, useRef, useState, type Ref } from "react";

import { AdresseAProuver } from "@/components/malica/adresse-du-compte";
import { useAdresseDuCompte } from "@/hooks/use-adresse-du-compte";
import { COMMERCE } from "@/capabilities/coque";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { LienDInvitation } from "@/components/malica/lien-d-invitation";
import { usePme } from "@/components/malica/pme-context";
import { usePrix } from "@/hooks/use-decimales";
import { usePrixEnPlus } from "@/hooks/use-prix-en-plus";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { Invitation, InvitationEnvoyee } from "@malica/socle/ports/repositories";

const OU = "components/malica/inviter-dans-mon-dossier";

type Role = "utilisateur" | "proprietaire";

/*
 * Les clés de nom gardent leur nom d'origine (`dirigeant`, `collaborateur`) ;
 * leurs textes disent les rôles du 19 octobre — propriétaire, utilisateur.
 */
const ROLES: ReadonlyArray<{ role: Role; nom: MessageKey; droits: MessageKey[] }> = [
  {
    role: "utilisateur",
    nom: "pme.membres.role.collaborateur",
    droits: ["pme.inviter.utilisateur.droit1", "pme.inviter.utilisateur.droit2"],
  },
  {
    role: "proprietaire",
    nom: "pme.membres.role.dirigeant",
    droits: [
      "pme.inviter.proprietaire.droit1",
      "pme.inviter.proprietaire.droit2",
      "pme.inviter.proprietaire.droit3",
    ],
  },
];

/**
 * Ce que d'autres blocs de l'écran peuvent demander à l'invitation, sans en
 * ouvrir une seconde : « Transmettre le rôle de propriétaire principal », sans
 * autre propriétaire, y renvoie avec le rôle « Propriétaire » déjà choisi.
 */
export interface InvitationPilotable {
  inviterUnProprietaire(): void;
}

/**
 * Une invitation qui attend encore : ni acceptée, ni annulée, ni expirée. `revokedAt` peut manquer
 * d'un serveur plus ancien.
 */
function attend(i: Invitation & { revokedAt?: string | null }): boolean {
  return !i.acceptedAt && !i.revokedAt && Date.parse(i.expiresAt) > Date.now();
}

export function InviterDansMonDossier({
  occupes,
  ref,
}: {
  occupes: number | null;
  ref?: Ref<InvitationPilotable>;
}) {
  const { t } = useI18n();
  const pme = usePme();
  const qc = useQueryClient();
  const prix = usePrix();
  /*
   * LA SOCIÉTÉ QUI REÇOIT L'INVITATION, DITE (revue de #211, 3 novembre 2026).
   * Sans sélecteur dans l'en-tête, « le dossier ouvert » n'est plus visible :
   * avec plusieurs sociétés, la personne choisit la société à chaque
   * invitation, et rien ne part tant qu'elle ne l'a pas fait. Un siège
   * n'appartient qu'à une société.
   */
  const [choisie, setChoisie] = useState<string | null>(null);
  const cible = pme.dossiers.length > 1 ? choisie : pme.tenantId;
  const grille = usePrixEnPlus(cible ?? pme.tenantId);
  const adresseDuCompte = useAdresseDuCompte({ attendre: true }).data;
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("utilisateur");
  const [erreur, setErreur] = useState<string | null>(null);
  const [emise, setEmise] = useState<InvitationEnvoyee | null>(null);
  const [annulee, setAnnulee] = useState<string | null>(null);
  const carte = useRef<HTMLDivElement>(null);
  const adresse = useRef<HTMLInputElement>(null);

  // La transmission se fait dans la société ouverte : l'invitation la vise aussi.
  useImperativeHandle(
    ref,
    () => ({
      inviterUnProprietaire() {
        setRole("proprietaire");
        if (pme.dossiers.length > 1) setChoisie(pme.tenantId);
        carte.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
        adresse.current?.focus({ preventScroll: true });
      },
    }),
    [pme.dossiers.length, pme.tenantId],
  );

  const invitations = useQuery({
    queryKey: ["invitations-du-dossier", cible],
    queryFn: () => office().collab.invitations(cible!),
    enabled: cible !== null,
  });

  const inviter = useMutation({
    mutationFn: () =>
      role === "proprietaire"
        ? office().facturation.inviterProprietaire(email.trim(), cible!)
        : office().facturation.inviterSiege(email.trim(), cible!),
    onSuccess: async (r) => {
      setErreur(null);
      setAnnulee(null);
      setEmise(r);
      setEmail("");
      await qc.invalidateQueries({ queryKey: ["invitations-du-dossier", cible] });
      await qc.invalidateQueries({ queryKey: ["forfait-sieges"] });
      await qc.invalidateQueries({ queryKey: ["mon-forfait"] });
    },
    onError: (e: unknown) => {
      setEmise(null);
      setErreur(texteDeLErreur(e, OU, t("common.error")));
    },
  });

  const enAttente = (invitations.data ?? []).filter(attend);
  // Un prix à zéro veut dire « pas de place en plus dans cette offre » : on ne
  // l'annonce pas comme un tarif.
  const g = COMMERCE && grille.data && Number(grille.data.prix_siege_sup) > 0 ? grille.data : null;
  /*
   * Le coût n'est dit que s'il se lit entier : le prix d'une place dans la
   * grille ET le nombre de places occupées. Sinon, rien plutôt qu'un chiffre
   * deviné.
   */
  // Les places occupées sont celles de la licence du dossier ouvert : le coût
  // ne se dit que pour lui, jamais deviné pour une autre société.
  const cout =
    g && occupes !== null && cible === pme.tenantId
      ? occupes < g.sieges_inclus
        ? t("pme.inviter.cout.compris", {
            occupes: String(occupes),
            inclus: String(g.sieges_inclus),
            prix: prix(g.prix_siege_sup),
            devise: pme.currency,
          })
        : t("pme.inviter.cout.enPlus", { prix: prix(g.prix_siege_sup), devise: pme.currency })
      : null;

  return (
    <div className="card invite" ref={carte}>
      {pme.dossiers.length > 1 ? (
        <>
          <span className="lb" id="inviter-societe">
            {t("pme.inviter.titreSociete")}
          </span>
          <div role="radiogroup" aria-labelledby="inviter-societe" className="roles">
            {pme.dossiers.map((d) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={d.id === choisie}
                onClick={() => setChoisie(d.id)}
                className="role"
              >
                <span className="hd">
                  <i aria-hidden />
                  <b>{d.name}</b>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
      {/* L'explication de l'invitation et des rôles est dans le ⓘ d'« Utilisateurs ». */}
      <span className="lb" id="inviter-role">
        {t("pme.inviter.titreRole")}
      </span>
      <div role="radiogroup" aria-labelledby="inviter-role" className="roles">
        {ROLES.map((r) => (
          <button
            key={r.role}
            type="button"
            role="radio"
            aria-checked={r.role === role}
            onClick={() => setRole(r.role)}
            className="role"
          >
            <span className="hd">
              <i aria-hidden />
              <b>{t(r.nom)}</b>
              <small>
                {t(
                  COMMERCE && r.role === "proprietaire"
                    ? "pme.inviter.placeMemePrix"
                    : "pme.inviter.place",
                )}
              </small>
            </span>
            <ul>
              {r.droits.map((d) => (
                <li key={d}>{t(d)}</li>
              ))}
            </ul>
          </button>
        ))}
      </div>

      <label className="champ">
        <span className="lb">{t("pme.inviter.titreAdresse")}</span>
        <input
          ref={adresse}
          type="email"
          inputMode="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t("pme.membres.adresse")}
        />
      </label>

      {cout ? <p className="cout">{cout}</p> : null}
      <AdresseAProuver etat={adresseDuCompte} />
      <button
        type="button"
        className="btn"
        onClick={() => inviter.mutate()}
        disabled={
          inviter.isPending ||
          email.trim().length === 0 ||
          cible === null ||
          adresseDuCompte?.attendue
        }
      >
        {t("pme.inviter.envoyer")}
      </button>

      {/*
       * Ce qui s'est passé, dit tout de suite. Une invitation qui part sans
       * un mot laisse croire qu'on a mal cliqué, et on la renvoie trois fois.
       */}
      {erreur ? <p className="refus">{erreur}</p> : null}
      {/* « Envoyée » ne se dit que si le courriel est parti ; sinon, le lien se transmet. */}
      {emise?.courriel === "envoye" ? (
        <p className="ok" aria-live="polite">
          {t("pme.membres.envoyee", { email: emise.email })}
        </p>
      ) : emise ? (
        <>
          <p className="warn" aria-live="polite">
            {t("pme.inviterCompta.nonPartie", { email: emise.email })}
          </p>
          <LienDInvitation key={emise.jeton} emis={emise} className="btn btn-sec" />
        </>
      ) : null}

      <LectureEnEchec lectures={[invitations]} ou={OU} surface="societe" />
      {annulee ? (
        <p className="ok" role="status">
          {t("pme.inviter.annulee", { email: annulee })}
        </p>
      ) : null}
      {enAttente.length > 0 ? (
        <div className="attente">
          <span className="lb">{t("pme.inviter.enAttente")}</span>
          <ul>
            {enAttente.map((i) => (
              <InvitationEnAttente
                key={i.id}
                invitation={i}
                societe={pme.dossiers.find((d) => d.id === i.tenantId)?.name ?? pme.orgName}
                onAnnulee={() => {
                  setAnnulee(i.email);
                  return qc.invalidateQueries({ queryKey: ["invitations-du-dossier", cible] });
                }}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Une invitation qui attend, et son annulation en deux touches : la première nomme l'adresse et la
 * société, la seconde l'envoie. Qui peut annuler, c'est la base qui le dit ; son refus s'affiche.
 */
function InvitationEnAttente({
  invitation,
  societe,
  onAnnulee,
}: {
  invitation: Invitation;
  societe: string;
  onAnnulee: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [aConfirmer, setAConfirmer] = useState(false);
  const annuler = useMutation({
    mutationFn: () => office().identity.revoquerInvitation(invitation.id),
    onSuccess: onAnnulee,
    onError: () => setAConfirmer(false),
  });
  const demander = () => {
    annuler.reset();
    setAConfirmer(true);
  };
  return (
    <li className="flex-wrap">
      <span className="av" aria-hidden>
        {invitation.email.slice(0, 1).toUpperCase()}
      </span>
      <span className="ml">{invitation.email}</span>
      <span className="pill am">{t("pme.membres.attend")}</span>
      {aConfirmer ? (
        <>
          <p className="t-body w-full">
            {t("pme.inviter.annuler.confirmation", { email: invitation.email, societe })}
          </p>
          <button
            type="button"
            className="btn btn-sec btn-sup"
            disabled={annuler.isPending}
            onClick={() => annuler.mutate()}
          >
            {t("pme.inviter.annuler")}
          </button>
          <button
            type="button"
            className="btn btn-sec"
            disabled={annuler.isPending}
            onClick={() => setAConfirmer(false)}
          >
            {t("pme.inviter.garder")}
          </button>
        </>
      ) : (
        <button type="button" className="btn btn-sec btn-sup" onClick={demander}>
          {t("pme.inviter.annuler")}
        </button>
      )}
      {annuler.isError ? (
        <p className="refus w-full" role="alert">
          {texteDeLErreur(annuler.error, OU, t("common.error"))}
        </p>
      ) : null}
    </li>
  );
}
