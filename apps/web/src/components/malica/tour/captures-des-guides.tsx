/**
 * Tour › Fonctions › « Captures des guides » (16 décembre 2026) : les images du pas-à-pas
 * d'export vers un logiciel comptable. Elles ne vont pas dans le dépôt, qui est public ; elles
 * se déposaient à la main sur le serveur, et le pilote ne les a jamais reçues. L'opérateur les
 * dépose ici, une par étape. Le serveur les ré-encode, la base inscrit chaque dépôt au journal
 * de la plateforme, et refuse à qui n'est pas opérateur.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { deposerUneCapture, lireUneCapture } from "@/lib/capture-du-guide";
import { ETAPES_EN_IMAGES, type EtapeEnImage } from "@/lib/etapes-du-guide";

import { CARTE, SECONDAIRE, TEXTE, TITRE, OU, useRetour } from "./commun";

const TYPES_ACCEPTES = "image/jpeg,image/png,image/webp";

function UneEtape({
  logiciel,
  etape,
  rang,
}: {
  logiciel: string;
  etape: EtapeEnImage;
  rang: number;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const cle = ["guide-capture", logiciel, etape.image];
  const image = useQuery({ queryKey: cle, queryFn: () => lireUneCapture(logiciel, etape.image) });
  const [url, setUrl] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const { retour, setRetour, echec, classe, role } = useRetour();
  useEffect(() => {
    if (!image.data) return;
    const u = URL.createObjectURL(image.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [image.data]);

  const deposer = async (fichier: File) => {
    setEnvoi(true);
    setRetour(null);
    try {
      await deposerUneCapture(logiciel, etape.image, fichier);
      await client.invalidateQueries({ queryKey: cle });
      setRetour(t("tour.guides.deposee"));
    } catch (e) {
      echec(e);
    } finally {
      setEnvoi(false);
    }
  };

  const presente = Boolean(image.data);
  return (
    <li className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
      <div className="flex h-[60px] w-[96px] shrink-0 items-center justify-center overflow-hidden border border-border bg-muted">
        {url ? (
          <img src={url} alt="" className="h-full w-full object-cover" />
        ) : image.isSuccess ? (
          <span className={SECONDAIRE}>{t("tour.guides.absente")}</span>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium">
          {rang}. {t(etape.titre)}
        </p>
        <p className={SECONDAIRE} dir="ltr">
          {etape.image}
        </p>
        <LectureEnEchec lectures={[image]} ou={`${OU}/captures-des-guides`} />
        {retour ? (
          <p role={role} className={classe}>
            {retour}
          </p>
        ) : null}
      </div>
      <label className="cb-puce cursor-pointer">
        {envoi
          ? t("common.loading")
          : presente
            ? t("tour.guides.remplacer")
            : t("tour.guides.deposer")}
        <input
          type="file"
          accept={TYPES_ACCEPTES}
          className="sr-only"
          disabled={envoi}
          onChange={(e) => {
            const fichier = e.target.files?.[0];
            e.target.value = "";
            if (fichier) void deposer(fichier);
          }}
        />
      </label>
    </li>
  );
}

export function LesCapturesDesGuides() {
  const { t } = useI18n();
  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.guides.titre")}</h2>
      <p className={TEXTE}>{t("tour.guides.aide")}</p>
      {Object.entries(ETAPES_EN_IMAGES).map(([logiciel, etapes]) => (
        <section key={logiciel} aria-label={logiciel} className="space-y-2">
          <h3 className="text-[13px] font-semibold capitalize" dir="ltr">
            {logiciel}
          </h3>
          <ul className="space-y-3">
            {etapes.map((etape, i) => (
              <UneEtape key={etape.image} logiciel={logiciel} etape={etape} rang={i + 1} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
