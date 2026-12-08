// Old address: My Action Items is now Tasks -> My tasks. Keeps ?task=<id>.
import { redirect } from "next/navigation";

export default async function ActionItemsRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const task = typeof sp.task === "string" ? sp.task : null;
  redirect(task ? `/tasks?task=${encodeURIComponent(task)}` : "/tasks");
}
