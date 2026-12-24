/**
 * « À classer » — les charges dont personne ne connaît la nature, une à la fois (maquette
 * approuvée le 24 décembre 2026).
 *
 * Trois propositions au plus, à portée du pouce ; « Autre nature » ouvre toutes celles du pack et
 * garde les mots de la personne quand aucune ne convient. Quand une comptabilité tient les
 * livres, la société indique et la comptabilité confirme le compte. Le choix se défait.
 */
import type { PieceArticle } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FeuilleDeChoix } from "@/components/malica/feuille-de-choix";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/charges-a-classer";

/** Sans casse ni accents : « telecom » trouve « Télécoms ». */
const plat = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

interface Choix {
  charge: PieceArticle;
  famille: string | null;
  libre?: string;
  nom: string;
}

export function ChargesAClasser({
  tenantId,
  charges,
  familleDeRepli,
  cabinetConfirme,
}: {
  tenantId: string;
  /** Les charges du mois sans nature connue, lues et pas encore comptabilisées. */
  charges: readonly PieceArticle[];
  /** Le code de la famille de repli : la rechoisir défait un choix. */
  familleDeRepli: string;
  /** Une comptabilité tient les livres : elle confirme le compte. */
  cabinetConfirme: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [dernier, setDernier] = useState<Choix | null>(null);
  const [feuille, setFeuille] = useState<DOMRect | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const charge = charges[0] ?? null;
  const natures = useQuery({
    queryKey: ["natures-achat", charge?.pieceId, locale],
    enabled: charge !== null,
    queryFn: () => office().charges.naturesDeLAchat(charge!.pieceId, locale),
  });

  const relire = (pieceId: string) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["charges-articles", tenantId] }),
      qc.invalidateQueries({ queryKey: ["natures-achat", pieceId] }),
    ]);
  const classer = useMutation({
    mutationFn: (c: Choix) =>
      office().charges.classer(
        c.charge.pieceId,
        c.charge.ordinal,
        c.famille,
        c.libre ? { libre: c.libre } : {},
      ),
    onMutate: () => setErreur(null),
    onSuccess: async (_, c) => {
      setDernier(c);
      await relire(c.charge.pieceId);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const annuler = useMutation({
    mutationFn: (c: Choix) =>
      office().charges.classer(c.charge.pieceId, c.charge.ordinal, familleDeRepli),
    onMutate: () => setErreur(null),
    onSuccess: async (_, c) => {
      setDernier(null);
      await relire(c.charge.pieceId);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
  });
  const occupe = classer.isPending || annuler.isPending;

  const toutes = natures.data?.natures ?? [];
  const ligne = natures.data?.lignes.find((l) => l.ordinal === charge?.ordinal);
  const nomDe = (code: string) => toutes.find((n) => n.code === code)?.libelle;
  const habitude = ligne?.source === "habitude" ? nomDe(ligne.famille) : undefined;
  const proposees = (ligne?.proposees ?? []).flatMap(
    (p) => toutes.find((n) => n.code === p.famille) ?? [],
  );
  const choisir = (famille: string, nom: string) => {
    if (charge) classer.mutate({ charge, famille, nom });
  };
  const elements = toutes.map((n) => ({ id: n.code, nom: n.libelle }));
  const nomDeLaCharge = (c: PieceArticle) => c.designation || t("pme.list.sansEmetteur");
  const fournisseur =
    natures.data?.fournisseur && natures.data.fournisseur !== charge?.designation
      ? natures.data.fournisseur
      : null;

  if (!charge && !dernier && !erreur) return null;
  return (
    <>
      {charge ? (
        <>
          <div className="sec">
            <h2>{t("pme.charges.aClasser")}</h2>
            <span>{charges.length}</span>
          </div>
          <div className="ac" role="group" aria-label={nomDeLaCharge(charge)}>
            <div className="ac-hd">
              <b>{nomDeLaCharge(charge)}</b>
              {/* Un montant sans citation ne s'écrit pas (R2). */}
              <span>
                {charge.citationTotalHt && charge.totalHt ? montant(charge.totalHt, locale) : "—"}
              </span>
            </div>
            <p className="ac-qui">
              {[
                fournisseur,
                charge.documentDate ? dateEnChiffres(charge.documentDate, locale) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="ac-choix">
              {natures.isPending ? (
                <span role="status">{t("common.loading")}</span>
              ) : natures.isError ? (
                <span role="alert">{texteDeLErreur(natures.error, OU, t("common.error"))}</span>
              ) : (
                <>
                  {habitude && ligne ? (
                    <button
                      type="button"
                      data-fort
                      disabled={occupe}
                      onClick={() => choisir(ligne.famille, habitude)}
                    >
                      {t("pme.charges.habitude", { nature: habitude })}
                    </button>
                  ) : (
                    proposees.map((n) => (
                      <button
                        key={n.code}
                        type="button"
                        disabled={occupe}
                        onClick={() => choisir(n.code, n.libelle)}
                      >
                        {n.libelle}
                      </button>
                    ))
                  )}
                  <button
                    type="button"
                    data-autre
                    data-fort={!habitude && proposees.length === 0 ? "" : undefined}
                    aria-haspopup="dialog"
                    disabled={occupe}
                    onClick={(e) => setFeuille(e.currentTarget.getBoundingClientRect())}
                  >
                    {t(
                      !habitude && proposees.length === 0
                        ? "pme.charges.choisirNature"
                        : "pme.charges.autreNature",
                    )}
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      ) : null}

      {dernier ? (
        <div className="ac-fait" role="status">
          <span>
            {nomDeLaCharge(dernier.charge)} : <b>{dernier.nom}</b>
            {cabinetConfirme ? `. ${t("pme.charges.cabinetConfirme")}` : ""}
          </span>
          <button type="button" disabled={occupe} onClick={() => annuler.mutate(dernier)}>
            {t("pme.charges.annulerChoix")}
          </button>
        </div>
      ) : null}
      {erreur ? (
        <p role="alert" className="mt-3 text-xs text-signal-warn">
          {erreur}
        </p>
      ) : null}

      <FeuilleDeChoix
        ouverte={feuille !== null}
        fermer={() => setFeuille(null)}
        ancre={feuille}
        titre={t("pme.charges.nature")}
        placeholder={t("pme.charges.chercherNature")}
        aucun={t("pme.charges.aucuneNature")}
        courant=""
        groupes={[{ elements }]}
        chercher={(q) => elements.filter((e) => plat(e.nom).includes(plat(q)))}
        choisir={(code) => {
          const nom = code ? nomDe(code) : undefined;
          if (code && nom) choisir(code, nom);
        }}
        libre={{
          // La base refuse hors de 2 à 80 caractères ; un nom du pack se choisit, il ne se garde pas.
          admis: (q) =>
            q.length >= 2 && q.length <= 80 && !elements.some((e) => plat(e.nom) === plat(q)),
          libelle: (texte) => t("pme.charges.garderMesMots", { texte }),
          sous: t("pme.charges.garderMesMots.sous"),
          garder: (texte) => {
            if (charge) classer.mutate({ charge, famille: null, libre: texte, nom: texte });
          },
        }}
      />
    </>
  );
}
