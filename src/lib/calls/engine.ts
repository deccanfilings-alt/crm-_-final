// The browser side of a Team Chat call: sound and video go straight between
// the computers (WebRTC, encrypted end to end); nothing passes through the
// CRM's server and nothing is recorded. The two sides find each other over a
// Supabase Realtime channel named after the call (its id is only known to the
// people in it). Every pair of people gets its own connection, so a call works
// for up to MAX_CALL_PEOPLE without a call server (src/lib/team-chat/calls.ts).
//
// Who sends the first offer is fixed (the lower id), so two people joining at
// once never both offer. Each connection always has one sound and one picture
// slot, so turning the camera on, sharing the screen or switching back never
// needs a new handshake (replaceTrack).

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js"

export interface PeerView {
  peerId: string
  userId: string
  name: string
  stream: MediaStream
  muted: boolean
  camera: boolean
  screen: boolean
  state: RTCPeerConnectionState | "new"
}

export interface EngineSnapshot {
  local: MediaStream | null
  muted: boolean
  camera: boolean
  screen: boolean
  peers: PeerView[]
}

type Signal =
  | { t: "hello" | "hello-ack"; from: string; to?: string; userId: string; name: string }
  | { t: "offer" | "answer"; from: string; to: string; sdp: RTCSessionDescriptionInit; userId: string; name: string }
  | { t: "ice"; from: string; to: string; candidate: RTCIceCandidateInit }
  | { t: "state"; from: string; muted: boolean; camera: boolean; screen: boolean }
  | { t: "bye"; from: string }
  // Ringing: the callee's other tabs stop ringing once one tab answers or declines.
  | { t: "answered" | "declined" | "cancelled"; from: string; userId: string }

interface Peer {
  pc: RTCPeerConnection
  view: PeerView
  pendingIce: RTCIceCandidateInit[]
}

export interface EngineOptions {
  supabase: SupabaseClient
  callId: string
  me: { userId: string; name: string }
  iceServers: RTCIceServer[]
  onChange: (s: EngineSnapshot) => void
  /** Ringing messages from the other tabs/people (answered, declined, cancelled). */
  onControl?: (m: { t: "answered" | "declined" | "cancelled"; userId: string; from: string }) => void
  onError?: (message: string) => void
}

export const tabId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`

/** Friendly words for a browser's microphone/camera error. */
export function mediaErrorText(e: unknown, video: boolean): string {
  const name = (e as { name?: string })?.name || ""
  const dev = video ? "camera or microphone" : "microphone"
  if (name === "NotAllowedError" || name === "SecurityError") return `The ${dev} is blocked. Allow it in the browser's site settings (the lock icon by the address).`
  if (name === "NotFoundError" || name === "OverconstrainedError") return `No ${dev} found on this computer.`
  if (name === "NotReadableError") return `The ${dev} is in use by another app. Close it and try again.`
  return `Could not use the ${dev}.`
}

export class CallEngine {
  readonly peerId: string
  private opts: EngineOptions
  private channel: RealtimeChannel | null = null
  private peers = new Map<string, Peer>()
  private local: MediaStream | null = null
  private camTrack: MediaStreamTrack | null = null
  private screenTrack: MediaStreamTrack | null = null
  private muted = false
  private closed = false
  /** Kinds of address found on each side (host / srflx / relay), for the console when a call fails. */
  private seen = { local: new Set<string>(), remote: new Set<string>() }

  constructor(opts: EngineOptions, peerId = tabId()) {
    this.opts = opts
    this.peerId = `${opts.me.userId}:${peerId}`
  }

  /** Listen on the call's channel without sending sound (while it rings). */
  async listen(): Promise<void> {
    if (this.channel) return
    const ch = this.opts.supabase.channel(`team-call:${this.opts.callId}`, { config: { broadcast: { self: false } } })
    ch.on("broadcast", { event: "signal" }, ({ payload }) => void this.onSignal(payload as Signal))
    this.channel = ch
    await new Promise<void>((resolve) => {
      ch.subscribe((status) => {
        if (status === "SUBSCRIBED") resolve()
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          this.opts.onError?.("Couldn't reach the call. Check the internet and try again.")
          resolve()
        }
      })
    })
  }

  /** Microphone (and camera) for a call. Throws the browser's error (see mediaErrorText). */
  static getMedia(video: boolean): Promise<MediaStream> {
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    })
  }

  /** Join with this microphone/camera, then say hello to everyone in the call. */
  async join(stream: MediaStream): Promise<void> {
    this.local = stream
    this.camTrack = this.local.getVideoTracks()[0] ?? null
    await this.listen()
    this.send({ t: "hello", from: this.peerId, userId: this.opts.me.userId, name: this.opts.me.name })
    this.emit()
  }

  /** Who hears ringing messages (answered / declined / cancelled) from now on. */
  setOnControl(fn: EngineOptions["onControl"]) {
    this.opts = { ...this.opts, onControl: fn }
  }

  /** Tell the other tabs/people about ringing (answered here, declined, cancelled). */
  control(t: "answered" | "declined" | "cancelled") {
    this.send({ t, from: this.peerId, userId: this.opts.me.userId })
  }

  setMuted(muted: boolean) {
    this.muted = muted
    this.local?.getAudioTracks().forEach((t) => (t.enabled = !muted))
    this.sendState()
    this.emit()
  }

  async setCamera(on: boolean) {
    if (on && !this.camTrack) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
        this.camTrack = s.getVideoTracks()[0]
        this.local?.addTrack(this.camTrack)
      } catch (e) {
        this.opts.onError?.(mediaErrorText(e, true))
        return
      }
    } else if (!on && this.camTrack) {
      this.camTrack.stop()
      this.local?.removeTrack(this.camTrack)
      this.camTrack = null
    }
    if (!this.screenTrack) await this.setOutgoingVideo(this.camTrack)
    this.sendState()
    this.emit()
  }

  async shareScreen(on: boolean) {
    if (on) {
      try {
        const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        this.screenTrack = s.getVideoTracks()[0]
        this.screenTrack.onended = () => void this.shareScreen(false)
        await this.setOutgoingVideo(this.screenTrack)
      } catch {
        return // they pressed Cancel
      }
    } else {
      this.screenTrack?.stop()
      this.screenTrack = null
      await this.setOutgoingVideo(this.camTrack)
    }
    this.sendState()
    this.emit()
  }

  /** Hang up here: close every connection, stop the microphone and camera. */
  leave() {
    if (this.closed) return
    this.closed = true
    this.send({ t: "bye", from: this.peerId })
    for (const p of this.peers.values()) p.pc.close()
    this.peers.clear()
    this.local?.getTracks().forEach((t) => t.stop())
    this.screenTrack?.stop()
    if (this.channel) void this.opts.supabase.removeChannel(this.channel)
    this.channel = null
    this.emit()
  }

  /** Stop listening (ringing ended) without having joined. */
  stopListening() {
    if (this.local) return
    if (this.channel) void this.opts.supabase.removeChannel(this.channel)
    this.channel = null
  }

  snapshot(): EngineSnapshot {
    return {
      local: this.local,
      muted: this.muted,
      camera: Boolean(this.camTrack),
      screen: Boolean(this.screenTrack),
      peers: [...this.peers.values()].map((p) => ({ ...p.view })),
    }
  }

  // ---------------------------------------------------------------

  /** Is a relay (TURN) set up for this call? */
  hasRelay(): boolean {
    return this.opts.iceServers.some((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/.test(u)))
  }

  private async logRoute(pc: RTCPeerConnection) {
    try {
      const stats = await pc.getStats()
      let pair: { localCandidateId?: string; remoteCandidateId?: string } | undefined
      stats.forEach((r) => {
        if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r
      })
      const local = pair?.localCandidateId ? stats.get(pair.localCandidateId)?.candidateType : undefined
      const remote = pair?.remoteCandidateId ? stats.get(pair.remoteCandidateId)?.candidateType : undefined
      console.info("[call] connected", { mine: local, theirs: remote })
    } catch {
      /* only for the console */
    }
  }

  private emit() {
    this.opts.onChange(this.snapshot())
  }

  private send(s: Signal) {
    void this.channel?.send({ type: "broadcast", event: "signal", payload: s })
  }

  private sendState() {
    this.send({ t: "state", from: this.peerId, muted: this.muted, camera: Boolean(this.camTrack), screen: Boolean(this.screenTrack) })
  }

  private async setOutgoingVideo(track: MediaStreamTrack | null) {
    for (const p of this.peers.values()) {
      const tr = p.pc.getTransceivers().find((t) => t.receiver.track.kind === "video")
      if (tr) await tr.sender.replaceTrack(track)
    }
  }

  private makePeer(peerId: string, userId: string, name: string): Peer {
    const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers })
    const view: PeerView = { peerId, userId, name, stream: new MediaStream(), muted: false, camera: false, screen: false, state: "new" }
    const peer: Peer = { pc, view, pendingIce: [] }
    pc.onicecandidate = (e) => {
      if (e.candidate?.type) this.seen.local.add(e.candidate.type)
      if (e.candidate) this.send({ t: "ice", from: this.peerId, to: peerId, candidate: e.candidate.toJSON() })
    }
    pc.ontrack = (e) => {
      if (!view.stream.getTracks().includes(e.track)) view.stream.addTrack(e.track)
      this.emit()
    }
    pc.onconnectionstatechange = () => {
      view.state = pc.connectionState
      if (pc.connectionState === "connected") void this.logRoute(pc)
      if (pc.connectionState === "failed") {
        console.warn("[call] couldn't connect", {
          mine: [...this.seen.local],
          theirs: [...this.seen.remote],
          relay: this.hasRelay(),
        })
        pc.restartIce()
      }
      this.emit()
    }
    this.peers.set(peerId, peer)
    return peer
  }

  private async attachLocal(pc: RTCPeerConnection, offering: boolean) {
    const audio = this.local?.getAudioTracks()[0] ?? null
    const video = this.screenTrack ?? this.camTrack
    if (offering) {
      pc.addTransceiver(audio ?? "audio", { direction: "sendrecv" })
      pc.addTransceiver(video ?? "video", { direction: "sendrecv" })
      return
    }
    for (const tr of pc.getTransceivers()) {
      tr.direction = "sendrecv"
      await tr.sender.replaceTrack(tr.receiver.track.kind === "audio" ? audio : video)
    }
  }

  private async onSignal(s: Signal) {
    if (this.closed || ("to" in s && s.to && s.to !== this.peerId) || s.from === this.peerId) return
    switch (s.t) {
      case "answered":
      case "declined":
      case "cancelled":
        this.opts.onControl?.(s)
        return
      case "hello":
      case "hello-ack": {
        if (!this.local) return // still ringing here
        const lower = this.peerId < s.from
        if (lower && !this.peers.has(s.from)) {
          const p = this.makePeer(s.from, s.userId, s.name)
          await this.attachLocal(p.pc, true)
          const offer = await p.pc.createOffer()
          await p.pc.setLocalDescription(offer)
          this.send({ t: "offer", from: this.peerId, to: s.from, sdp: offer, userId: this.opts.me.userId, name: this.opts.me.name })
        } else if (!lower && s.t === "hello") {
          // They offer to us.
          this.send({ t: "hello-ack", from: this.peerId, to: s.from, userId: this.opts.me.userId, name: this.opts.me.name })
        }
        this.sendState()
        return
      }
      case "offer": {
        if (!this.local) return
        const existing = this.peers.get(s.from)
        if (existing) existing.pc.close()
        const p = this.makePeer(s.from, s.userId, s.name)
        await p.pc.setRemoteDescription(s.sdp)
        await this.attachLocal(p.pc, false)
        const answer = await p.pc.createAnswer()
        await p.pc.setLocalDescription(answer)
        this.send({ t: "answer", from: this.peerId, to: s.from, sdp: answer, userId: this.opts.me.userId, name: this.opts.me.name })
        for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {})
        this.sendState()
        this.emit()
        return
      }
      case "answer": {
        const p = this.peers.get(s.from)
        if (!p || p.pc.signalingState !== "have-local-offer") return
        await p.pc.setRemoteDescription(s.sdp)
        for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {})
        return
      }
      case "ice": {
        const p = this.peers.get(s.from)
        const typ = /\btyp (\w+)/.exec(s.candidate.candidate || "")?.[1]
        if (typ) this.seen.remote.add(typ)
        if (!p) return
        if (!p.pc.remoteDescription) p.pendingIce.push(s.candidate)
        else await p.pc.addIceCandidate(s.candidate).catch(() => {})
        return
      }
      case "state": {
        const p = this.peers.get(s.from)
        if (!p) return
        Object.assign(p.view, { muted: s.muted, camera: s.camera, screen: s.screen })
        this.emit()
        return
      }
      case "bye": {
        const p = this.peers.get(s.from)
        if (!p) return
        p.pc.close()
        this.peers.delete(s.from)
        this.emit()
        return
      }
    }
  }
}
