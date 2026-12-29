/**
 * L'aperçu d'une pièce — la vraie page, lue dans la base.
 *
 * ================================================================= POURQUOI
 *
 * 23 octobre 2026, l'accueil « principe Spotify » validé par Wissem : des
 * aperçus de documents qui défilent, « de la base » — pas une feuille dessinée.
 * 28 octobre 2026 (« Malica sans blocage ») : une miniature de la vraie photo à
 * gauche de CHAQUE pièce, dans toutes les listes. C'est la seule brique qui la
 * montre, partout.
 *
 * ==================================================== CE QUI COÛTE, ET COMMENT
 *
 * Une photo de facture pèse un à trois mégaoctets, et une liste en montre vingt
 * à cent. Les listes chargeaient ces octets complets : sur un forfait mobile,
 * une liste ouverte en coûtait des centaines. Donc :
 *
 *   — par défaut, la MINIATURE (`capture.miniature`) : un JPEG de quelques
 *     dizaines de kilo-octets que le serveur fait une fois et garde, sous la
 *     même RLS que la pièce (`apps/api/src/miniature.ts`) ;
 *   — `taille="page"` garde les octets complets, pour les seuls cadres où une
 *     pièce SEULE s'affiche en grand (le reçu d'un règlement, la page à
 *     vérifier) : une pièce, pas cent ;
 *   — rien n'est demandé tant que l'aperçu n'approche pas de l'écran
 *     (`IntersectionObserver`, marge de 200 px) ;
 *   — une fois lu, il reste en cache : une pièce ne change pas d'octets ;
 *   — sans image (un PDF chiffré ou cassé, une pièce sans octets), et pendant le
 *     chargement, la feuille esquissée prend la place, sans rien inventer.
 *
 * Une pièce photographiée hors ligne existe avant ses octets : le serveur
 * répond 404 « contenu absent » tant que la file ne les a pas déposés. Ce
 * 404-là n'est pas définitif — l'aperçu réessaie, à intervalles croissants et
 * bornés, et la file le relance dès qu'elle a déposé (`rafraichirLApercu`).
 * Un 5xx (la fabrication a échoué un instant) se réessaie de même. Un 204 —
 * « ce document n'a pas de miniature » — est gardé pour définitif ; une pièce
 * introuvable (effacée) ne se réessaie pas. Les autres erreurs, réessais
 * épuisés, se redemandent au prochain affichage.
 *
 * ============================================================ CE QU'IL DIT
 *
 * Partout où il paraît, le nom de la pièce est écrit à côté, ou porté par le
 * bouton qui l'entoure : l'aperçu est donc décoratif (`aria-hidden`, `alt`
 * vide), sinon le lecteur d'écran dirait la pièce deux fois. Le point d'état, en
 * haut à l'extrémité de la ligne (à gauche en arabe), reprend la teinte du
 * statut de la pièce (`statut-d-envoi.ts`) : il ne porte jamais seul une
 * information, le statut est écrit dans la ligne.
 */
import type { TonDuStatut } from "@malica/socle/statut-d-envoi";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { LectureSuivie } from "@/components/malica/lecture-en-echec";
import { dessinerUnePage } from "@/capabilities/ouvrir-un-pdf";
import { pagesJpegDuPdf } from "@/capabilities/pages-du-pdf";
import { passagere, REPRISES } from "@/lib/rafraichir-l-apercu";
import { office } from "@/verticals/malica-office/composition";

/** La teinte du point d'état : celle du statut de la pièce. */
type TonDeLaPiece = TonDuStatut;

/** L'image de la page entière, ou `null` : le contenu n'en donne pas. */
async function pageDe(pieceId: string): Promise<Blob | null> {
  const octets = await office().capture.apercu(pieceId);
  if (!octets) return null;
  if (octets.type.startsWith("image/")) return octets;
  if (octets.type === "application/pdf") {
    const contenu = await octets.arrayBuffer();
    // Une photo se montre telle qu'enregistrée ; toute autre page se dessine.
    return pagesJpegDuPdf(contenu)[0] ?? dessinerUnePage(contenu, 1);
  }
  return null;
}

export function ApercuDePiece({
  pieceId,
  className,
  taille = "miniature",
  ton,
  repli,
}: {
  pieceId: string;
  className?: string;
  /** `page` : les octets complets, pour une pièce seule affichée en grand. */
  taille?: "miniature" | "page";
  /** Le point d'état ; absent, pas de point. */
  ton?: TonDeLaPiece;
  /** Ce qui remplace l'aperçu quand il n'y a pas d'image ; absent, la feuille esquissée reste. */
  repli?: Repli;
}) {
  return (
    <ApercuDImage
      cle={["apercu", taille, pieceId]}
      lire={() => (taille === "page" ? pageDe(pieceId) : office().capture.miniature(pieceId))}
      // Seul ce qui est passager se réessaie ; un 204 (`null`) est une réponse.
      reprendre={(n, erreur) => passagere(erreur) && n < REPRISES}
      className={className}
      ton={ton}
      repli={repli}
    />
  );
}

/** La lecture a échoué, ou n'a rendu aucune image (`isError` faux). */
type Repli = (lecture: LectureSuivie) => ReactNode;

/**
 * Le cadre de tout aperçu : lu à l'approche de l'écran, gardé en cache, la feuille esquissée
 * tant qu'il n'y a pas d'image. `ApercuDePiece` y lit une pièce ; « Vos factures » y lit la
 * première page d'une facture de la plateforme (`ApercuDeFacture`), même forme, même cadre.
 */
export function ApercuDImage({
  cle,
  lire,
  reprendre = false,
  className,
  ton,
  repli,
}: {
  /** La clé du cache : une image ne change pas pour une même clé. */
  cle: readonly unknown[];
  /** L'image, ou `null` : rien à montrer, la feuille esquissée reste. */
  lire: () => Promise<Blob | null>;
  reprendre?: boolean | ((essais: number, erreur: unknown) => boolean);
  className?: string | undefined;
  ton?: TonDeLaPiece | undefined;
  repli?: Repli | undefined;
}) {
  const cadre = useRef<HTMLSpanElement | null>(null);
  const [proche, setProche] = useState(false);

  useEffect(() => {
    const el = cadre.current;
    if (!el || proche) return;
    if (typeof IntersectionObserver === "undefined") {
      setProche(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entrees) => {
        if (entrees.some((e) => e.isIntersecting)) {
          setProche(true);
          obs.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [proche]);

  const image = useQuery({
    queryKey: cle,
    queryFn: lire,
    enabled: proche,
    staleTime: Infinity,
    gcTime: 10 * 60 * 1000,
    retry: reprendre,
    retryDelay: (n) => 2000 * 2 ** n,
  });

  // L'URL d'objet vit avec le composant, et se rend à sa disparition.
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image.data) return;
    const u = URL.createObjectURL(image.data);
    setUrl(u);
    return () => {
      URL.revokeObjectURL(u);
      setUrl(null);
    };
  }, [image.data]);

  if (repli && (image.isError || image.data === null)) return <>{repli(image)}</>;
  return (
    <span ref={cadre} className={["apercu", className].filter(Boolean).join(" ")} aria-hidden>
      {url ? (
        <img src={url} alt="" />
      ) : (
        <span className="esq">
          <i />
          <i />
          <i />
          <i />
        </span>
      )}
      {ton ? <span className="pt" data-ton={ton} /> : null}
    </span>
  );
}
