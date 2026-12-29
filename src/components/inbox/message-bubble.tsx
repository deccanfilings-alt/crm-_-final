"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { Message, MessageReaction } from "@/types";
import {
  Clock,
  Check,
  CheckCheck,
  XCircle,
  MapPin,
  LayoutTemplate,
  ImageOff,
  CornerDownLeft,
  ExternalLink,
  Globe,
} from "lucide-react";
import { format } from "date-fns";
import { PhotoGrid } from "@/components/media/photo-grid";
import { FileCard } from "@/components/media/file-card";
import { VoiceNote } from "@/components/media/voice-note";
import { useMediaGallery } from "@/components/media/gallery-context";
import { inboxMediaLinks } from "@/lib/inbox/media";
import { ReplyQuote } from "./reply-quote";
import { MessageReactions } from "./message-reactions";
import { Ban, EyeOff, Lock, PencilLine } from "lucide-react";

interface MessageBubbleProps {
  message: Message;
  /** Pre-computed quote info for messages that reply to another. */
  reply?: { authorLabel: string; preview: string } | null;
  reactions?: MessageReaction[];
  currentUserId?: string;
  onToggleReaction?: (emoji: string) => void;
  /** Set when the message was hidden ("Delete for me"); only admins see these. */
  hiddenByName?: string;
}

function formatErrorMessage(errorDetails?: Message["error_details"]): string {
  if (!errorDetails) return "Message failed to send";
  if (typeof errorDetails === "string") return errorDetails;

  const code = errorDetails.code;
  const numCode =
    typeof code === "number"
      ? code
      : typeof code === "string"
        ? parseInt(code, 10)
        : undefined;

  if (numCode === 131047) {
    return "24-hour service window closed. A pre-approved WhatsApp template is required to message this customer.";
  }
  if (numCode === 131026) {
    return "Message undeliverable. The customer phone number cannot receive WhatsApp messages.";
  }
  if (numCode === 132000) {
    return "Template parameter mismatch. The template variables do not match Meta's approved schema.";
  }
  if (numCode === 130429 || numCode === 80007) {
    return "WhatsApp Cloud API rate limit exceeded. Please wait a moment and try again.";
  }
  if (numCode === 100 || numCode === 33) {
    return (
      errorDetails.details ||
      errorDetails.message ||
      "Invalid parameter or resource does not exist on WhatsApp."
    );
  }

  return (
    errorDetails.details ||
    errorDetails.message ||
    errorDetails.title ||
    `Delivery failed (code: ${code || "unknown"})`
  );
}

function StatusIcon({
  status,
  errorDetails,
}: {
  status: Message["status"];
  errorDetails?: Message["error_details"];
}) {
  switch (status) {
    case "sending":
      return <Clock className="h-3 w-3 text-muted-foreground" />;
    case "sent":
      return <Check className="h-3 w-3 text-muted-foreground" />;
    case "delivered":
      return <CheckCheck className="h-3 w-3 text-muted-foreground" />;
    case "read":
      return <CheckCheck className="h-3 w-3 text-blue-400" />;
    case "failed": {
      const errorMsg = formatErrorMessage(errorDetails);
      return (
        <span title={errorMsg} className="cursor-help inline-flex items-center">
          <XCircle className="h-3.5 w-3.5 text-red-500 hover:text-red-400" />
        </span>
      );
    }
    default:
      return null;
  }
}

function MediaUnavailable({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <ImageOff className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span>{label} unavailable</span>
    </div>
  );
}

/** Photo or video in a message: tap opens the full-screen viewer (← / → through the chat). */
function InboxMediaTile({ message, kind, src }: { message: Message; kind: "image" | "video"; src: string }) {
  const gallery = useMediaGallery();
  return (
    <PhotoGrid
      tiles={[{ key: message.id, kind, src, name: kind === "image" ? "Photo" : "Video" }]}
      onOpen={(key) => (gallery ? gallery.open(key) : window.open(src, "_blank", "noopener"))}
    />
  );
}

function MessageContent({ message }: { message: Message }) {
  // Sent chat-media files live in a private bucket; point at the
  // signed-URL route. Inbound and external links are unchanged.
  const links = inboxMediaLinks(message);
  const mediaUrl = links?.view;
  const isAgent = message.sender_type === "agent" || message.sender_type === "bot";

  switch (message.content_type) {
    case "text":
      return (
        <p className="whitespace-pre-wrap break-words text-sm">
          {message.content_text}
        </p>
      );

    case "image":
    case "video": {
      const label = message.content_type === "image" ? "Image" : "Video";
      return (
        <div>
          {mediaUrl ? (
            <InboxMediaTile message={message} kind={message.content_type} src={mediaUrl} />
          ) : (
            <MediaUnavailable label={label} />
          )}
          {message.content_text && (
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">
              {message.content_text}
            </p>
          )}
        </div>
      );
    }

    case "audio":
      return links ? (
        <VoiceNote src={links.view} downloadUrl={links.download} label="Voice message" onPrimary={isAgent} />
      ) : (
        <MediaUnavailable label="Audio" />
      );

    case "document": {
      if (!links) {
        return <MediaUnavailable label={message.content_text || "Document"} />;
      }
      return (
        <FileCard
          name={links.name}
          openUrl={links.view}
          downloadUrl={links.download}
          onPrimary={isAgent}
        />
      );
    }

    case "template":
      return (
        <div>
          <span className="mb-1 inline-flex items-center gap-1 rounded bg-primary/20 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            <LayoutTemplate className="h-3 w-3" />
            Template
          </span>
          {message.content_text && (
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">
              {message.content_text}
            </p>
          )}
        </div>
      );

    case "location": {
      const rawText = message.content_text || "Location shared";
      const coordMatch = rawText.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
      const lat = coordMatch ? coordMatch[1] : null;
      const lng = coordMatch ? coordMatch[2] : null;
      const mapUrl = lat && lng 
        ? `https://www.google.com/maps?q=${lat},${lng}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(rawText)}`;

      const cleanText = rawText.replace(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/, "").replace(/-\s*$/, "").trim();

      return (
        <div className={cn(
          "flex flex-col gap-2.5 min-w-[220px] max-w-xs rounded-xl p-3 border shadow-sm transition-colors",
          isAgent 
            ? "bg-primary-foreground/10 border-primary-foreground/20 text-primary-foreground" 
            : "bg-background/80 border-border text-foreground"
        )}>
          <div className="flex items-start gap-2.5">
            <div className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg shadow-sm",
              isAgent ? "bg-primary-foreground/20 text-primary-foreground" : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            )}>
              <MapPin className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-xs font-semibold block truncate">
                {cleanText || "Shared Location"}
              </span>
              {lat && lng ? (
                <span className={cn("text-[11px] font-mono block truncate", isAgent ? "text-primary-foreground/80" : "text-muted-foreground")}>
                  {lat}, {lng}
                </span>
              ) : (
                <span className={cn("text-[11px] block truncate", isAgent ? "text-primary-foreground/80" : "text-muted-foreground")}>
                  GPS Location Pin
                </span>
              )}
            </div>
          </div>
          <a
            href={mapUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "flex items-center justify-center gap-1.5 w-full py-1.5 px-3 rounded-lg text-xs font-medium transition-colors shadow-sm",
              isAgent
                ? "bg-primary-foreground text-primary hover:bg-primary-foreground/90"
                : "bg-emerald-600 hover:bg-emerald-700 text-white"
            )}
          >
            <span>Open in Google Maps</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      );
    }

    case "interactive": {
      // Customer tapped a reply button or list row on a message the bot
      // sent. We show the tapped option's title (already in content_text,
      // set by parseMessageContent in the webhook) with a small affordance
      // so agents reading the inbox can tell at a glance that this is a
      // tap rather than the customer typing the same words.
      return (
        <div className="flex flex-col gap-0.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            <CornerDownLeft className="h-3 w-3" />
            Button reply
          </span>
          <p className="whitespace-pre-wrap break-words text-sm">
            {message.content_text || "[Interactive reply]"}
          </p>
        </div>
      );
    }

    default:
      return (
        <p className="whitespace-pre-wrap break-words text-sm">
          {message.content_text || "[Unsupported message type]"}
        </p>
      );
  }
}

export function MessageBubble({
  message,
  reply,
  reactions,
  currentUserId,
  onToggleReaction,
  hiddenByName,
}: MessageBubbleProps) {
  const isAgent = message.sender_type === "agent" || message.sender_type === "bot";
  const time = format(new Date(message.created_at), "HH:mm");
  const isRevoked = Boolean(message.revoked_at);
  const metaTone = message.is_internal
    ? "text-yellow-600/70 dark:text-yellow-400/70"
    : isAgent
      ? "text-primary-foreground/70"
      : "text-muted-foreground";

  // Row alignment + width cap are owned by <MessageActions> so its hover
  // group matches the bubble's content area, not the full row.
  return (
    <div
      id={`inbox-msg-${message.id}`}
      className={cn(
        "flex flex-col rounded-lg transition-colors duration-700",
        isAgent ? "items-end" : "items-start",
        hiddenByName && "opacity-50",
      )}
    >
      {hiddenByName && (
        <div className="mb-0.5 flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
          <EyeOff className="h-3 w-3" />
          Deleted for the team by {hiddenByName}
        </div>
      )}
      <div
        className={cn(
          "relative rounded-2xl px-3 py-2",
          message.is_internal
            ? "rounded-br-md bg-yellow-100 text-yellow-900 border border-yellow-300 dark:bg-yellow-900/40 dark:text-yellow-100 dark:border-yellow-700"
            : isAgent
              ? "rounded-br-md bg-primary text-primary-foreground"
              : "rounded-bl-md bg-muted text-foreground",
        )}
      >
        {message.is_internal && (
          <div className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-yellow-600 dark:text-yellow-400">
            <Lock className="h-3 w-3" />
            Internal Note
          </div>
        )}
        {message.origin === "website" && (
          <div
            className={cn("mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide", metaTone)}
            title="Sent by the website, not by a team member"
          >
            <Globe className="h-3 w-3" />
            Website{message.website_order_id ? ` · Order #${message.website_order_id}` : ""}
          </div>
        )}
        {message.correction_of_message_id && (
          <div className={cn("mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide", metaTone)}>
            <PencilLine className="h-3 w-3" />
            Correction
          </div>
        )}
        {reply && (
          <ReplyQuote
            authorLabel={reply.authorLabel}
            preview={reply.preview}
            onPrimary={isAgent}
          />
        )}
        {isRevoked ? (
          <p className="flex items-center gap-1.5 text-sm italic text-muted-foreground">
            <Ban className="h-3.5 w-3.5" />
            The client deleted this message
          </p>
        ) : (
          <MessageContent message={message} />
        )}
        <div
          className={cn(
            "mt-1 flex items-center gap-1",
            isAgent ? "justify-end" : "justify-start",
          )}
        >
          {message.corrected_at && (
            <span className={cn("text-[10px] italic", metaTone)} title="A correction was sent for this message">
              Corrected
            </span>
          )}
          {message.edited_at && !isRevoked && (
            <span
              className={cn("text-[10px] italic", metaTone)}
              title={message.original_content_text ? `Original: ${message.original_content_text}` : "Edited by the client"}
            >
              Edited
            </span>
          )}
          <span className={cn("ml-2 text-[10px]", metaTone)}>
            {time}
          </span>
          {isAgent && !message.is_internal && (
            <span className="ml-1">
              <StatusIcon
                status={message.status}
                errorDetails={message.error_details}
              />
            </span>
          )}
        </div>
        {message.status === "failed" && (
          <div className="mt-1.5 flex items-start gap-1 rounded bg-destructive/15 border border-destructive/25 px-2 py-1 text-[11px] text-destructive dark:text-red-300">
            <span className="font-semibold shrink-0">Failed:</span>
            <span className="break-words">
              {formatErrorMessage(message.error_details)}
            </span>
          </div>
        )}
      </div>
      {reactions && reactions.length > 0 && onToggleReaction && (
        <MessageReactions
          reactions={reactions}
          currentUserId={currentUserId}
          onToggle={onToggleReaction}
        />
      )}
    </div>
  );
}
