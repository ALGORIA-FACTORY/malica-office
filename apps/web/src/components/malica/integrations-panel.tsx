/**
 * Intégrations et API, onglet des Réglages : les clés d'API de la comptabilité, en liste comme
 * dans la maquette. Chaque geste s'ouvre dans une fenêtre.
 *
 * La clé est rendue en clair une seule fois, à sa création. Ensuite on n'en voit que le préfixe
 * et le suffixe : de quoi la reconnaître, pas de quoi la reconstituer. Une clé ne s'efface pas,
 * elle se révoque ; elle part aussi avec le membre qui l'a créée. Seul l'expert en crée.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";

import { AdresseAProuver } from "@/components/malica/adresse-du-compte";
import { useAdresseDuCompte } from "@/hooks/use-adresse-du-compte";
import { useCabinet } from "@/components/malica/cabinet-context";
import { EnteteDesReglages } from "@/components/malica/entete-des-reglages";
import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { ListeDeReglages } from "@/components/malica/liste-de-reglages";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { CleApi, CleApiCreee } from "@malica/socle/ports/repositories";

/** Toute clé commence ainsi ; l'écran ne montre que ce qui suit, tronqué. */
const PREFIXE_CLE = "rgo_live_";
const MASQUE = "·".repeat(10);

const PORTEES: Record<string, MessageKey> = {
  "ecritures.lire": "cab.integ.portee.lire",
  "pieces.deposer": "cab.integ.portee.deposer",
};
/** Les droits proposés à la création : lecture seule, ou lecture et dépôt de pièces. */
const DROITS: Record<string, { libelle: MessageKey; portees: string[] }> = {
  lire: { libelle: "cab.integ.droits.lire", portees: ["ecritures.lire"] },
  tout: { libelle: "cab.integ.droits.tout", portees: ["ecritures.lire", "pieces.deposer"] },
};

const OU = "components/malica/integrations-panel";

export function IntegrationsEtApi() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const acces = useMonAcces(org.id);
  const expert = acces.data?.role === "expert";

  const cles = useQuery({
    queryKey: ["cab-integrations-cles", org.id],
    queryFn: () => office().integrations.cles(org.id),
  });

  const adresseDuCompte = useAdresseDuCompte({ attendre: true }).data;
  const [volet, setVolet] = useState<"creer" | { revoquer: CleApi } | null>(null);
  const [libelle, setLibelle] = useState("");
  const [droits, setDroits] = useState("lire");
  const [nouvelle, setNouvelle] = useState<CleApiCreee | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const fermer = () => {
    setVolet(null);
    setNouvelle(null);
    setErreur(null);
  };
  const rafraichir = () => qc.invalidateQueries({ queryKey: ["cab-integrations-cles", org.id] });

  const creer = useMutation({
    mutationFn: () =>
      office().integrations.creerCle(org.id, libelle.trim(), DROITS[droits]!.portees),
    onSuccess: async (creee) => {
      setErreur(null);
      setNouvelle(creee);
      setLibelle("");
      await rafraichir();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const revoquer = useMutation({
    mutationFn: (id: string) => office().integrations.revoquerCle(id),
    onSuccess: async () => {
      fermer();
      setMessage(t("cab.integ.cle.revoquee.faite"));
      await rafraichir();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });

  const copier = async (texte: string) => {
    try {
      await navigator.clipboard.writeText(texte);
      setErreur(null);
      setMessage(t("cab.integ.cle.copiee"));
    } catch {
      setErreur(t("cab.integ.cle.copieImpossible"));
    }
  };

  const date = (iso: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(iso));
  const masquee = (k: CleApi) => `${PREFIXE_CLE}${k.prefixe}${MASQUE}${k.suffixe}`;
  const portees = (codes: string[]) =>
    codes.map((p) => (PORTEES[p] ? t(PORTEES[p]!) : p)).join(" · ");

  const liste = cles.data ?? [];

  return (
    <>
      <EnteteDesReglages
        gestes={
          expert ? (
            <button
              type="button"
              className="cb-bouton"
              data-plein=""
              onClick={() => {
                setMessage(null);
                setVolet("creer");
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {t("cab.integ.cle.creer")}
            </button>
          ) : undefined
        }
      />
      <p className="cb-note">{t("cab.integ.lede")}</p>
      {message ? (
        <p role="status" className="cb-note">
          {message}
        </p>
      ) : null}

      {cles.isPending ? (
        <p role="status" className="cb-note">
          {t("common.loading")}
        </p>
      ) : cles.isError ? (
        <p role="alert" className="cb-fen-alerte">
          {texteDeLErreur(cles.error, OU, t("common.error"))}
        </p>
      ) : liste.length === 0 ? (
        <p className="cb-vide">{t("cab.integ.cle.vide")}</p>
      ) : (
        <ListeDeReglages
          legende={t("cab.settings.tab.integrations")}
          lignes={liste.map((k) => ({
            cle: k.id,
            titre: t("cab.integ.cle.nom", { libelle: k.libelle }),
            precision: (
              <>
                <code className="num">{masquee(k)}</code>
                {" · "}
                {[
                  portees(k.portees),
                  t("cab.integ.cle.creee", { date: date(k.createdAt) }),
                  k.revokedAt
                    ? t("cab.integ.cle.revoquee", { date: date(k.revokedAt) })
                    : k.lastUsedAt
                      ? t("cab.integ.cle.usage", { date: date(k.lastUsedAt) })
                      : t("cab.integ.cle.jamais"),
                ].join(" · ")}
              </>
            ),
            etat: k.revokedAt
              ? { texte: t("cab.integ.cle.etat.revoquee") }
              : { texte: t("cab.integ.cle.etat.active"), ton: "ok" },
            geste:
              k.revokedAt || !expert
                ? undefined
                : {
                    texte: t("cab.integ.cle.revoquer"),
                    nom: `${t("cab.integ.cle.revoquer")} · ${k.libelle}`,
                    onClick: () => {
                      setMessage(null);
                      setVolet({ revoquer: k });
                    },
                  },
          }))}
        />
      )}

      {volet === "creer" ? (
        <FenetreDuGeste
          titre={t("cab.integ.cle.creer.titre")}
          lede={nouvelle ? t("cab.integ.cle.nouvelle") : t("cab.integ.cle.creer.lede")}
          onFermer={fermer}
        >
          {nouvelle ? (
            <div className="flex flex-col gap-4">
              <code className="cb-champ-bloc num" data-testid="cle-en-clair">
                {nouvelle.cle}
              </code>
              {message ? <p className="cb-fen-note">{message}</p> : null}
              {erreur ? (
                <p role="alert" className="cb-fen-alerte">
                  {erreur}
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="cb-bouton" onClick={() => copier(nouvelle.cle)}>
                  {t("cab.integ.cle.copier")}
                </button>
                <button type="button" className="cb-bouton" data-plein="" onClick={fermer}>
                  {t("cab.integ.cle.fermer")}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <label className="cb-champ-bloc">
                {t("cab.integ.cle.libelle")}
                <input value={libelle} onChange={(e) => setLibelle(e.target.value)} />
              </label>
              <label className="cb-champ-bloc">
                {t("cab.integ.droits")}
                <select value={droits} onChange={(e) => setDroits(e.target.value)}>
                  {Object.entries(DROITS).map(([code, d]) => (
                    <option key={code} value={code}>
                      {t(d.libelle)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="cb-fen-note">{t("cab.integ.cle.depart")}</p>
              <AdresseAProuver etat={adresseDuCompte} />
              {erreur ? (
                <p role="alert" className="cb-fen-alerte">
                  {erreur}
                </p>
              ) : null}
              <div className="flex justify-end">
                <button
                  type="button"
                  className="cb-bouton"
                  data-plein=""
                  disabled={creer.isPending || libelle.trim() === "" || adresseDuCompte?.attendue}
                  onClick={() => creer.mutate()}
                >
                  {t("cab.integ.cle.creer.valider")}
                </button>
              </div>
            </div>
          )}
        </FenetreDuGeste>
      ) : null}

      {volet && typeof volet === "object" ? (
        <FenetreDuGeste
          titre={t("cab.integ.cle.revoquer.titre", { libelle: volet.revoquer.libelle })}
          lede={t("cab.integ.cle.revoquer.sur")}
          onFermer={fermer}
        >
          {erreur ? (
            <p role="alert" className="cb-fen-alerte">
              {erreur}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="cb-bouton" onClick={fermer}>
              {t("cab.integ.cle.revoquer.non")}
            </button>
            <button
              type="button"
              className="cb-bouton"
              data-refus=""
              disabled={revoquer.isPending}
              onClick={() => revoquer.mutate(volet.revoquer.id)}
            >
              {t("cab.integ.cle.revoquer.oui")}
            </button>
          </div>
        </FenetreDuGeste>
      ) : null}
    </>
  );
}
