// Old address: My work is now part of Tasks -> My tasks ("Also waiting for you").
import { redirect } from "next/navigation";

export default function MyWorkRedirect() {
  redirect("/tasks");
}
