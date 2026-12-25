/**
 * La nature d'une vente, côté comptable (maquette « Nature de la vente », 25 décembre 2026).
 *
 * Le défaut qui l'a fait naître : une vente non reconnue partait au 701, qui ne convient qu'à un
 * bien que la société a fabriqué. Son compte se demande ici, un article à la fois ; la nature la
 * plus utilisée du dossier vient en premier, et rien n'est choisi d'avance. Ce que le référentiel
 * reconnaît ne se demande pas. Les natures et leurs comptes viennent du pack.
 */
import type { NatureDUnArticleVendu } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/nature-de-la-vente";

export function NatureDeLaVente({
  pieceId,
  aPreciser,
  onChoisie,
}: {
  pieceId: string;
  /** La proposition attend une nature. */
  aPreciser: boolean;
  /** La nature est posée : l'écran relit la proposition. */
  onChoisie: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const lues = useQuery({
    queryKey: ["natures-vente", pieceId, locale],
    queryFn: () => office().office.naturesDeLaVente(pieceId, locale),
  });
  /** L'article déjà retenu que le comptable rouvre. */
  const [rouvert, setRouvert] = useState<NatureDUnArticleVendu | null>(null);
  const [memeNature, setMemeNature] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const choisir = useMutation({
    mutationFn: async (c: {
      articles: readonly NatureDUnArticleVendu[];
      nature: string;
      pourLArticle: boolean;
    }) => {
      for (const a of c.articles)
        await office().office.choisirLaNatureDeVente(
          pieceId,
          a.designation,
          c.nature,
          c.pourLArticle && a.designation !== null,
        );
    },
    onMutate: () => setErreur(null),
    onSuccess: () => {
      setRouvert(null);
      setMemeNature(false);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
    // Relu même après un échec : une partie des articles a pu être classée.
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: ["natures-vente", pieceId] }), onChoisie()]),
  });

  if (lues.isError)
    return (
      <p role="alert" className="text-[12.5px] text-signal-stop">
        {texteDeLErreur(lues.error, OU, t("common.error"))}
      </p>
    );
  if (!lues.data) return null;
  const { lignes, natures } = lues.data;

  const restantes = lignes.filter((l) => l.nature === null);
  // Chaque article a sa nature, mais les montants ne se répartissent pas : une seule pour la pièce.
  const entiere: NatureDUnArticleVendu[] =
    aPreciser && restantes.length === 0
      ? [{ designation: null, nature: null, source: null, pourLArticle: false }]
      : [];
  const courante = rouvert ?? (aPreciser ? (restantes[0] ?? entiere[0]) : undefined);
  const plusieurs = rouvert === null && restantes.length > 1;
  const refus = erreur ? (
    <p role="alert" className="text-[12.5px] text-signal-stop">
      {erreur}
    </p>
  ) : null;

  if (courante)
    return (
      <div className="cb-rv-carte">
        <div className="cb-ecr-tete">
          <span className="cb-surtitre-maj" id="nature-de-la-vente">
            {t("cab.nature_vente.titre")}
          </span>
          <span className="cb-etiq" data-ton="am">
            {t("cab.nature.aPreciser")}
            {plusieurs ? ` · ${restantes.length}` : ""}
          </span>
        </div>
        <p className="cb-nature-nom">
          {plusieurs && memeNature
            ? t("cab.nature.lignes", { count: restantes.length })
            : courante.designation
              ? t("cab.nature.ligne", { designation: courante.designation })
              : t("cab.nature.piece")}
        </p>
        <div className="cb-nature-choix" role="group" aria-labelledby="nature-de-la-vente">
          {natures.map((n) => (
            <button
              key={n.code}
              type="button"
              disabled={choisir.isPending}
              onClick={() =>
                choisir.mutate({
                  articles: plusieurs && memeNature ? restantes : [courante],
                  nature: n.code,
                  pourLArticle: true,
                })
              }
            >
              <span>
                {n.libelle}
                {n.laPlusUtilisee ? (
                  <small className="block text-muted-foreground">
                    {t("cab.nature_vente.plusUtilisee")}
                  </small>
                ) : null}
              </span>{" "}
              <span className="num">{n.compte}</span>
            </button>
          ))}
        </div>
        {plusieurs ? (
          <label className="cb-nature-garder">
            <input
              type="checkbox"
              checked={memeNature}
              onChange={(e) => setMemeNature(e.target.checked)}
            />
            {t("cab.nature.memeNature", { count: restantes.length })}
          </label>
        ) : null}
        {rouvert ? (
          <button type="button" className="cb-btn-fin" onClick={() => setRouvert(null)}>
            {t("common.cancel")}
          </button>
        ) : null}
        {refus}
      </div>
    );

  // Ce que le référentiel reconnaît se lit dans l'écriture : la carte ne montre que les choix.
  const retenues = lignes.filter((l) => l.source === "personne" || l.source === "habitude");
  if (retenues.length === 0) return null;
  return (
    <div className="cb-rv-carte">
      <span className="cb-surtitre-maj">{t("cab.nature_vente.titre")}</span>
      {retenues.map((l) => (
        <div key={l.designation ?? ""} className="cb-nature-retenue">
          <div className="cb-nature-ligne">
            <p className="cb-nature-nom">
              {natures.find((n) => n.code === l.nature)?.libelle ?? l.nature}
              {l.designation ? (
                <small className="block font-normal text-muted-foreground">{l.designation}</small>
              ) : null}
            </p>
            <span className="cb-etiq" data-ton={l.source === "personne" ? "ok" : "az"}>
              {t(l.source === "personne" ? "cab.nature.choisie" : "cab.nature.habitude")}
            </span>
            <button
              type="button"
              className="cb-btn-fin"
              disabled={choisir.isPending}
              onClick={() => {
                setErreur(null);
                setRouvert(l);
              }}
            >
              {t("cab.nature.changer")}
            </button>
          </div>
          {l.source === "personne" && l.designation ? (
            <label className="cb-nature-garder">
              <input
                type="checkbox"
                checked={l.pourLArticle}
                disabled={choisir.isPending}
                onChange={(e) =>
                  choisir.mutate({
                    articles: [l],
                    nature: l.nature!,
                    pourLArticle: e.target.checked,
                  })
                }
              />
              {t("cab.nature_vente.garder")}
            </label>
          ) : null}
        </div>
      ))}
      {refus}
    </div>
  );
}
