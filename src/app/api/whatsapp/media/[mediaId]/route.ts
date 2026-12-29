import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { attachmentHeader, saveAsName } from '@/lib/media/gallery'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ mediaId: string }> }
) {
  let mediaId = ''
  try {
    const resolvedParams = await params
    mediaId = resolvedParams.mediaId

    if (!mediaId) {
      return NextResponse.json(
        { error: 'Media ID is required' },
        { status: 400 }
      )
    }

    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      )
    }

    // Resolve the caller's account_id — whatsapp_config is one-per-
    // account post-multi-user, so a teammate fetching media for a
    // conversation in the shared inbox needs the account's config,
    // not their personal (non-existent) row.
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle()
    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    // Fetch and decrypt WhatsApp config
    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .single()

    if (configError || !config) {
      return NextResponse.json(
        { error: 'WhatsApp not configured' },
        { status: 400 }
      )
    }

    const accessToken = decrypt(config.access_token)

    // Get the download URL from Meta (passing phoneNumberId for Meta Graph API v21.0 compatibility)
    const mediaInfo = await getMediaUrl({
      mediaId,
      accessToken,
      phoneNumberId: config.phone_number_id,
    })

    // Download the binary data
    const { buffer, contentType } = await downloadMedia({
      downloadUrl: mediaInfo.url,
      accessToken,
    })

    const type = contentType || mediaInfo.mimeType || 'application/octet-stream'
    const headers: Record<string, string> = {
      'Content-Type': type,
      // A client's files: this browser may keep them a day, shared caches never.
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    }
    // ?download=<name>: save the file instead of showing it.
    const download = new URL(request.url).searchParams.get('download')
    if (download !== null) headers['Content-Disposition'] = attachmentHeader(saveAsName(download || `whatsapp_${mediaId}`, type))
    return new Response(new Uint8Array(buffer), { status: 200, headers })
  } catch (error: any) {
    // Detect expired media or objects not found on Meta CDN (WhatsApp media expires after 30 days)
    const isNotFoundOrExpired =
      error?.code === 100 ||
      error?.subcode === 33 ||
      error?.status === 404 ||
      (typeof error?.message === 'string' &&
        (error.message.includes('does not exist') ||
          error.message.includes('Unsupported get request')));

    if (isNotFoundOrExpired) {
      console.warn(
        `[whatsapp/media] Media object ${mediaId} expired or not found on Meta servers (WhatsApp media expires after 30 days).`
      )
      return NextResponse.json(
        { error: 'Media expired or unavailable on WhatsApp servers' },
        { status: 410 }
      )
    }

    console.error('Error in WhatsApp media GET:', error)
    return NextResponse.json(
      { error: 'Failed to fetch media' },
      { status: 500 }
    )
  }
}
