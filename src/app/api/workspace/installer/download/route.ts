// GET /api/workspace/installer/download   (any signed-in member)
// Streams the installer's parts from the private bucket back to back, as
// one DF-Workspace-Setup-<version>.exe. Nothing is kept in memory beyond
// what's in flight.
import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { INSTALLER_BUCKET, installerMetaPath, installerPlatform, parseInstallerMeta } from "@/lib/workspace/installer";

const LINK_TTL_SECONDS = 15 * 60;

export async function GET(request: Request) {
  try {
    await requireRole("viewer");
    const platform = installerPlatform(request);
    const bucket = supabaseAdmin().storage.from(INSTALLER_BUCKET);
    const { data, error } = await bucket.download(installerMetaPath(platform));
    const info = !error && data ? parseInstallerMeta(await data.text(), platform) : null;
    if (!info) return NextResponse.json({ error: "The installer hasn't been uploaded yet." }, { status: 404 });

    const urls: string[] = [];
    for (const p of info.parts) {
      const { data: s, error: e } = await bucket.createSignedUrl(p.path, LINK_TTL_SECONDS);
      if (e || !s?.signedUrl) {
        console.error("[workspace/installer] signed link failed:", e?.message);
        return NextResponse.json({ error: "The installer isn't available right now. Try again later." }, { status: 503 });
      }
      urls.push(s.signedUrl);
    }

    let i = 0;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        for (;;) {
          if (!reader) {
            if (i >= urls.length) return controller.close();
            const res = await fetch(urls[i++]);
            if (!res.ok || !res.body) return controller.error(new Error(`part ${i} failed: ${res.status}`));
            reader = res.body.getReader();
          }
          const { done, value } = await reader.read();
          if (done) {
            reader = null;
            continue;
          }
          controller.enqueue(value);
          return;
        }
      },
      async cancel() {
        await reader?.cancel().catch(() => undefined);
      },
    });

    return new Response(body, {
      headers: {
        "Content-Type": platform === "mac" ? "application/x-apple-diskimage" : "application/vnd.microsoft.portable-executable",
        "Content-Length": String(info.size),
        "Content-Disposition": `attachment; filename="${info.name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
