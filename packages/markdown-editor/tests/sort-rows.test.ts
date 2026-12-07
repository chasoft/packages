import { describe, expect, test } from "vitest"
import { sortSelectedRows } from "../src/core/sort-rows.js"

describe("sortSelectedRows", () => {
  test("sorts selected lines ascending on first toggle, then descending on second toggle", () => {
    const input = "cherry\napple\nbanana"
    const first = sortSelectedRows(input, 0, input.length)

    expect(first.changed).toBe(true)
    expect(first.direction).toBe("asc")
    expect(first.rowCount).toBe(3)
    expect(first.text).toBe("apple\nbanana\ncherry")
    expect(first.selectionStart).toBe(0)
    expect(first.selectionEnd).toBe("apple\nbanana\ncherry".length)

    const second = sortSelectedRows(first.text, first.selectionStart, first.selectionEnd)
    expect(second.changed).toBe(true)
    expect(second.direction).toBe("desc")
    expect(second.text).toBe("cherry\nbanana\napple")
    expect(second.selectionStart).toBe(0)
    expect(second.selectionEnd).toBe("cherry\nbanana\napple".length)
  })

  test("expands partial line selections to full lines while preserving surrounding text", () => {
    const input = "Header\nzebra\nApple\nmango\nFooter"
    const start = input.indexOf("bra")
    const end = input.indexOf("ngo") + 1

    const res = sortSelectedRows(input, start, end)
    expect(res.changed).toBe(true)
    expect(res.direction).toBe("asc")
    expect(res.rowCount).toBe(3)
    expect(res.text).toBe("Header\nApple\nmango\nzebra\nFooter")
    expect(res.text.slice(res.selectionStart, res.selectionEnd)).toBe("Apple\nmango\nzebra")
  })

  test("does not spill into the following line when selection ends right after a newline", () => {
    const input = "c\na\nb\nd"
    // Selection covers "c\na\nb\n"
    const res = sortSelectedRows(input, 0, 6)
    expect(res.changed).toBe(true)
    expect(res.rowCount).toBe(3)
    expect(res.text).toBe("a\nb\nc\nd")
    expect(res.selectionStart).toBe(0)
    expect(res.selectionEnd).toBe(6)

    // Second click flips those exact 3 rows to DESC without touching "d"
    const res2 = sortSelectedRows(res.text, res.selectionStart, res.selectionEnd)
    expect(res2.changed).toBe(true)
    expect(res2.direction).toBe("desc")
    expect(res2.text).toBe("c\nb\na\nd")
  })

  test("uses natural numeric sorting", () => {
    const input = "- Item 10\n- Item 2\n- Item 1"
    const res = sortSelectedRows(input, 0, input.length)
    expect(res.changed).toBe(true)
    expect(res.text).toBe("- Item 1\n- Item 2\n- Item 10")
  })

  test("supports backward selection ranges", () => {
    const input = "b\na\nc"
    const res = sortSelectedRows(input, input.length, 0)
    expect(res.changed).toBe(true)
    expect(res.text).toBe("a\nb\nc")
  })

  test("returns changed=false for collapsed cursor or single-line selection", () => {
    const input = "alpha\nbeta"
    const collapsed = sortSelectedRows(input, 2, 2)
    expect(collapsed.changed).toBe(false)
    expect(collapsed.reason).toBe("single-line")
    expect(collapsed.text).toBe(input)

    const singleLine = sortSelectedRows(input, 0, 5)
    expect(singleLine.changed).toBe(false)
    expect(singleLine.reason).toBe("single-line")

    const singleLineWithNewline = sortSelectedRows(input, 0, 6)
    expect(singleLineWithNewline.changed).toBe(false)
    expect(singleLineWithNewline.reason).toBe("single-line")
  })

  test("returns changed=false when all selected lines are identical", () => {
    const input = "same\nsame\nsame"
    const res = sortSelectedRows(input, 0, input.length)
    expect(res.changed).toBe(false)
    expect(res.reason).toBe("identical")
  })
})
