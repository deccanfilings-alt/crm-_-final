# Who gets the work: "Handled by" and "To assign"

Agreed with sv on 7 Dec 2026.

## The rule

Every client has a **Handled by**: the staff member who looks after them and does their work.
Nobody sits in between.

- **Existing client** (Handled by set): their new work goes straight to that person.
  - Website orders: the jobs are assigned to them when the order is paid.
  - Recurring tasks (monthly GST, yearly ITR…): a rule with nobody named goes to them.
  - A job or action item made for the client without picking anyone goes to them.
- **New client** (Handled by empty), from ads, referrals, the website or walk-ins:
  their work waits in **To assign** for the front office.
  - When the front office assigns the client's first job or action item to someone (other than
    themselves), that person becomes the client's **Handled by**. From then on, it's an existing client.
  - A task you make for yourself (e.g. "call this lead") doesn't claim the client.
- Handled by is never changed automatically once set. Change it on the client (**Edit**).
  Team Members and up can change it.

## Where it shows

| Where | What |
|---|---|
| **Contacts → client → Edit** | Handled by, Source (Ads / Referral / Website / Existing client / Walk-in / Other), Referred by |
| Client page, under the name | "Handled by Ravi · Referral (from Mehta)" |
| **Work → To assign** | Open jobs nobody has (oldest first) and new clients from the last 90 days nobody handles; assign in one click |
| Workspace app, **Working on** | A person's own jobs, which now include their clients' website orders automatically |

## Database

Migration 092 adds `contacts.handled_by` (→ `profiles.user_id`, cleared if the person is removed),
`contacts.source` and `contacts.referred_by`. Undo: `supabase/undo/092_contacts_handled_by.undo.sql`.
The code works before 092 is applied: nothing is auto-assigned, the new client list says it's waiting
for the update, and the contact form saves without the new fields.

Code: `src/lib/contacts/handled-by.ts`; `src/lib/bridge/handlers.ts` (website orders);
`src/app/api/cron/task-recurrences` (recurring); `src/app/api/jobs`, `src/app/api/action-items`
(defaults and claiming); `src/app/api/to-assign`, `src/app/(dashboard)/to-assign`.
