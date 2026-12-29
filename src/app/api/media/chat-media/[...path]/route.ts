import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  chatMediaAccountId,
  isSafeChatMediaPath,
} from "@/lib/storage/chat-media";
import { signChatMediaPath } from "@/lib/storage/chat-media-server";
import { saveAsName } from "@/lib/media/gallery";

// GET /api/media/chat-media/<account-uuid>/<file>
//
// Serves a chat-media file (private bucket) to a signed-in member of
// the account that owns it, by redirecting to a signed URL valid for
// about an hour. Anyone else gets 404, so the route doesn't reveal
// whether a file exists in another account.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  try {
    const ctx = await getCurrentAccount();
    const { path: segments } = await params;
    const path = (segments ?? []).join("/");

    if (
      !isSafeChatMediaPath(path) ||
      chatMediaAccountId(path) !== ctx.accountId.toLowerCase()
    ) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    let signedUrl: string;
    try {
      // ?download=<name>: the signed link saves the file instead of showing it.
      const download = new URL(request.url).searchParams.get("download");
      signedUrl = await signChatMediaPath(
        path,
        undefined,
        download !== null ? saveAsName(download || path.split("/").pop()) : undefined,
      );
    } catch {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const res = NextResponse.redirect(signedUrl, 302);
    // Let the browser reuse the redirect briefly; well inside the
    // signed URL's lifetime, and private so shared caches never keep it.
    res.headers.set("Cache-Control", "private, max-age=300");
    return res;
  } catch (err) {
    return toErrorResponse(err);
  }
}
