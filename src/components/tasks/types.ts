export interface ActionItemEvent {
  id: string;
  action_item_id: string;
  account_id: string;
  actor_id: string | null;
  event:
    | 'created' | 'status_changed' | 'reassigned' | 'due_changed' | 'priority_changed' | 'title_changed'
    // Added by the app (lib/tasks/events.ts), not the trigger:
    | 'comment_added' | 'created_from_order' | 'created_from_quotation_followup'
    | 'created_from_recurrence' | 'completed_by_document_upload' | 'due_reason'
    | 'completed_with_job' | 'cancelled_with_job' | 'audited' | 'audit_cleared';
  from_value: string | null;
  to_value: string | null;
  created_at: string;
  actor?: {
    full_name: string | null;
    avatar_url: string | null;
  } | null;
  from_profile?: {
    full_name: string | null;
  } | null;
  to_profile?: {
    full_name: string | null;
  } | null;
}

export interface ActionItem {
  id: string;
  account_id: string;
  agent_id: string;
  assignee_id: string;
  title: string;
  description: string | null;
  status: 'todo' | 'in_progress' | 'review' | 'completed' | 'cancelled';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  target_date: string;
  due_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  conversation_id?: string | null;
  source?: string;
  requires_review?: boolean;
  created_at: string;
  contact_id?: string | null;
  deal_id?: string | null;
  target_id?: string | null;
  estimated_hours?: number | null;
  /** Compliance calendar (migration 106): the legal due date and period, when the task came from it. */
  legal_due_date?: string | null;
  compliance_period?: string | null;
  subtasks?: {
    id: string;
    title: string;
    completed: boolean;
  }[];
  agent?: {
    full_name: string;
    avatar_url: string | null;
  };
  assignee?: {
    full_name: string;
    avatar_url: string | null;
  };
  events?: ActionItemEvent[];
  /** Only on Tasks -> All open and My tasks -> Today. */
  contact?: { id: string; name: string | null } | null;
  job?: { id: string; service_name: string | null } | null;
  job_id?: string | null;
  /** "Audited" tick (migration 099): set by a Team Leader/owner. */
  audited_at?: string | null;
  audited_by?: string | null;
  auditor?: { full_name: string | null } | null;
  /** Minutes spent, entered when marking done (migration 100). */
  time_spent_minutes?: number | null;
}
