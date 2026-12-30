"use client"

// Team Chat calls on every page (migration 112): rings when someone calls,
// shows the call window, and keeps the call going while you move around the
// CRM. Start a call with useCalls().startCall(...) (the 📞 / 🎥 buttons in a
// direct message). Sound and video go straight between the computers
// (src/lib/calls/engine.ts); never recorded.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { useAuth } from "@/hooks/use-auth"
import { createClient } from "@/lib/supabase/client"
import { CallEngine, mediaErrorText, type EngineSnapshot } from "@/lib/calls/engine"
import { HEARTBEAT_SECONDS, RING_SECONDS, type CallKind } from "@/lib/team-chat/calls"
import { CallWindow } from "./call-window"
import { IncomingCall } from "./incoming-call"
import { startTone, type ToneHandle } from "./tones"

export type CallPhase = "outgoing" | "connecting" | "active" | "ended"

export interface CallInfo {
  id: string
  roomId: string
  kind: CallKind
  /** The other person (direct messages), or "#gst" for a channel call. */
  peerName: string
  peerAvatar: string | null
  /** A channel call: no ringing, people come and go. */
  group?: boolean
}

export interface IncomingInfo {
  id: string
  roomId: string
  kind: CallKind
  fromName: string
  fromAvatar: string | null
}

interface CallsApi {
  /** Calls are switched on (migration 112 has run). */
  ready: boolean
  /** In a call or ringing someone. */
  busy: boolean
  /** The call I'm in, if any. */
  currentCallId: string | null
  /** A direct message rings the other person; a channel starts a call others can join. */
  startCall: (room: { id: string; peerName: string; peerAvatar?: string | null; group?: boolean }, kind: CallKind) => Promise<void>
  /** Join the call going on in a channel. */
  joinCall: (c: { callId: string; roomId: string; kind: CallKind; label: string }) => Promise<void>
}

const CallsContext = createContext<CallsApi>({
  ready: false,
  busy: false,
  currentCallId: null,
  startCall: async () => {},
  joinCall: async () => {},
})
export const useCalls = () => useContext(CallsContext)

const EMPTY: EngineSnapshot = { local: null, muted: false, camera: false, screen: false, peers: [] }

async function act(callId: string, action: string): Promise<{ status?: string; error?: string; ok: boolean }> {
  try {
    const r = await fetch(`/api/team-chat/calls/${callId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    })
    const d = await r.json().catch(() => ({}))
    return { ...d, ok: r.ok }
  } catch {
    return { ok: false, error: "No internet" }
  }
}

export function CallProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useAuth()
  const supabase = useMemo(() => createClient(), [])
  const [ready, setReady] = useState(false)
  const iceRef = useRef<RTCIceServer[]>([])

  const [call, setCall] = useState<CallInfo | null>(null)
  const [phase, setPhase] = useState<CallPhase>("outgoing")
  const [endNote, setEndNote] = useState<string | null>(null)
  const [snap, setSnap] = useState<EngineSnapshot>(EMPTY)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const engineRef = useRef<CallEngine | null>(null)
  const callRef = useRef<CallInfo | null>(null)
  useEffect(() => {
    callRef.current = call
  }, [call])

  const [incoming, setIncoming] = useState<IncomingInfo | null>(null)
  const ringEngineRef = useRef<CallEngine | null>(null)
  const toneRef = useRef<ToneHandle | null>(null)

  const me = useMemo(
    () => (user ? { userId: user.id, name: profile?.full_name || "Teammate" } : null),
    [user, profile?.full_name],
  )

  const stopTone = () => {
    toneRef.current?.stop()
    toneRef.current = null
  }

  // ---- ending ----------------------------------------------------------
  const finish = useCallback((note: string | null) => {
    stopTone()
    engineRef.current?.leave()
    engineRef.current = null
    setSnap(EMPTY)
    setPhase("ended")
    setEndNote(note)
    // The window shows how it ended for a moment, then closes.
    setTimeout(() => {
      setCall((c) => (c && callRef.current?.id === c.id ? null : c))
      setStartedAt(null)
      setEndNote(null)
    }, 2500)
  }, [])

  const hangUp = useCallback(async () => {
    const c = callRef.current
    if (!c) return
    if (phase === "outgoing") engineRef.current?.control("cancelled")
    finish(phase === "outgoing" ? "Cancelled" : "Call ended")
    await act(c.id, "leave")
  }, [phase, finish])

  // ---- engine ----------------------------------------------------------
  const makeEngine = useCallback(
    (callId: string) =>
      new CallEngine({
        supabase,
        callId,
        me: me!,
        iceServers: iceRef.current,
        onChange: (s) => setSnap(s),
        onError: (m) => toast.error(m),
        onControl: (m) => {
          if (callRef.current?.id !== callId) return
          // The person we rang declined (on any of their tabs).
          if (m.t === "declined") finish("Declined")
          // They answered: stop the ring tone and connect.
          if (m.t === "answered" && m.userId !== me?.userId) {
            stopTone()
            setPhase((p) => (p === "outgoing" ? "connecting" : p))
          }
        },
      }),
    [supabase, me, finish],
  )

  // ---- joining a channel call ---------------------------------------------
  const joinCall = useCallback<CallsApi["joinCall"]>(
    async (c) => {
      if (!me) return
      if (callRef.current || incoming) {
        toast.error("You're already in a call")
        return
      }
      let stream: MediaStream
      try {
        stream = await CallEngine.getMedia(c.kind === "video")
      } catch (e) {
        toast.error(mediaErrorText(e, c.kind === "video"))
        return
      }
      if (!iceRef.current.length) {
        const r = await fetch("/api/team-chat/calls").then((x) => (x.ok ? x.json() : null)).catch(() => null)
        if (r?.ice?.length) iceRef.current = r.ice
      }
      const r = await act(c.callId, "join")
      if (!r.ok) {
        stream.getTracks().forEach((t) => t.stop())
        toast.error(r.error || "The call has ended")
        return
      }
      const engine = makeEngine(c.callId)
      engineRef.current = engine
      setCall({ id: c.callId, roomId: c.roomId, kind: c.kind, peerName: c.label, peerAvatar: null, group: true })
      setPhase("active")
      setStartedAt(Date.now())
      setEndNote(null)
      await engine.join(stream)
    },
    [me, incoming, makeEngine],
  )

  // ---- calling someone ---------------------------------------------------
  const startCall = useCallback<CallsApi["startCall"]>(
    async (room, kind) => {
      if (!me) return
      if (callRef.current || incoming) {
        toast.error("You're already in a call")
        return
      }
      let stream: MediaStream
      try {
        stream = await CallEngine.getMedia(kind === "video")
      } catch (e) {
        toast.error(mediaErrorText(e, kind === "video"))
        return
      }
      const res = await fetch("/api/team-chat/calls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room_id: room.id, kind }),
      }).catch(() => null)
      const d = res ? await res.json().catch(() => ({})) : { error: "No internet" }
      if (!res?.ok) {
        stream.getTracks().forEach((t) => t.stop())
        // Someone already started a call in this channel: join theirs.
        if (res?.status === 409 && d.call_id && room.group) {
          await joinCall({ callId: d.call_id, roomId: room.id, kind, label: room.peerName })
          return
        }
        toast.error(d.error || "Could not start the call")
        return
      }
      iceRef.current = d.ice || iceRef.current
      const group = Boolean(d.call.group)
      const info: CallInfo = {
        id: d.call.id,
        roomId: room.id,
        kind,
        peerName: d.peer?.name || room.peerName,
        peerAvatar: d.peer?.avatar_url ?? room.peerAvatar ?? null,
        group,
      }
      const engine = makeEngine(info.id)
      engineRef.current = engine
      setCall(info)
      setEndNote(null)
      if (group) {
        // Nobody is rung: the call is on, others join from the channel.
        setPhase("active")
        setStartedAt(Date.now())
        await engine.join(stream)
        return
      }
      setPhase("outgoing")
      await engine.join(stream)
      toneRef.current = startTone("ringback")
    },
    [me, incoming, makeEngine, joinCall],
  )

  // Outgoing: nobody answered in time.
  useEffect(() => {
    if (!call || phase !== "outgoing") return
    const t = setTimeout(() => {
      if (callRef.current?.id !== call.id) return
      void act(call.id, "missed")
      engineRef.current?.control("cancelled")
      finish("No answer")
    }, (RING_SECONDS + 1) * 1000)
    return () => clearTimeout(t)
  }, [call, phase, finish])

  // Answered but the two computers can't reach each other: say so instead of waiting for ever.
  useEffect(() => {
    if (!call || phase !== "connecting") return
    const c = call
    const t = setTimeout(() => {
      if (callRef.current?.id !== c.id) return
      const relay = engineRef.current?.hasRelay()
      toast.error(
        relay
          ? "The call couldn't connect. Check the internet on both computers and try again."
          : "The call couldn't connect: this network blocks direct calls. The call relay needs to be switched on (ask the admin).",
        { duration: 10000 },
      )
      finish("Couldn't connect")
      void act(c.id, "leave")
    }, 25000)
    return () => clearTimeout(t)
  }, [call, phase, finish])

  // Connected once a peer's connection is up; the call ends when everyone else has gone.
  const connected = snap.peers.some((p) => p.state === "connected")
  const hadPeers = useRef(false)
  useEffect(() => {
    if (!call || phase === "ended") return
    if (connected && phase !== "active") {
      stopTone()
      setPhase("active")
      setStartedAt((s) => s ?? Date.now())
      hadPeers.current = true
    }
  }, [connected, call, phase])
  useEffect(() => {
    if (!call || call.group || phase !== "active" || snap.peers.length > 0 || !hadPeers.current) return
    const c = call
    const t = setTimeout(() => {
      if (callRef.current?.id === c.id && engineRef.current?.snapshot().peers.length === 0) {
        finish("Call ended")
        void act(c.id, "leave")
      }
    }, 4000)
    return () => clearTimeout(t)
  }, [snap.peers.length, call, phase, finish])
  useEffect(() => {
    if (!call) hadPeers.current = false
  }, [call])

  // Still here (every 30 s); the server ends calls nobody is in any more.
  useEffect(() => {
    if (!call || phase === "ended") return
    const id = call.id
    const t = setInterval(async () => {
      const r = await act(id, "ping")
      if (r.ok && r.status === "ended" && callRef.current?.id === id) finish("Call ended")
    }, HEARTBEAT_SECONDS * 1000)
    return () => clearInterval(t)
  }, [call, phase, finish])

  // Closing the tab mid-call hangs up.
  useEffect(() => {
    if (!call || phase === "ended") return
    const id = call.id
    const onHide = () => {
      navigator.sendBeacon(`/api/team-chat/calls/${id}`, new Blob([JSON.stringify({ action: "leave" })], { type: "application/json" }))
    }
    window.addEventListener("pagehide", onHide)
    return () => window.removeEventListener("pagehide", onHide)
  }, [call, phase])

  // ---- being called ----------------------------------------------------
  const clearIncoming = useCallback(() => {
    stopTone()
    ringEngineRef.current?.stopListening()
    ringEngineRef.current = null
    setIncoming(null)
  }, [])

  const showIncoming = useCallback(
    async (info: IncomingInfo) => {
      if (!me || callRef.current || ringEngineRef.current) return
      const engine = makeEngine(info.id)
      ringEngineRef.current = engine
      setIncoming(info)
      toneRef.current = startTone("ring")
      // The caller hangs up, or another of my tabs answers / declines.
      engine.setOnControl((m) => {
        if (m.t === "cancelled") {
          clearIncoming()
          toast(`Missed ${info.kind === "video" ? "video" : "voice"} call from ${info.fromName}`)
        } else if ((m.t === "answered" || m.t === "declined") && m.userId === me.userId) {
          clearIncoming()
        }
      })
      await engine.listen()
    },
    [me, makeEngine, clearIncoming],
  )

  const checkRinging = useCallback(async () => {
    try {
      const r = await fetch("/api/team-chat/calls")
      if (!r.ok) return
      const d = await r.json()
      setReady(Boolean(d.ready))
      if (d.ice?.length) iceRef.current = d.ice
      const c = (d.ringing || [])[0]
      if (c) {
        void showIncoming({ id: c.id, roomId: c.room_id, kind: c.kind, fromName: c.from_name, fromAvatar: c.from_avatar })
      }
    } catch {
      /* try again on the next alert */
    }
  }, [showIncoming])

  useEffect(() => {
    if (!user) return
    void checkRinging()
    // A call rings through the alerts table (it also pushes to phones).
    const ch = supabase
      .channel(`calls:ring:${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        (payload) => {
          if ((payload.new as { type?: string })?.type === "team_call") void checkRinging()
        },
      )
      .subscribe()
    return () => {
      void supabase.removeChannel(ch)
    }
  }, [user, supabase, checkRinging])

  // Ringing stops by itself after the ring time.
  useEffect(() => {
    if (!incoming) return
    const t = setTimeout(clearIncoming, (RING_SECONDS + 5) * 1000)
    return () => clearTimeout(t)
  }, [incoming, clearIncoming])

  const answer = useCallback(
    async (withVideo: boolean) => {
      const info = incoming
      const engine = ringEngineRef.current
      if (!info || !engine || !me) return
      stopTone()
      let stream: MediaStream
      try {
        stream = await CallEngine.getMedia(withVideo)
      } catch (e) {
        toast.error(mediaErrorText(e, withVideo))
        return
      }
      const r = await act(info.id, "join")
      if (!r.ok) {
        stream.getTracks().forEach((t) => t.stop())
        toast.error(r.error || "The call has ended")
        clearIncoming()
        return
      }
      engine.setOnControl((m) => {
        if (m.t === "declined" && callRef.current?.id === info.id) finish("Declined")
      })
      ringEngineRef.current = null
      engineRef.current = engine
      setIncoming(null)
      setCall({ id: info.id, roomId: info.roomId, kind: info.kind, peerName: info.fromName, peerAvatar: info.fromAvatar })
      setPhase("connecting")
      setEndNote(null)
      await engine.join(stream)
      engine.control("answered")
    },
    [incoming, me, clearIncoming, finish],
  )

  const decline = useCallback(async () => {
    const info = incoming
    if (!info) return
    ringEngineRef.current?.control("declined")
    clearIncoming()
    await act(info.id, "decline")
  }, [incoming, clearIncoming])

  const api = useMemo<CallsApi>(
    () => ({ ready, busy: Boolean(call || incoming), currentCallId: call?.id ?? null, startCall, joinCall }),
    [ready, call, incoming, startCall, joinCall],
  )

  return (
    <CallsContext.Provider value={api}>
      {children}
      {incoming && !call && (
        <IncomingCall info={incoming} onAnswer={(v) => void answer(v)} onDecline={() => void decline()} />
      )}
      {call && (
        <CallWindow
          call={call}
          phase={phase}
          endNote={endNote}
          snap={snap}
          startedAt={startedAt}
          onMute={(m) => engineRef.current?.setMuted(m)}
          onCamera={(on) => void engineRef.current?.setCamera(on)}
          onScreen={(on) => void engineRef.current?.shareScreen(on)}
          onHangUp={() => void hangUp()}
        />
      )}
    </CallsContext.Provider>
  )
}
