/**
 * La nature d'un achat, côté comptable (maquette « Nature de l'achat », approuvée le
 * 24 décembre 2026).
 *
 * Le défaut qui l'a fait naître : une domiciliation proposée au 601, une réserve « nature à
 * préciser », et rien pour la préciser. Ce que personne ne connaît se demande ici, une ligne à la
 * fois, trois propositions devant ; ce qui est retenu se lit avec son origine et se change. Les
 * natures et leurs comptes viennent du pack ; la proposition se rejuge après chaque choix.
 *
 * Un bien (un fauteuil, une imprimante) se reconnaît à son nom, pas à son usage : la carte demande
 * s'il est gardé, revendu ou objet d'un service. Au-dessus du seuil, le passer en charge demande un
 * motif écrit.
 */
import type { NatureDUneLigne, NaturesDeLAchat } from "@malica/socle/ports/repositories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/nature-de-l-achat";

/** Ce qui est encore à choisir : personne ne sait, ou seulement en mots (aucun compte). */
const aPreciser = (l: NatureDUneLigne) => l.source === "repli" || l.libre !== null;

/** D'où vient une nature retenue, en mots. */
const cleDeLOrigine = (l: NatureDUneLigne): MessageKey =>
  l.source === "habitude"
    ? "cab.nature.habitude"
    : l.source === "regle"
      ? "cab.nature.regle"
      : l.origine === "societe"
        ? "cab.nature.societe"
        : "cab.nature.choisie";

/** Les lignes retenues de la même façon se lisent ensemble : quarante articles, une nature. */
function parNature(lignes: readonly NatureDUneLigne[]): NatureDUneLigne[][] {
  const groupes = new Map<string, NatureDUneLigne[]>();
  for (const l of lignes) {
    const cle = [l.famille, l.source, l.origine, l.motif ?? ""].join("|");
    groupes.set(cle, [...(groupes.get(cle) ?? []), l]);
  }
  return [...groupes.values()];
}

export function NatureDeLAchat({
  pieceId,
  pieceEntiere,
  onChoisie,
}: {
  pieceId: string;
  /** Chaque ligne a sa nature, mais les montants ne se répartissent pas : une seule pour la pièce. */
  pieceEntiere: boolean;
  /** La nature est posée : l'écran relit la proposition. */
  onChoisie: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const cle = ["natures-achat", pieceId, locale];
  const lues = useQuery({
    queryKey: cle,
    queryFn: () => office().charges.naturesDeLAchat(pieceId, locale),
  });
  /** Les ordinaux d'une nature déjà retenue que le comptable rouvre. */
  const [rouverts, setRouverts] = useState<number[] | null>(null);
  const [toutes, setToutes] = useState(false);
  const [memeNature, setMemeNature] = useState(false);
  /** La nature en charge qu'un bien au-dessus du seuil attend, et son motif ; nul : rien à motiver. */
  const [aMotiver, setAMotiver] = useState<{ famille: string; motif: string } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const choisir = useMutation({
    mutationFn: async (c: {
      ordinaux: number[];
      famille: string;
      pourLeFournisseur?: boolean;
      motif?: string;
    }) => {
      for (const ordinal of c.ordinaux)
        await office().charges.classer(pieceId, ordinal, c.famille, {
          pourLeFournisseur: c.pourLeFournisseur === true,
          ...(c.motif ? { motif: c.motif } : {}),
        });
    },
    onMutate: () => setErreur(null),
    onSuccess: () => {
      setRouverts(null);
      setToutes(false);
      setMemeNature(false);
      setAMotiver(null);
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, OU, t("common.error"))),
    // Relu même après un échec : une partie des lignes a pu être classée.
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: ["natures-achat", pieceId] }), onChoisie()]),
  });

  if (lues.isError)
    return (
      <p role="alert" className="text-[12.5px] text-signal-stop">
        {texteDeLErreur(lues.error, OU, t("common.error"))}
      </p>
    );
  if (!lues.data) return null;
  const { lignes, natures }: NaturesDeLAchat = lues.data;
  const nomDe = (code: string) => natures.find((n) => n.code === code)?.libelle ?? code;

  const restantes = lignes.filter(aPreciser);
  const entiere = pieceEntiere && restantes.length === 0;
  const rouverte = rouverts ? lignes.find((l) => l.ordinal === rouverts[0]) : undefined;
  const courante = rouverte ?? restantes[0];
  const ordinaux = entiere
    ? [0]
    : (rouverts ?? (memeNature ? restantes : restantes.slice(0, 1)).map((l) => l.ordinal));

  if (courante || entiere) {
    const proposees = (courante?.proposees ?? []).flatMap(
      (p) => natures.find((n) => n.code === p.famille) ?? [],
    );
    const offertes = toutes || proposees.length === 0 ? natures : proposees;
    const nombre = rouverte || entiere ? 1 : restantes.length;
    const demandees = entiere ? lignes : lignes.filter((l) => ordinaux.includes(l.ordinal));
    const auDessus = demandees.some((l) => l.bien?.auDessus);
    return (
      <div className="cb-rv-carte">
        <div className="cb-ecr-tete">
          <span className="cb-surtitre-maj" id="nature-de-l-achat">
            {t("cab.nature.titre")}
          </span>
          <span className="cb-etiq" data-ton="am">
            {t("cab.nature.aPreciser")}
            {nombre > 1 ? ` · ${nombre}` : ""}
          </span>
        </div>
        <p className="cb-nature-nom">
          {courante?.designation && !entiere && ordinaux.length === 1
            ? t("cab.nature.ligne", { designation: courante.designation })
            : ordinaux.length > 1
              ? t("cab.nature.lignes", { count: ordinaux.length })
              : t("cab.nature.piece")}
        </p>
        {demandees.some((l) => l.bien) ? (
          <p className="cb-ecr-sens-note">{t("cab.nature.question")}</p>
        ) : null}
        {courante?.libre ? (
          <p className="cb-ecr-sens-note">
            {t("cab.nature.motsDeLaSociete", { texte: courante.libre })}
          </p>
        ) : null}
        <div className="cb-nature-choix" role="group" aria-labelledby="nature-de-l-achat">
          {offertes.map((n) => (
            <button
              key={n.code}
              type="button"
              disabled={choisir.isPending}
              onClick={() => {
                if (n.bienEnCharge && auDessus) setAMotiver({ famille: n.code, motif: "" });
                else choisir.mutate({ ordinaux, famille: n.code });
              }}
            >
              <span>{n.libelle}</span> {n.compte ? <span className="num">{n.compte}</span> : null}
            </button>
          ))}
        </div>
        {aMotiver ? (
          <div className="grid gap-2">
            <label className="grid gap-1 text-[12.5px]">
              <span>{t("cab.nature.motif")}</span>
              <textarea
                rows={2}
                dir="auto"
                value={aMotiver.motif}
                maxLength={300}
                aria-describedby="nature-motif-aide"
                onChange={(e) => setAMotiver({ ...aMotiver, motif: e.target.value })}
                className="w-full border border-border bg-background p-2 text-start text-[14px]"
              />
            </label>
            <p id="nature-motif-aide" className="cb-ecr-sens-note">
              {t("cab.nature.motif.aide")}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="cb-btn-fin"
                disabled={choisir.isPending || aMotiver.motif.trim().length < 5}
                onClick={() => choisir.mutate({ ordinaux, ...aMotiver })}
              >
                {t("cab.nature.motif.valider")}
              </button>
              <button type="button" className="cb-btn-fin" onClick={() => setAMotiver(null)}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        ) : null}
        {nombre > 1 ? (
          <label className="cb-nature-garder">
            <input
              type="checkbox"
              checked={memeNature}
              onChange={(e) => {
                setMemeNature(e.target.checked);
                setAMotiver(null);
              }}
            />
            {t("cab.nature.memeNature", { count: nombre })}
          </label>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {offertes.length < natures.length ? (
            <button type="button" className="cb-btn-fin" onClick={() => setToutes(true)}>
              {t("cab.nature.toutes")}
            </button>
          ) : null}
          {rouverte ? (
            <button type="button" className="cb-btn-fin" onClick={() => setRouverts(null)}>
              {t("common.cancel")}
            </button>
          ) : null}
        </div>
        {erreur ? (
          <p role="alert" className="text-[12.5px] text-signal-stop">
            {erreur}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="cb-rv-carte">
      <span className="cb-surtitre-maj">{t("cab.nature.titre")}</span>
      {parNature(lignes).map((groupe) => {
        const l = groupe[0]!;
        const siens = groupe.map((x) => x.ordinal);
        return (
          <div key={siens.join("-")} className="cb-nature-retenue">
            <div className="cb-nature-ligne">
              <p className="cb-nature-nom">{nomDe(l.famille)}</p>
              <span className="cb-etiq" data-ton={l.source === "personne" ? "ok" : "az"}>
                {t(cleDeLOrigine(l))}
              </span>
              <button
                type="button"
                className="cb-btn-fin"
                disabled={choisir.isPending}
                onClick={() => {
                  setErreur(null);
                  setToutes(true);
                  setRouverts(siens);
                }}
              >
                {t("cab.nature.changer")}
              </button>
            </div>
            {l.motif ? (
              <p className="cb-ecr-sens-note">{t("cab.nature.motif.dit", { texte: l.motif })}</p>
            ) : null}
            {l.source === "personne" ? (
              <label className="cb-nature-garder">
                <input
                  type="checkbox"
                  checked={groupe.every((x) => x.pourLeFournisseur)}
                  disabled={choisir.isPending}
                  onChange={(e) =>
                    choisir.mutate({
                      ordinaux: siens,
                      famille: l.famille,
                      pourLeFournisseur: e.target.checked,
                      ...(l.motif ? { motif: l.motif } : {}),
                    })
                  }
                />
                {t("cab.nature.garder")}
              </label>
            ) : null}
          </div>
        );
      })}
      {erreur ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {erreur}
        </p>
      ) : null}
    </div>
  );
}
