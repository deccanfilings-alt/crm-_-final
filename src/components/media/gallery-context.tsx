"use client"

import { createContext, useContext } from "react"

/** Lets a message open the chat's full-screen viewer at one of its photos/videos (by GalleryItem.key). */
export const MediaGalleryContext = createContext<{ open: (key: string) => void } | null>(null)

export function useMediaGallery() {
  return useContext(MediaGalleryContext)
}
