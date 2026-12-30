/**
 * « Inviter ma comptabilité » (décision du 12 novembre 2026, 7.1 et 7.2,
 * règle A5), dans la carte de la société, Réglages › Sociétés.
 *
 * Deux choix, dans le même geste :
 *
 *   Externe — l'expert-comptable reçoit un e-mail (Brevo, si configuré) et un
 *             lien que le propriétaire peut copier ; il accepte avec SA
 *             comptabilité, et le mandat devient actif. La société garde sa
 *             licence. Absent quand un mandat est déjà actif.
 *   Interne — le comptable salarié, sur la place « Comptable interne »
 *             comprise dans l'offre (7.2). Absent quand la place est prise.
 *             Il reçoit le même e-mail et le même lien.
 *
 * Suivi : « invitation en attente depuis le … · Relancer · Copier le lien ». Le
 * jeton n'est jamais gardé en clair : le lien se copie à l'émission, et
 * « Relancer » en émet un neuf. L'écran n'annonce un envoi que si le serveur
 * confirme que l'e-mail est parti. Aucun prix : rien ici ne se vend, la coque le montre aussi.
 *
 * La base décide (propriétaire seul, place de trop, mandat déjà actif) ;
 * l'écran montre le refus.
 */
import type { LangueDInvitation, StatutCourriel } from "@malica/socle/ports/repositories";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AdresseAProuver } from "@/components/malica/adresse-du-compte";
import { useAdresseDuCompte } from "@/hooks/use-adresse-du-compte";
import { LANGUE_PROPOSEE, LangueDeLInvitation } from "@/components/malica/langue-de-l-invitation";
import { LienDInvitation, type LienEmis } from "@/components/malica/lien-d-invitation";
import { clePlaceComptable, usePlaceComptable } from "@/hooks/use-comptable-interne";
import {
  cleInvitation,
  useInvitationDeMaComptabilite,
} from "@/hooks/use-invitation-de-ma-comptabilite";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnLettres } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

type Choix = "externe" | "interne";

export function InviterMaComptabilite({
  tenantId,
  aUnMandat,
}: {
  tenantId: string;
  /** Un mandat externe est actif : on n'invite pas une seconde comptabilité. */
  aUnMandat: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const place = usePlaceComptable(tenantId).data;
  const derniere = useInvitationDeMaComptabilite(tenantId);
  const adresseDuCompte = useAdresseDuCompte({ attendre: true }).data;
  const [email, setEmail] = useState("");
  const [langue, setLangue] = useState(LANGUE_PROPOSEE);
  const [erreur, setErreur] = useState<string | null>(null);
  /** La dernière émission : son lien ne se relit pas, il se copie maintenant. */
  const [emise, setEmise] = useState<
    ({ email: string; courriel: StatutCourriel } & LienEmis) | null
  >(null);

  const interneLibre = place ? place.engagees < place.incluses : false;
  const choixOfferts: Choix[] = [
    ...(aUnMandat ? [] : (["externe"] as const)),
    ...(interneLibre ? (["interne"] as const) : []),
  ];
  const [choisi, setChoisi] = useState<Choix | null>(null);
  const choix = choisi && choixOfferts.includes(choisi) ? choisi : (choixOfferts[0] ?? null);

  const externe = useMutation({
    // Un renvoi ne dit pas de langue : la base reprend celle de l'invitation.
    mutationFn: ({ adresse, langue }: { adresse: string; langue?: LangueDInvitation }) =>
      office().identity.inviterMaComptabilite(tenantId, adresse, langue),
    onSuccess: async (r) => {
      setErreur(null);
      setEmise(r);
      setEmail("");
      await qc.invalidateQueries({ queryKey: cleInvitation(tenantId) });
    },
    onError: (e: unknown) => {
      setEmise(null);
      setErreur(texteDeLErreur(e, "components/malica/inviter-ma-comptabilite", t("common.error")));
    },
  });
  const interne = useMutation({
    mutationFn: (adresse: string) =>
      office().facturation.inviterComptableInterne(adresse, tenantId),
    onSuccess: async (r) => {
      setErreur(null);
      setEmise(r);
      setEmail("");
      await qc.invalidateQueries({ queryKey: clePlaceComptable(tenantId) });
    },
    onError: (e: unknown) => {
      setEmise(null);
      setErreur(texteDeLErreur(e, "components/malica/inviter-ma-comptabilite", t("common.error")));
    },
  });

  const enAttente = derniere.data?.statut === "en_attente" ? derniere.data : null;
  const interneAttendu = place?.invitations[0] ?? null;
  const occupe = externe.isPending || interne.isPending;

  return (
    <div className="invite">
      {enAttente && !aUnMandat ? (
        <>
          <p className="mn">
            {t("pme.inviterCompta.suivi", {
              email: enAttente.email,
              jour: dateEnLettres(enAttente.envoyeeLe.slice(0, 10), locale),
            })}
          </p>
          <button
            type="button"
            className="btn btn-sec mt-2"
            onClick={() => externe.mutate({ adresse: enAttente.email })}
            disabled={occupe}
          >
            {t("pme.inviterCompta.relancer")}
          </button>
        </>
      ) : null}
      {/* La ligne du comptable interne, au-dessus, dit déjà qui est attendu et depuis quand. */}
      {interneAttendu ? (
        <button
          type="button"
          className="btn btn-sec mt-2"
          onClick={() => interne.mutate(interneAttendu.email)}
          disabled={occupe}
        >
          {t("pme.inviterCompta.relancerInterne")}
        </button>
      ) : null}

      {choix ? (
        <>
          <span className="lb" id={`inviter-compta-${tenantId}`}>
            {t("pme.inviterCompta.titre")}
          </span>
          <div role="radiogroup" aria-labelledby={`inviter-compta-${tenantId}`} className="roles">
            {choixOfferts.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === choix}
                onClick={() => setChoisi(c)}
                className="role"
              >
                <span className="hd">
                  <i aria-hidden />
                  <b>
                    {t(c === "externe" ? "pme.inviterCompta.externe" : "pme.inviterCompta.interne")}
                  </b>
                  <small>
                    {t(
                      c === "externe"
                        ? "pme.inviterCompta.externe.sous"
                        : "pme.comptableInterne.place",
                    )}
                  </small>
                </span>
              </button>
            ))}
          </div>
          {/*
           * Sous mandat externe actif, le comptable interne ne tient pas les livres
           * (20261226110000) : la règle se dit avant l'invitation, pas par un renvoi muet.
           */}
          {aUnMandat && choix === "interne" ? (
            <p className="mn">{t("pme.inviterCompta.interneSousMandat")}</p>
          ) : null}
          <label className="champ">
            <span className="lb">
              {t(
                choix === "externe"
                  ? "pme.inviterCompta.externe.adresse"
                  : "pme.comptableInterne.adresse",
              )}
            </span>
            <input
              type="email"
              inputMode="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("pme.membres.adresse")}
            />
          </label>
          {/* Le comptable interne ne reçoit pas de courriel : la langue ne concerne que l'externe. */}
          {choix === "externe" ? (
            <LangueDeLInvitation
              langue={langue}
              onChange={setLangue}
              classes={{ champ: "champ", titre: "lb" }}
            />
          ) : null}
          <AdresseAProuver etat={adresseDuCompte} />
          <button
            type="button"
            className="btn"
            onClick={() =>
              choix === "externe"
                ? externe.mutate({ adresse: email.trim(), langue })
                : interne.mutate(email.trim())
            }
            disabled={occupe || email.trim().length === 0 || adresseDuCompte?.attendue}
          >
            {t("pme.inviterCompta.envoyer")}
          </button>
        </>
      ) : null}

      {erreur ? <p className="refus">{erreur}</p> : null}
      {/* « Envoyée » ne se dit que si le courriel est parti ; le lien se copie dans tous les cas. */}
      {emise ? (
        <>
          <p className={emise.courriel === "envoye" ? "ok" : "warn"} aria-live="polite">
            {t(
              emise.courriel === "envoye" ? "pme.membres.envoyee" : "pme.inviterCompta.nonPartie",
              { email: emise.email },
            )}
          </p>
          <LienDInvitation key={emise.jeton} emis={emise} className="btn btn-sec" />
        </>
      ) : null}
    </div>
  );
}
