"use client";

// Task panel: the Activity list (every change to the task, newest first).

import { History } from "lucide-react";
import type { ActionItemEvent } from "./types";
import { formatDateTimeIST, getLateInfo } from "@/lib/dates";
import { describeDueReason } from "@/lib/due-change";

export function renderEventLine(event: ActionItemEvent, taskTargetDate?: string) {
  const actorName = event.actor?.full_name || "System";
  const timeFormatted = formatDateTimeIST(event.created_at);

  let description = "";

  switch (event.event) {
    case 'created': {
      const assignedTo = event.to_profile?.full_name;
      description = `${actorName} created this task${assignedTo ? ` and assigned it to ${assignedTo}` : ''}`;
      break;
    }
    case 'status_changed': {
      const toVal = event.to_value || "";
      if (toVal === 'completed') {
        const late = getLateInfo(event.created_at, taskTargetDate);
        const lateText = late.isLate ? ` (${late.daysLate} day${late.daysLate > 1 ? 's' : ''} late)` : "";
        description = `${actorName} marked it Completed${lateText}`;
      } else if (toVal.startsWith('cancelled')) {
        const reason = toVal.replace(/^cancelled:\s*/, '');
        description = `${actorName} cancelled this task${reason ? `: "${reason}"` : ''}`;
      } else {
        const statusMap: Record<string, string> = {
          todo: 'To Do',
          in_progress: 'In Progress',
          review: 'Review',
        };
        description = `${actorName} changed status to ${statusMap[toVal] || toVal}`;
      }
      break;
    }
    case 'reassigned': {
      const toName = event.to_profile?.full_name || "someone";
      description = `${actorName} reassigned this to ${toName}`;
      break;
    }
    case 'due_changed': {
      description = `${actorName} changed due date to ${event.to_value || "new deadline"}`;
      break;
    }
    case 'due_reason': {
      description = `Reason for the new due date: ${describeDueReason(event.from_value, event.to_value)}`;
      break;
    }
    case 'audited': {
      description = `${actorName} marked it as audited`;
      break;
    }
    case 'audit_cleared': {
      description = `${actorName} removed the audited tick`;
      break;
    }
    case 'priority_changed': {
      description = `${actorName} changed priority to ${event.to_value}`;
      break;
    }
    case 'title_changed': {
      description = `${actorName} changed title to "${event.to_value}"`;
      break;
    }
    case 'comment_added': {
      description = `${actorName} commented`;
      break;
    }
    case 'created_from_order': {
      description = `Created from a website order${event.to_value ? ` (${event.to_value})` : ''}`;
      break;
    }
    case 'created_from_quotation_followup': {
      description = `Created as a quotation follow-up${event.to_value ? ` (${event.to_value})` : ''}`;
      break;
    }
    case 'created_from_recurrence': {
      description = `Created by a recurring rule${event.to_value ? ` (${event.to_value})` : ''}`;
      break;
    }
    case 'completed_by_document_upload': {
      description = `Completed automatically: the client uploaded documents${event.to_value ? ` (${event.to_value})` : ''}`;
      break;
    }
    case 'completed_with_job': {
      description = `Completed automatically: its job was closed${event.to_value ? ` (${event.to_value})` : ''}`;
      break;
    }
    case 'cancelled_with_job': {
      description = `Cancelled automatically: its job was cancelled${event.to_value ? ` (${event.to_value})` : ''}`;
      break;
    }
    default:
      description = `${actorName} updated this task (${event.event})`;
  }

  return { description, timeFormatted };
}

export function TaskActivity({ events, loading, targetDate }: { events: ActionItemEvent[]; loading: boolean; targetDate?: string }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <History className="h-3.5 w-3.5" /> Activity
        {loading && <span className="font-normal normal-case tracking-normal animate-pulse">loading…</span>}
      </h3>
      {events.length === 0 && !loading ? (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">No activity yet.</p>
      ) : (
        <ol className="relative max-h-64 space-y-2.5 overflow-y-auto border-l border-border/70 pl-4">
          {[...events].reverse().map((ev) => {
            const { description, timeFormatted } = renderEventLine(ev, targetDate);
            return (
              <li key={ev.id} className="relative text-xs">
                <span className="absolute -left-[21px] top-1 h-2 w-2 rounded-full bg-border" />
                <div className="leading-snug text-foreground">{description}</div>
                <div className="text-[11px] text-muted-foreground">{timeFormatted}</div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
