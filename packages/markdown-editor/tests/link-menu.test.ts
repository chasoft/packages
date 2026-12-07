import { describe, expect, test } from "vitest"
import {
  computeEditorLinkActionPosition,
  computeFloatingPopoverPosition,
  computeLinkMenuPosition,
  isPrimaryUnmodifiedClick,
} from "../src/core/link-menu.js"

describe("computeLinkMenuPosition", () => {
  test("opens below link and clamps horizontally within narrow mobile viewport", () => {
    const pos = computeLinkMenuPosition(
      {
        url: "https://example.com/article",
        label: "article",
        anchorRect: { top: 120, bottom: 140, left: 10, right: 90 },
        tapX: 20,
        tapY: 130,
      },
      { width: 390, height: 844 },
    )

    expect(pos.width).toBe(300)
    expect(pos.left).toBe(12)
    expect(pos.top).toBe(148)
    expect(pos.bottom).toBeNull()
    expect(pos.maxHeight).toBe(844 - 148 - 12)
  })

  test("clamps right edge when tapped near right side of screen", () => {
    const pos = computeLinkMenuPosition(
      {
        url: "https://example.com",
        label: "Example",
        anchorRect: { top: 200, bottom: 220, left: 320, right: 380 },
        tapX: 375,
        tapY: 210,
      },
      { width: 390, height: 844 },
    )

    expect(pos.left).toBe(390 - 300 - 12)
    expect(pos.top).toBe(228)
    expect(pos.bottom).toBeNull()
  })

  test("flips above link when near bottom of viewport", () => {
    const pos = computeLinkMenuPosition(
      {
        url: "https://example.com",
        label: "Example",
        anchorRect: { top: 760, bottom: 782, left: 120, right: 240 },
        tapX: 180,
        tapY: 770,
      },
      { width: 390, height: 844 },
    )

    expect(pos.top).toBeNull()
    expect(pos.bottom).toBe(844 - 760 + 8)
    expect(pos.maxHeight).toBeGreaterThanOrEqual(180)
  })

  test("falls back to anchorRect center when tap coordinates are 0 (keyboard activation)", () => {
    const pos = computeLinkMenuPosition(
      {
        url: "https://example.com",
        label: "Example",
        anchorRect: { top: 300, bottom: 324, left: 140, right: 260 },
        tapX: 0,
        tapY: 0,
      },
      { width: 390, height: 844 },
    )

    expect(pos.left).toBe(50)
    expect(pos.top).toBe(332)
    expect(pos.bottom).toBeNull()
  })

  test("flips above earlier when link details block makes the mobile menu taller", () => {
    const pos = computeLinkMenuPosition(
      {
        url: "https://example.com",
        label: "Example",
        anchorRect: { top: 480, bottom: 500, left: 40, right: 160 },
        tapX: 100,
        tapY: 490,
        details: {
          url: "https://example.com",
          title: "Example Site",
          description: "Detailed summary",
          image: "https://cdn.example.com/media/og.webp",
        },
      },
      { width: 390, height: 844 },
    )

    expect(pos.top).toBeNull()
    expect(pos.bottom).toBe(844 - 480 + 8)
  })
})

describe("computeFloatingPopoverPosition", () => {
  test("positions above when preferAbove is true and space permits, or flips below near top", () => {
    const above = computeFloatingPopoverPosition(
      { top: 240, bottom: 260, left: 100, right: 260 },
      { width: 1200, height: 800 },
      { maxWidth: 240, minWidth: 160, approxHeight: 44, preferAbove: true },
    )
    expect(above.top).toBeNull()
    expect(above.bottom).toBe(800 - 240 + 8)
    expect(above.left).toBe(100)

    const flippedBelow = computeFloatingPopoverPosition(
      { top: 24, bottom: 44, left: 100, right: 260 },
      { width: 1200, height: 800 },
      { maxWidth: 240, minWidth: 160, approxHeight: 44, preferAbove: true },
    )
    expect(flippedBelow.top).toBe(52)
    expect(flippedBelow.bottom).toBeNull()
  })
})

describe("computeEditorLinkActionPosition", () => {
  test("places pill inline to the right on end-of-line links when room permits", () => {
    const pos = computeEditorLinkActionPosition(
      { top: 180, bottom: 202, left: 120, right: 320 },
      { width: 1200, height: 800 },
      { paneRight: 780, isEndOfLine: true, preferInlineRight: true },
    )

    expect(pos.left).toBe(330)
    expect(pos.top).toBe(175)
    expect(pos.bottom).toBeNull()
  })

  test("falls back above the link when text follows or horizontal room is tight", () => {
    const inlineMidLine = computeEditorLinkActionPosition(
      { top: 180, bottom: 202, left: 120, right: 320 },
      { width: 1200, height: 800 },
      { paneRight: 780, isEndOfLine: false, preferInlineRight: true },
    )
    expect(inlineMidLine.top).toBeNull()
    expect(inlineMidLine.bottom).toBe(800 - 180 + 6)

    const longUrl = computeEditorLinkActionPosition(
      { top: 180, bottom: 202, left: 120, right: 700 },
      { width: 1200, height: 800 },
      { paneRight: 780, isEndOfLine: true, preferInlineRight: true },
    )
    expect(longUrl.top).toBeNull()
    expect(longUrl.bottom).toBe(800 - 180 + 6)
  })
})

describe("isPrimaryUnmodifiedClick", () => {
  test("returns true for plain primary tap/click", () => {
    expect(
      isPrimaryUnmodifiedClick({
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe(true)
  })

  test("returns false for modified or secondary clicks", () => {
    expect(
      isPrimaryUnmodifiedClick({
        button: 0,
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe(false)
    expect(
      isPrimaryUnmodifiedClick({
        button: 2,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
      }),
    ).toBe(false)
  })
})
