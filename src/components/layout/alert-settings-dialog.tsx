'use client';

import React, { useState } from 'react';
import { useGlobalNotifications } from '@/hooks/use-global-notifications';
import type { AlertPreferences } from '@/lib/notifications/preferences';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

type Flag = Exclude<keyof AlertPreferences, 'quiet_from' | 'quiet_to'>;

const ROWS: { key: Flag; label: string; hint: string }[] = [
  {
    key: 'client_my_chats',
    label: 'My chats',
    hint: 'A client writes in a chat assigned to me',
  },
  {
    key: 'client_my_clients',
    label: 'My clients',
    hint: 'A client I handle writes in a chat with no one assigned',
  },
  {
    key: 'client_unassigned',
    label: 'Unassigned chats',
    hint: 'A client writes and no one is looking after them',
  },
  { key: 'team_chat', label: 'Team chat', hint: 'Team messages and @mentions' },
  {
    key: 'tasks',
    label: 'Tasks and jobs',
    hint: 'Assigned to me, comments, reviews',
  },
  { key: 'sound', label: 'Sound', hint: 'Play a chime with each pop-up' },
];

/** Who gets which alert, quiet hours and sound (docs/notifications.md). */
export function AlertSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* Mounted only while open, so it starts from the saved settings. */}
        {open && <SettingsForm onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({ onClose }: { onClose: () => void }) {
  const {
    preferences,
    preferencesReady,
    savePreferences,
    desktopPermission,
    requestDesktopPermission,
    pushActive,
  } = useGlobalNotifications();
  const [draft, setDraft] = useState<AlertPreferences>(preferences);
  const [quietOn, setQuietOn] = useState(!!preferences.quiet_from);
  const [saving, setSaving] = useState(false);

  const quietBad =
    quietOn &&
    (!draft.quiet_from ||
      !draft.quiet_to ||
      draft.quiet_from === draft.quiet_to);

  const save = async () => {
    setSaving(true);
    const next: AlertPreferences = quietOn
      ? draft
      : { ...draft, quiet_from: null, quiet_to: null };
    const ok = await savePreferences(next);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Alert settings</DialogTitle>
        <DialogDescription>
          Choose what pops up and chimes. Everything still lands in the bell.
        </DialogDescription>
      </DialogHeader>

      {!preferencesReady && (
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          Alert settings aren&apos;t set up yet. You get every alert until they
          are.
        </p>
      )}

      <div className="divide-border/60 divide-y">
        {ROWS.map((row) => (
          <label
            key={row.key}
            className="flex cursor-pointer items-center justify-between gap-3 py-2"
          >
            <span className="min-w-0">
              <span className="block text-sm font-medium">{row.label}</span>
              <span className="text-muted-foreground block text-xs">
                {row.hint}
              </span>
            </span>
            <Switch
              checked={draft[row.key]}
              onCheckedChange={(v) => setDraft((d) => ({ ...d, [row.key]: v }))}
            />
          </label>
        ))}

        <div className="py-2">
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-medium">Quiet hours</span>
              <span className="text-muted-foreground block text-xs">
                No pop-ups or sound (India time)
              </span>
            </span>
            <Switch
              checked={quietOn}
              onCheckedChange={(v) => {
                setQuietOn(v);
                if (v && !draft.quiet_from)
                  setDraft((d) => ({
                    ...d,
                    quiet_from: '21:00',
                    quiet_to: '09:00',
                  }));
              }}
            />
          </label>
          {quietOn && (
            <div className="mt-2 flex items-center gap-2 text-xs">
              <span>From</span>
              <Input
                type="time"
                className="h-8 w-28"
                value={draft.quiet_from ?? ''}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    quiet_from: e.target.value || null,
                  }))
                }
              />
              <span>to</span>
              <Input
                type="time"
                className="h-8 w-28"
                value={draft.quiet_to ?? ''}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, quiet_to: e.target.value || null }))
                }
              />
            </div>
          )}
          {quietBad && (
            <p className="text-destructive mt-1 text-xs">
              Pick two different times.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 py-2">
          <span>
            <span className="block text-sm font-medium">Desktop pop-ups</span>
            <span className="text-muted-foreground block text-xs">
              {desktopPermission === 'granted'
                ? pushActive
                  ? 'On in this browser, even when the CRM is closed'
                  : 'On in this browser while a CRM tab is open'
                : desktopPermission === 'denied'
                  ? 'Blocked. Allow notifications for this site in your browser settings.'
                  : desktopPermission === 'unsupported'
                    ? "This browser can't show them"
                    : 'Get alerts even when the CRM is closed'}
            </span>
          </span>
          {desktopPermission === 'default' && (
            <Button
              variant="outline"
              size="sm"
              onClick={requestDesktopPermission}
            >
              Turn on
            </Button>
          )}
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          onClick={save}
          disabled={saving || quietBad || !preferencesReady}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </>
  );
}
