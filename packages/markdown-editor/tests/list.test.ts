import { describe, expect, test } from "vitest"
import { toggleNumberedListLines } from "../src/core/list.js"

describe("toggleNumberedListLines", () => {
  test("numbers multiple selected lines sequentially (1., 2., 3.) and toggles off", () => {
    const md = "first\nsecond\nthird"
    const res = toggleNumberedListLines(md, 0, md.length)
    expect(res.text).toBe("1. first\n2. second\n3. third")
    expect(res.selectionStart).toBe(0)
    expect(res.selectionEnd).toBe(res.text.length)

    const off = toggleNumberedListLines(res.text, res.selectionStart, res.selectionEnd)
    expect(off.text).toBe(md)
  })

  test("continues numbering from preceding numbered line", () => {
    const md = "1. one\ntwo\nthree"
    const start = md.indexOf("two")
    const res = toggleNumberedListLines(md, start, md.length)
    expect(res.text).toBe("1. one\n2. two\n3. three")
  })

  test("skips blank lines in multi-line selection", () => {
    const md = "alpha\n\nbeta"
    const res = toggleNumberedListLines(md, 0, md.length)
    expect(res.text).toBe("1. alpha\n\n2. beta")
  })

  test("converts bullet/task list lines cleanly to numbered list", () => {
    const md = "- a\n- [ ] b\n* c"
    const res = toggleNumberedListLines(md, 0, md.length)
    expect(res.text).toBe("1. a\n2. b\n3. c")
  })

  test("handles single empty line and places caret after 1. ", () => {
    const res = toggleNumberedListLines("", 0, 0)
    expect(res.text).toBe("1. ")
    expect(res.selectionStart).toBe(3)
    expect(res.selectionEnd).toBe(3)
  })

  test("ignores trailing newline at end of selection", () => {
    const md = "one\ntwo\nthree"
    const res = toggleNumberedListLines(md, 0, md.indexOf("three"))
    expect(res.text).toBe("1. one\n2. two\nthree")
  })
})
