// Old address: Team Action Items is now the Team page. Keeps ?task= and ?member=.
import { redirect } from "next/navigation";

export default async function TeamActionItemsRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const k of ["task", "member", "tab"]) {
    const v = sp[k];
    if (typeof v === "string") q.set(k, v);
  }
  const qs = q.toString();
  redirect(qs ? `/team?${qs}` : "/team");
}
