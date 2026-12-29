"use client"

// Photos and videos in a message, WhatsApp style: one photo keeps its shape
// (grey placeholder of the right size while it loads); several become a
// 2×2 grid with "+N" on the last tile. Tap opens the full-screen viewer.

import React, { useState } from "react"
import { ImageOff, Play } from "lucide-react"
import { cn } from "@/lib/utils"
import { albumTiles, tileAspect } from "@/lib/media/gallery"

export interface GridTile {
  key: string
  kind: "image" | "video"
  /** Small copy if there is one, else the full file. */
  src: string
  name: string
  width?: number | null
  height?: number | null
}

function Tile({ tile, single, more, onOpen }: { tile: GridTile; single: boolean; more: number; onOpen: () => void }) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading")
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "group/tile relative block overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        single ? "w-full rounded-xl" : "aspect-square rounded-md",
      )}
      style={single ? { aspectRatio: String(tileAspect(tile.width, tile.height)) } : undefined}
      aria-label={more > 0 ? `Open ${more} more photos` : `Open ${tile.kind === "video" ? "video" : "photo"} ${tile.name}`}
    >
      {state === "loading" && <span className="absolute inset-0 animate-pulse bg-muted-foreground/10" />}
      {state === "error" ? (
        <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
          <ImageOff className="h-6 w-6" />
        </span>
      ) : tile.kind === "video" ? (
        <video
          src={`${tile.src}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          onLoadedData={() => setState("ready")}
          onError={() => setState("error")}
          className="h-full w-full object-cover"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={tile.src}
          alt={tile.name}
          loading="lazy"
          draggable={false}
          onLoad={() => setState("ready")}
          onError={() => setState("error")}
          className={cn("h-full w-full object-cover transition-transform duration-200 group-hover/tile:scale-[1.02]", state === "ready" ? "opacity-100" : "opacity-0")}
        />
      )}
      {tile.kind === "video" && state !== "error" && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white">
            <Play className="h-5 w-5 translate-x-px" />
          </span>
        </span>
      )}
      {more > 0 && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-2xl font-semibold text-white">+{more}</span>
      )}
    </button>
  )
}

export function PhotoGrid({ tiles, onOpen, className }: { tiles: GridTile[]; onOpen: (key: string) => void; className?: string }) {
  if (tiles.length === 0) return null
  const { shown, more } = albumTiles(tiles.length)
  const single = tiles.length === 1
  return (
    <div className={cn(single ? "w-64 max-w-full sm:w-72" : "grid w-64 max-w-full grid-cols-2 gap-1 sm:w-72", className)}>
      {tiles.slice(0, shown).map((t, k) => (
        <Tile key={t.key} tile={t} single={single} more={k === shown - 1 ? more : 0} onOpen={() => onOpen(t.key)} />
      ))}
    </div>
  )
}
