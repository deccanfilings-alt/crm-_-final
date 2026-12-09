'use client';

// Owners and Team Leaders: the CRM's Google sign-in key, entered once for everyone.
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface Setup {
  ready: boolean;
  clientId: string | null;
  source: 'settings' | 'env' | 'none';
  redirectUri: string;
}

export function GoogleSetupCard({ onSaved }: { onSaved: () => void }) {
  const [s, setS] = useState<Setup | null>(null);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/google/app-settings');
    if (!res.ok) return;
    const data = (await res.json()) as Setup;
    setS(data);
    setClientId(data.clientId ?? '');
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch('/api/google/app-settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId, clientSecret: secret }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setError(data.error || 'Couldn’t save');
    setSecret('');
    setEditing(false);
    toast.success('Google key saved. Everyone can now connect Google.');
    void load();
    onSaved();
  };

  const copy = async () => {
    if (!s) return;
    await navigator.clipboard.writeText(s.redirectUri);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!s) return null;
  if (!s.ready) return null;
  const set = s.source !== 'none';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4" /> Google setup (once for everyone)
        </CardTitle>
        <CardDescription>
          {s.source === 'settings' && 'Set up. Staff can connect their own Google accounts below.'}
          {s.source === 'env' && 'Set up through the server settings (hPanel). You can move it here by saving below.'}
          {s.source === 'none' &&
            'Not set up yet. Create the CRM’s Google key once in Google Cloud Console, then paste it here. Staff never need this.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {(!set || editing) && (
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            <li>
              <a className="text-primary underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">
                Google Cloud Console
              </a>{' '}
              (firm Google account): create a project “DF CRM”.
            </li>
            <li>
              Turn on the{' '}
              <a className="text-primary underline" href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">
                Google Drive API
              </a>{' '}
              and the{' '}
              <a className="text-primary underline" href="https://console.cloud.google.com/apis/library/sheets.googleapis.com" target="_blank" rel="noreferrer">
                Google Sheets API
              </a>
              .
            </li>
            <li>
              <a className="text-primary underline" href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">
                Google Auth Platform
              </a>
              : app name “Deccan Filings CRM”, audience <b>External</b>, data access scope <b>…/auth/drive.file</b>, then{' '}
              <b>Publish app</b>.
            </li>
            <li>
              <b>Clients → Create client → Web application</b>, authorised redirect URI:
              <span className="mt-1 flex items-center gap-2">
                <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground">{s.redirectUri}</code>
                <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => void copy()} title="Copy">
                  {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                </Button>
              </span>
            </li>
            <li>Paste the Client ID and Client secret it shows here.</li>
          </ol>
        )}

        {set && !editing ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="truncate text-muted-foreground">Client ID: {s.clientId ?? '(from the server settings)'}</span>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              Change
            </Button>
          </div>
        ) : (
          <form onSubmit={save} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="g-client-id" className="text-xs text-muted-foreground">
                Client ID
              </Label>
              <Input
                id="g-client-id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="1234567890-abc….apps.googleusercontent.com"
                autoComplete="off"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-client-secret" className="text-xs text-muted-foreground">
                Client secret
              </Label>
              <Input
                id="g-client-secret"
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder="GOCSPX-…"
                autoComplete="new-password"
                required
              />
              <p className="text-xs text-muted-foreground">Stored encrypted. It’s never shown again, to anyone. Changing it later means everyone connects Google again.</p>
            </div>
            {error && (
              <p className="text-sm text-red-600" role="alert">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : 'Save'}
              </Button>
              {editing && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
