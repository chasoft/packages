import { describe, expect, it } from "vitest"
import { findMentionMatch, foldAccents } from "../src/core/mentions"

describe("findMentionMatch", () => {
  it("matches a trigger at the start or after whitespace", () => {
    expect(findMentionMatch("@an", 3)).toEqual({ start: 0, query: "an" })
    expect(findMentionMatch("hi @an", 6)).toEqual({ start: 3, query: "an" })
    expect(findMentionMatch("hi\n@", 4)).toEqual({ start: 3, query: "" })
  })

  it("ignores a trigger inside a word such as an email address", () => {
    expect(findMentionMatch("me@example", 10)).toBeNull()
  })

  it("closes once the query contains whitespace or the caret leaves it", () => {
    expect(findMentionMatch("@an binh", 8)).toBeNull()
    expect(findMentionMatch("@an binh", 3)).toEqual({ start: 0, query: "an" })
  })

  it("supports a custom trigger and rejects an overlong query", () => {
    expect(findMentionMatch("a #tag", 6, "#")).toEqual({ start: 2, query: "tag" })
    expect(findMentionMatch(`@${"x".repeat(41)}`, 42)).toBeNull()
  })
})

describe("foldAccents", () => {
  it("lowercases and strips accents", () => {
    expect(foldAccents("Ân Đặng")).toBe("an dang")
  })
})
