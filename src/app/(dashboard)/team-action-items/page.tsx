// Old address: Team Action Items is now Tasks -> Team. Keeps ?task= and ?member=.
import { redirect } from "next/navigation";

export default async function TeamActionItemsRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams({ view: "team" });
  for (const k of ["task", "member"]) {
    const v = sp[k];
    if (typeof v === "string") q.set(k, v);
  }
  redirect(`/tasks?${q}`);
}
