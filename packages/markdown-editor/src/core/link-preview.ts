import type { Attachment } from "svelte/attachments"
import { extractLinkDetailsFromAnchor, type LinkDetailEntry } from "./link-details.js"
import {
  isPrimaryUnmodifiedClick,
  type LinkContextTarget,
  type LinkMenuRect,
  MOBILE_LINK_MENU_MEDIA_QUERY,
} from "./link-menu.js"

export interface LinkHoverTarget {
  details: LinkDetailEntry
  anchorRect: LinkMenuRect
}

export function isMobileLinkInteractionMode(): boolean {
  if (typeof window === "undefined") return false
  return window.matchMedia(MOBILE_LINK_MENU_MEDIA_QUERY).matches
}

export function formatLinkDisplayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

export function buildLinkContextTarget(
  e: MouseEvent,
  linkEl: HTMLAnchorElement,
): LinkContextTarget {
  const rect = linkEl.getBoundingClientRect()
  return {
    url: linkEl.href,
    label: (linkEl.textContent || "").trim(),
    anchorRect: {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
    },
    tapX: e.clientX,
    tapY: e.clientY,
    details: extractLinkDetailsFromAnchor(linkEl),
  }
}

export interface LinkHoverControllerOptions {
  isDisabled?: () => boolean
  openDelayMs?: number
  closeDelayMs?: number
  onChange: (target: LinkHoverTarget | null) => void
}

export interface LinkHoverController {
  attachContainer: Attachment<HTMLElement>
  handleCardEnter: () => void
  handleCardLeave: () => void
  dismiss: () => void
}

/**
 * Shared desktop hover/focus preview controller for rendered note containers.
 * Supports WCAG 1.4.13 (hoverable, dismissible, persistent) and skips mobile touch mode.
 */
export function createLinkHoverController(
  options: LinkHoverControllerOptions,
): LinkHoverController {
  const openDelayMs = options.openDelayMs ?? 140
  const closeDelayMs = options.closeDelayMs ?? 170

  let activeAnchor: HTMLAnchorElement | null = null
  let isCardOpen = false
  let isPointerInCard = false
  let openTimer: ReturnType<typeof setTimeout> | null = null
  let closeTimer: ReturnType<typeof setTimeout> | null = null

  function clearOpenTimer() {
    if (openTimer) {
      clearTimeout(openTimer)
      openTimer = null
    }
  }

  function clearCloseTimer() {
    if (closeTimer) {
      clearTimeout(closeTimer)
      closeTimer = null
    }
  }

  function emit(next: LinkHoverTarget | null) {
    isCardOpen = next !== null
    options.onChange(next)
  }

  function dismiss() {
    clearOpenTimer()
    clearCloseTimer()
    activeAnchor = null
    isPointerInCard = false
    if (isCardOpen) {
      emit(null)
    }
  }

  function scheduleClose() {
    clearOpenTimer()
    clearCloseTimer()
    closeTimer = setTimeout(() => {
      closeTimer = null
      if (!isPointerInCard) {
        activeAnchor = null
        emit(null)
      }
    }, closeDelayMs)
  }

  function showForAnchor(anchor: HTMLAnchorElement, immediate = false) {
    if (options.isDisabled?.() || isMobileLinkInteractionMode()) return
    const details = extractLinkDetailsFromAnchor(anchor)
    if (!details) return

    clearCloseTimer()
    if (activeAnchor === anchor && isCardOpen) return

    clearOpenTimer()
    activeAnchor = anchor

    const openNow = () => {
      openTimer = null
      if (!anchor.isConnected || options.isDisabled?.() || isMobileLinkInteractionMode()) {
        dismiss()
        return
      }
      const rect = anchor.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      emit({
        details,
        anchorRect: {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
        },
      })
    }

    if (immediate || isCardOpen) {
      openNow()
    } else {
      openTimer = setTimeout(openNow, openDelayMs)
    }
  }

  const attachContainer: Attachment<HTMLElement> = (node) => {
    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return
      const target = e.target as Element | null
      const anchor = target?.closest?.('a[data-link-details="true"]') as HTMLAnchorElement | null
      if (!anchor || !node.contains(anchor)) return
      showForAnchor(anchor)
    }

    const onPointerOut = (e: PointerEvent) => {
      if (e.pointerType === "touch") return
      if (!activeAnchor) return
      const related = e.relatedTarget as Node | null
      if (related && activeAnchor.contains(related)) return
      scheduleClose()
    }

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Element | null
      const anchor = target?.closest?.('a[data-link-details="true"]') as HTMLAnchorElement | null
      if (!anchor || !node.contains(anchor)) return
      if (typeof anchor.matches === "function" && !anchor.matches(":focus-visible")) return
      showForAnchor(anchor, true)
    }

    const onFocusOut = (e: FocusEvent) => {
      if (!activeAnchor) return
      const related = e.relatedTarget as Node | null
      if (related && activeAnchor.contains(related)) return
      scheduleClose()
    }

    const onClick = (e: MouseEvent) => {
      if (isPrimaryUnmodifiedClick(e)) {
        dismiss()
      }
    }

    const onScroll = () => {
      if (isCardOpen) dismiss()
    }

    node.addEventListener("pointerover", onPointerOver)
    node.addEventListener("pointerout", onPointerOut)
    node.addEventListener("focusin", onFocusIn)
    node.addEventListener("focusout", onFocusOut)
    node.addEventListener("click", onClick)
    node.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("scroll", onScroll, { passive: true, capture: true })

    return () => {
      dismiss()
      node.removeEventListener("pointerover", onPointerOver)
      node.removeEventListener("pointerout", onPointerOut)
      node.removeEventListener("focusin", onFocusIn)
      node.removeEventListener("focusout", onFocusOut)
      node.removeEventListener("click", onClick)
      node.removeEventListener("scroll", onScroll)
      window.removeEventListener("scroll", onScroll, true)
    }
  }

  return {
    attachContainer,
    handleCardEnter: () => {
      isPointerInCard = true
      clearCloseTimer()
    },
    handleCardLeave: () => {
      isPointerInCard = false
      scheduleClose()
    },
    dismiss,
  }
}
