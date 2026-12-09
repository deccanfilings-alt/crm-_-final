'use client';

// Settings → My email (docs/email.md). Each person connects their own
// Hostinger or Gmail mailbox; only client emails are kept on contacts.

import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { AlertTriangle, CheckCircle2, Loader2, Mail, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SettingsPanelHead } from './settings-panel-head';

interface Mailbox {
  id: string;
  user_id: string;
  email_address: string;
  provider: 'gmail' | 'hostinger' | 'other';
  status: 'active' | 'error';
  last_error: string | null;
  last_sync_at: string | null;
  owner_name: string | null;
  mine: boolean;
}

function isGmail(address: string) {
  return /@(gmail|googlemail)\.com$/i.test(address.trim());
}

function StatusLine({ m }: { m: Mailbox }) {
  if (m.status === 'error') {
    return (
      <span className="flex items-start gap-1 text-xs text-red-600">
        <AlertTriangle className="mt-0.5 size-3 shrink-0" />
        Stopped: {m.last_error || 'login failed'} Connect it again below.
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <CheckCircle2 className="size-3 text-emerald-600" />
      {m.last_sync_at ? `Checked ${formatDistanceToNow(new Date(m.last_sync_at), { addSuffix: true })}` : 'Connected: first check within 5 minutes'}
      {m.last_error ? ` · last problem: ${m.last_error}` : ''}
    </span>
  );
}

export function EmailPanel() {
  const [boxes, setBoxes] = useState<Mailbox[]>([]);
  const [ready, setReady] = useState(true);
  const [seesAll, setSeesAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/email/mailboxes');
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) return;
    setReady(data.ready !== false);
    setSeesAll(!!data.seesAll);
    setBoxes(data.mailboxes ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch('/api/email/mailboxes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(data.error || 'Couldn’t connect the mailbox.');
      return;
    }
    setPassword('');
    setEmail('');
    toast.success(data.reconnected ? 'Mailbox reconnected' : 'Mailbox connected');
    void load();
  };

  const disconnect = async (m: Mailbox) => {
    if (!confirm(`Disconnect ${m.email_address}? Client emails already saved stay on the contacts.`)) return;
    const res = await fetch(`/api/email/mailboxes/${m.id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(data.error || 'Couldn’t disconnect');
    toast.success('Mailbox disconnected');
    void load();
  };

  const mine = boxes.filter((b) => b.mine);
  const others = boxes.filter((b) => !b.mine);
  const gmail = isGmail(email);

  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title="My email"
        description="Connect your work mailbox so emails with clients show on their contact in the CRM."
      />

      {!ready && (
        <p className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
          Email connections aren&apos;t switched on yet.
        </p>
      )}

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-emerald-600" /> What the CRM keeps
            </CardTitle>
            <CardDescription>
              Only emails <b>from</b> or <b>to</b> a client whose email address is saved in the CRM: the subject, the text and
              attachment names. Every other email (personal mail, newsletters, YouTube, anything else) is skipped and never
              stored. Nothing is marked as read, moved or deleted. Everyone in the CRM can read the client emails kept.
              You can disconnect at any time.
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your mailboxes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
            {!loading && mine.length === 0 && <p className="text-sm text-muted-foreground">None connected yet.</p>}
            {mine.map((m) => (
              <div key={m.id} className="flex items-start gap-3 rounded-lg border border-border p-3">
                <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {m.email_address}{' '}
                    <span className="text-xs font-normal text-muted-foreground">
                      {m.provider === 'gmail' ? 'Gmail' : 'Hostinger'}
                    </span>
                  </p>
                  <StatusLine m={m} />
                </div>
                <Button variant="ghost" size="sm" onClick={() => void disconnect(m)} title="Disconnect">
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}

            <form onSubmit={connect} className="space-y-3 border-t border-border pt-3">
              <p className="text-sm font-medium">Connect a mailbox</p>
              <div className="space-y-1.5">
                <Label htmlFor="mb-email" className="text-xs text-muted-foreground">
                  Email address
                </Label>
                <Input
                  id="mb-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@deccanfilings.com or you@gmail.com"
                  autoComplete="off"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mb-pass" className="text-xs text-muted-foreground">
                  {gmail ? 'Google App Password (16 letters)' : 'Mailbox password'}
                </Label>
                <Input
                  id="mb-pass"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={gmail ? 'abcd efgh ijkl mnop' : ''}
                  autoComplete="new-password"
                  required
                />
                {gmail ? (
                  <p className="text-xs text-muted-foreground">
                    Not your normal Gmail password. In your Google Account open <b>Security → 2-Step Verification</b> (turn it
                    on if it&apos;s off), then <b>App passwords</b>: name it &quot;DF CRM&quot;, click Create and paste the 16
                    letters here. You can delete it in Google any time to cut off access.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    The password you use for this mailbox in Hostinger webmail. Ask the owner if you don&apos;t know it.
                  </p>
                )}
              </div>
              {error && (
                <p className="text-sm text-red-600" role="alert">
                  {error}
                </p>
              )}
              <Button type="submit" disabled={saving || !ready} size="sm">
                {saving ? <Loader2 className="size-4 animate-spin" /> : 'Check and connect'}
              </Button>
              <p className="text-xs text-muted-foreground">
                The CRM logs in once to check the password, then saves it encrypted. Nobody can see it, including owners.
              </p>
            </form>
          </CardContent>
        </Card>

        {seesAll && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Team mailboxes</CardTitle>
              <CardDescription>Who has connected a mailbox. Passwords are never shown.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {others.length === 0 && <p className="text-sm text-muted-foreground">No one else has connected a mailbox yet.</p>}
              {others.map((m) => (
                <div key={m.id} className="flex items-start gap-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">
                      <b>{m.owner_name || 'Team member'}</b> · {m.email_address}
                    </p>
                    <StatusLine m={m} />
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void disconnect(m)} title="Disconnect (owners only)">
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </section>
  );
}
