import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { canViewRoom } from '@/lib/team-chat/room-access'
import { saveAsName } from '@/lib/media/gallery'
import { parseTeamChatPath } from '@/lib/team-chat/files'

// GET /api/team-chat/files?path=<object path>[&download=<name>]
//
// Opens (or, with ?download, saves) a Team Chat file for someone who can see
// that chat, by redirecting to a short-lived signed link. Anyone else gets
// 404, so the route never reveals whether a file exists.
export async function GET(request: Request) {
  const url = new URL(request.url)
  const parsed = parseTeamChatPath(url.searchParams.get('path') || '')
  const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!parsed) return notFound()

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('user_id', user.id)
    .maybeSingle()
  if (!profile?.account_id || String(profile.account_id).toLowerCase() !== parsed.accountId) return notFound()
  if (!(await canViewRoom(supabase, parsed.roomId))) return notFound()

  const download = url.searchParams.get('download')
  const { data, error } = await supabaseAdmin()
    .storage.from('team-chat-files')
    .createSignedUrl(
      parsed.path,
      600,
      download !== null ? { download: saveAsName(download || parsed.fileName) } : undefined,
    )
  if (error || !data?.signedUrl) return notFound()

  const res = NextResponse.redirect(data.signedUrl, 302)
  res.headers.set('Cache-Control', 'private, max-age=60')
  return res
}
