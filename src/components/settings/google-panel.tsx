'use client';

// Settings → Google (optional, docs/google.md): connect your own Google
// account for "Export to Google Sheets" and "Upload to my Drive".

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, ExternalLink, Loader2, Sheet, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { resetGoogleStatus } from '@/hooks/use-google';
import { GoogleSetupCard } from './google-setup-card';
import { SettingsPanelHead } from './settings-panel-head';

interface Status {
  configured: boolean;
  ready: boolean;
  mine: { google_email: string; status: string; last_error: string | null; created_at: string } | null;
  team: { name: string | null; google_email: string; status: string }[];
  canSetup?: boolean;
}

const RESULT: Record<string, [ok: boolean, text: string]> = {
  connected: [true, 'Google connected.'],
  cancelled: [false, 'Google connection cancelled.'],
  'no-drive': [false, 'Tick the Google Drive box on Google’s screen, then try again.'],
  expired: [false, 'That took too long. Please try again.'],
  'signed-out': [false, 'Sign in to the CRM first, then connect Google.'],
  'not-configured': [false, 'Google isn’t set up yet: the owner or a Team Leader adds the Google key on this page.'],
  'not-ready': [false, 'Google isn’t switched on yet (migration 098).'],
  failed: [false, 'Google connection failed. Please try again.'],
};

export function GooglePanel() {
  const params = useSearchParams();
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/google/connection');
    if (res.ok) setS(await res.json());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const r = params.get('google');
    if (!r || !RESULT[r]) return;
    const [ok, text] = RESULT[r];
    if (ok) toast.success(text);
    else toast.error(text);
    resetGoogleStatus();
  }, [params]);

  const disconnect = async () => {
    if (!confirm('Disconnect Google? Sheets and files already in your Drive stay there.')) return;
    setBusy(true);
    const res = await fetch('/api/google/connection', { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) return toast.error('Couldn’t disconnect');
    resetGoogleStatus();
    toast.success('Google disconnected');
    void load();
  };

  const mine = s?.mine;
  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title="Google Drive & Sheets"
        description="Optional. Connect your work Google account to open CRM lists in Google Sheets and save files to your Drive."
      />
      <div className="space-y-4">
        {s?.canSetup && <GoogleSetupCard onSaved={() => { resetGoogleStatus(); void load(); }} />}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-emerald-600" /> What the CRM can do
            </CardTitle>
            <CardDescription>
              Only create and open its own files in your Drive: exported sheets and files you upload from the CRM, kept in a
              <b>DF CRM</b>{' '}folder. It can&apos;t see your other files or your Gmail. Changes you make in a sheet don&apos;t
              change the CRM. Client files the firm must keep belong on the office server, not here.
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardContent className="space-y-3 pt-6">
            {!s && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
            {s && !s.configured && (
              <p className="text-sm text-muted-foreground">
                {s.canSetup ? 'Add the Google key above first.' : 'Google isn’t set up yet. Ask the owner or a Team Leader to add it on this page.'}
              </p>
            )}
            {s && s.configured && !s.ready && <p className="text-sm text-muted-foreground">Google isn&apos;t switched on yet.</p>}
            {s && s.configured && s.ready && mine && (
              <>
                <p className="flex items-center gap-2 text-sm">
                  <CheckCircle2 className={mine.status === 'active' ? 'size-4 text-emerald-600' : 'size-4 text-red-600'} />
                  {mine.status === 'active' ? 'Connected as' : 'Stopped working:'} <b>{mine.google_email}</b>
                </p>
                {mine.status !== 'active' && <p className="text-xs text-red-600">{mine.last_error || 'Google access was removed.'} Connect again below.</p>}
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Sheet className="size-3.5 text-emerald-600" /> Look for the <b>Google Sheets</b> button next to <b>Export CSV</b>,
                  and <b>My Drive folder</b> / <b>Upload to my Drive</b> on jobs.
                </p>
                <div className="flex flex-wrap gap-2">
                  <a href="/api/google/connect" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
                    {mine.status === 'active' ? 'Switch account' : 'Connect again'}
                  </a>
                  <a href="https://drive.google.com/drive/my-drive" target="_blank" rel="noreferrer" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
                    Open Drive <ExternalLink className="ml-1 size-3" />
                  </a>
                  <Button size="sm" variant="ghost" onClick={() => void disconnect()} disabled={busy}>
                    Disconnect
                  </Button>
                </div>
              </>
            )}
            {s && s.configured && s.ready && !mine && (
              <>
                <p className="text-sm text-muted-foreground">
                  Not connected. Google will ask you to allow access to Drive files the CRM creates: tick that box.
                </p>
                <a href="/api/google/connect" className={buttonVariants({ size: 'sm' })}>
                  Connect Google
                </a>
              </>
            )}
          </CardContent>
        </Card>

        {s && s.team.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Team</CardTitle>
              <CardDescription>Who has connected Google.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              {s.team.map((t) => (
                <p key={t.google_email}>
                  <b>{t.name || 'Team member'}</b> · {t.google_email}
                  {t.status !== 'active' && <span className="text-red-600"> · stopped</span>}
                </p>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </section>
  );
}
