import type { QuotationDocument } from "./quotation-document";
import { resolveChatMediaLinkOrNull } from "@/lib/storage/chat-media-server";

/**
 * Swap the document's images (logo, stamp, signature, UPI QR) for
 * links a browser can load. Images uploaded to the private chat-media
 * bucket become signed URLs valid for about an hour; external links
 * are unchanged; an image that can't be signed is dropped rather than
 * breaking the document.
 *
 * Call it on the built document, right before rendering, with the
 * account that owns the quotation or invoice.
 */
export async function signQuotationDocumentMedia(
  doc: QuotationDocument,
  accountId: string,
): Promise<QuotationDocument> {
  const [logo, stamp, signature, upiQr] = await Promise.all([
    resolveChatMediaLinkOrNull(doc.from.logo_url, accountId),
    resolveChatMediaLinkOrNull(doc.stampUrl, accountId),
    resolveChatMediaLinkOrNull(doc.signatureUrl, accountId),
    resolveChatMediaLinkOrNull(doc.upiQrUrl, accountId),
  ]);
  return {
    ...doc,
    from: { ...doc.from, logo_url: logo },
    stampUrl: stamp,
    signatureUrl: signature,
    upiQrUrl: upiQr,
  };
}
