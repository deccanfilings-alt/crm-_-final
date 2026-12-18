// Browser side of assigning a chat (POST /api/conversations/:id/assign).

/** Assigns the chat (null: unassign). Returns an error message, or null when saved. */
export async function assignChat(conversationId: string, agentId: string | null): Promise<string | null> {
  try {
    const res = await fetch(`/api/conversations/${conversationId}/assign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentId }),
    });
    if (res.ok) return null;
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    return d.error || "Failed to update assignment";
  } catch {
    return "Failed to update assignment: check the internet connection";
  }
}
