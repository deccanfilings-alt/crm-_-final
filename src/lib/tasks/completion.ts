/**
 * Who may complete a task, and what "complete" does. The same rules as the
 * task PATCH route (src/app/api/action-items/[id]/route.ts), shared so other
 * entry points (MCP) can't bypass them:
 *   - only the creator, the assignee or a Team Leader/owner may touch it;
 *   - a task that needs review, completed by its assignee (not the creator,
 *     not a Team Leader), goes to "review" instead of "completed".
 */
export type CompletionDecision = "forbidden" | "review" | "complete";

export interface TaskForCompletion {
  agent_id: string | null;
  assignee_id: string | null;
  requires_review: boolean | null;
}

export function decideCompletion(task: TaskForCompletion, userId: string, role: string): CompletionDecision {
  const isAdmin = role === "owner" || role === "admin";
  const isCreator = task.agent_id === userId;
  const isAssignee = task.assignee_id === userId;
  if (!isCreator && !isAssignee && !isAdmin) return "forbidden";
  if (task.requires_review && !isCreator && !isAdmin) return "review";
  return "complete";
}
