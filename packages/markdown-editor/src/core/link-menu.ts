import type { LinkDetailEntry } from "./link-details.js"

export interface LinkMenuRect {
  top: number
  bottom: number
  left: number
  right: number
}

export interface LinkContextTarget {
  url: string
  label: string
  anchorRect: LinkMenuRect
  tapX?: number
  tapY?: number
  details?: LinkDetailEntry | null
}

export interface LinkMenuPosition {
  left: number
  top: number | null
  bottom: number | null
  maxHeight: number
  width: number
}

export const MOBILE_LINK_MENU_MEDIA_QUERY =
  "(max-width: 679px), (hover: none) and (pointer: coarse)"

const VIEWPORT_MARGIN = 12
const MENU_MAX_WIDTH = 300
const APPROX_MENU_HEIGHT = 256
const MIN_MENU_HEIGHT = 180
const ANCHOR_GAP = 8

/**
 * Compute viewport-clamped fixed coordinates for the mobile link context menu
 * so it opens near the tapped link without clipping off any screen edge.
 */
export function computeLinkMenuPosition(
  target: LinkContextTarget,
  viewport: { width: number; height: number },
): LinkMenuPosition {
  const vw = Math.max(240, viewport.width)
  const vh = Math.max(240, viewport.height)
  const width = Math.min(MENU_MAX_WIDTH, Math.max(200, vw - VIEWPORT_MARGIN * 2))

  const hasTapCoords =
    typeof target.tapX === "number" &&
    typeof target.tapY === "number" &&
    (target.tapX > 0 || target.tapY > 0)

  const anchorX = hasTapCoords
    ? (target.tapX as number)
    : (target.anchorRect.left + target.anchorRect.right) / 2
  const anchorTop = hasTapCoords
    ? Math.min(target.anchorRect.top, (target.tapY as number) - 10)
    : target.anchorRect.top
  const anchorBottom = hasTapCoords
    ? Math.max(anchorTop + 20, Math.min(target.anchorRect.bottom, (target.tapY as number) + 10))
    : target.anchorRect.bottom

  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN)
  const left = Math.round(Math.min(Math.max(VIEWPORT_MARGIN, anchorX - width / 2), maxLeft))

  const approxMenuHeight = target.details ? (target.details.image ? 420 : 330) : APPROX_MENU_HEIGHT

  const spaceBelow = vh - anchorBottom - VIEWPORT_MARGIN
  const spaceAbove = anchorTop - VIEWPORT_MARGIN
  const openAbove = spaceBelow < approxMenuHeight && spaceAbove > spaceBelow

  if (openAbove) {
    const rawBottom = Math.round(vh - anchorTop + ANCHOR_GAP)
    const bottom = Math.min(Math.max(VIEWPORT_MARGIN, rawBottom), vh - MIN_MENU_HEIGHT)
    const maxHeight = Math.max(MIN_MENU_HEIGHT, Math.round(vh - bottom - VIEWPORT_MARGIN))
    return { left, top: null, bottom, maxHeight, width }
  }

  const rawTop = Math.round(anchorBottom + ANCHOR_GAP)
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - MIN_MENU_HEIGHT - VIEWPORT_MARGIN)
  const top = Math.min(Math.max(VIEWPORT_MARGIN, rawTop), maxTop)
  const maxHeight = Math.max(MIN_MENU_HEIGHT, Math.round(vh - top - VIEWPORT_MARGIN))
  return { left, top, bottom: null, maxHeight, width }
}

export interface FloatingPopoverOptions {
  maxWidth?: number
  minWidth?: number
  approxHeight?: number
  minHeight?: number
  gap?: number
  preferAbove?: boolean
  align?: "center" | "start"
}

/**
 * Compute viewport-clamped fixed coordinates for a floating hovercard or editor pill
 * anchored to a DOMRect.
 */
export function computeFloatingPopoverPosition(
  anchorRect: LinkMenuRect,
  viewport: { width: number; height: number },
  options: FloatingPopoverOptions = {},
): LinkMenuPosition {
  const vw = Math.max(240, viewport.width)
  const vh = Math.max(240, viewport.height)
  const maxWidth = options.maxWidth ?? 336
  const minWidth = Math.min(options.minWidth ?? 200, vw - VIEWPORT_MARGIN * 2)
  const approxHeight = options.approxHeight ?? 220
  const minHeight = options.minHeight ?? 64
  const gap = options.gap ?? 8
  const preferAbove = options.preferAbove ?? false
  const align = options.align ?? "start"

  const width = Math.min(maxWidth, Math.max(minWidth, vw - VIEWPORT_MARGIN * 2))
  const anchorCenterX = (anchorRect.left + anchorRect.right) / 2
  const desiredLeft = align === "center" ? anchorCenterX - width / 2 : anchorRect.left
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN)
  const left = Math.round(Math.min(Math.max(VIEWPORT_MARGIN, desiredLeft), maxLeft))

  const spaceBelow = vh - anchorRect.bottom - VIEWPORT_MARGIN
  const spaceAbove = anchorRect.top - VIEWPORT_MARGIN
  const openAbove = preferAbove
    ? spaceAbove >= approxHeight || spaceAbove >= spaceBelow
    : spaceBelow < approxHeight && spaceAbove > spaceBelow

  if (openAbove) {
    const rawBottom = Math.round(vh - anchorRect.top + gap)
    const bottom = Math.min(Math.max(VIEWPORT_MARGIN, rawBottom), vh - minHeight)
    const maxHeight = Math.max(minHeight, Math.round(vh - bottom - VIEWPORT_MARGIN))
    return { left, top: null, bottom, maxHeight, width }
  }

  const rawTop = Math.round(anchorRect.bottom + gap)
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - minHeight - VIEWPORT_MARGIN)
  const top = Math.min(Math.max(VIEWPORT_MARGIN, rawTop), maxTop)
  const maxHeight = Math.max(minHeight, Math.round(vh - top - VIEWPORT_MARGIN))
  return { left, top, bottom: null, maxHeight, width }
}

export interface EditorLinkActionPositionOptions {
  paneRight: number
  isEndOfLine: boolean
  preferInlineRight: boolean
}

/**
 * Position the editor's "Get link details" pill inline to the right of end-of-line links
 * when horizontal room permits (avoiding overlap with adjacent link rows), otherwise above/below.
 */
export function computeEditorLinkActionPosition(
  anchorRect: LinkMenuRect,
  viewport: { width: number; height: number },
  options: EditorLinkActionPositionOptions,
): LinkMenuPosition {
  const vw = Math.max(240, viewport.width)
  const vh = Math.max(240, viewport.height)
  const inlineGap = 10
  const minInlineWidth = 172

  if (options.preferInlineRight && options.isEndOfLine) {
    const rightBound = Math.min(options.paneRight, vw - VIEWPORT_MARGIN)
    const availableRight = rightBound - (anchorRect.right + inlineGap)
    if (availableRight >= minInlineWidth) {
      const left = Math.round(anchorRect.right + inlineGap)
      const centerY = (anchorRect.top + anchorRect.bottom) / 2
      const top = Math.round(Math.min(Math.max(VIEWPORT_MARGIN, centerY - 16), vh - 44))
      return {
        left,
        top,
        bottom: null,
        maxHeight: Math.max(36, Math.round(vh - top - VIEWPORT_MARGIN)),
        width: Math.min(250, Math.round(availableRight)),
      }
    }
  }

  return computeFloatingPopoverPosition(anchorRect, viewport, {
    maxWidth: 250,
    minWidth: 164,
    approxHeight: 42,
    minHeight: 36,
    gap: 6,
    preferAbove: true,
    align: "start",
  })
}

/**
 * Determine whether a click/tap event should trigger the mobile link context menu.
 */
export function isPrimaryUnmodifiedClick(
  event: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}
