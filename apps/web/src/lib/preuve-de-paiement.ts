/**
 * Joindre la preuve d'un règlement — un seul chemin, deux écrans.
 *
 * Une photo, une image ou un PDF (24 décembre 2026) : la preuve d'un virement est
 * presque toujours un PDF de la banque ou une capture d'écran, et l'appareil photo
 * était le seul moyen offert. Quel que soit le moyen, elle est rangée en PDF.
 *
 * La feuille des règlements (`CommentCEstPaye`) la prend au paiement ou après ;
 * la fiche d'un justificatif la REPREND. Les deux passent par ici, pour que
 * la preuve naisse toujours de la même façon : même capture, même archive,
 * même chiffrement, et rattachée à sa facture.
 *
 * Elle passe par la FILE, comme toute pièce : hors ligne, la preuve attend
 * dans l'appareil et part au retour du réseau. Photographier un talon de
 * chèque dans un parking sans réseau est précisément le cas qui se présente.
 *
 * Son type, `justificatif_paiement`, porte `porte_ecriture = false` : un
 * document transmis au cabinet et comptabilisable une seconde fois est la
 * façon la plus simple de compter une charge deux fois.
 */
import { files } from "@/capabilities/files";
import { vidage } from "@/lib/hors-ligne";
import { ErreurReseau } from "@/lib/transport/erreurs";
import type { CaptureKind } from "@/components/malica/pme-context";
import type { Visibility } from "@malica/socle/ports/repositories";

/** Ce qu'est devenu le document : renoncé, gardé dans l'appareil jusqu'au réseau, ou déposé. */
export type PreuveDeposee =
  { etat: "annulee" } | { etat: "en_attente" } | { etat: "deposee"; pieceId: string };

export async function deposerUnePreuve(p: {
  moyen: CaptureKind;
  tenantId: string;
  entityId: string | null;
  /**
   * La preuve suit la facture : si celle-ci est partie au cabinet, le talon
   * part avec elle — « transmise au comptable avec la photo ».
   */
  vis: Visibility;
  /**
   * LA PREUVE SAIT DE QUELLE FACTURE ELLE VIENT.
   *
   * 13 octobre 2026 : le talon de chèque photographié apparaissait comme un
   * document flottant — dans la liste de la PME et chez le cabinet, sous
   * « pas encore classés », avec « Émetteur non trouvé ». Les deux étages de
   * la file font `?? null` : un oubli ne lève rien, la pièce naît orpheline.
   */
  sourcePieceId: string;
  /**
   * Remplacer une photo DÉTRUIT l'ancienne : on n'y va qu'avec la nouvelle
   * arrivée, octets compris. Sans dépôt confirmé dans le délai, la nouvelle
   * est abandonnée (file et pièce), l'ancienne reste, et l'absence de réseau se dit.
   */
  depotExige?: boolean;
}): Promise<PreuveDeposee> {
  const [pris] = await files.choisir(p.moyen, false);
  if (!pris) return { etat: "annulee" };
  const cle = await vidage().deposer(
    {
      cle: files.newIdempotencyKey(),
      tenantId: p.tenantId,
      entityId: p.entityId,
      source: pris.source,
      vis: p.vis,
      contentType: pris.blob.type || "application/pdf",
      documentKind: "justificatif_paiement",
      sourcePieceId: p.sourcePieceId,
      nomFichier: pris.name,
    },
    pris.blob,
  );
  if (!p.depotExige) {
    const element = await vidage().attendre(cle, 8_000);
    // Un refus du serveur est un échec : il se dit, il ne passe pas pour une attente.
    if (element?.etat === "echec_definitif")
      throw new Error(element.derniereErreur ?? element.etat);
    return element?.pieceId
      ? { etat: "deposee", pieceId: element.pieceId }
      : { etat: "en_attente" };
  }
  const element = await vidage().attendre(cle, 30_000, "deposee");
  if (element?.pieceId && (element.etat === "deposee" || element.etat === "lecture_demandee"))
    return { etat: "deposee", pieceId: element.pieceId };
  // L'abandon efface aussi la pièce née sans ses octets — même celle d'un
  // enregistrement encore en vol, à son retour (`vidage.abandonner`, H-20) :
  // rien ne reste vide sur le serveur.
  // L'erreur dite reste celle du geste : un effacement qui échoue après ses
  // reprises ne la masque pas.
  await vidage()
    .abandonner(cle)
    .catch(() => null);
  throw new ErreurReseau("hors_ligne");
}
