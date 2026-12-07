import { describe, expect, test } from "vitest"
import {
  commitTable,
  createTableText,
  deleteColumn,
  deleteRow,
  findTableAt,
  fixTable,
  formatCompactTable,
  formatTable,
  insertColumn,
  insertRow,
  insertTableLineBreak,
  moveColumn,
  moveRow,
  nextCell,
  removeTable,
  setColumnAlign,
  sortByColumn,
  splitRowRanges,
  textToTableText,
  toggleTableCellPrefix,
} from "../src/core/table.js"

const SAMPLE = "intro\n\n| a | b |\n|---|:-:|\n| 1 | 2 |\n| 3 | 4 |\n\noutro"

function at(text: string, needle: string) {
  const idx = text.indexOf(needle)
  const m = findTableAt(text, idx)
  if (!m) throw new Error("no table")
  return m
}

describe("markdownTable", () => {
  test("splits rows with escaped pipes and code", () => {
    expect(splitRowRanges("| a \\| b | `c|d` | e |").map((c) => c.text)).toEqual([
      "a \\| b",
      "`c|d`",
      "e",
    ])
    expect(splitRowRanges("a | b").map((c) => c.text)).toEqual(["a", "b"])
  })

  test("splits rows without breaking markdown images with size config", () => {
    expect(
      splitRowRanges(
        '| ![photo|small](https://example.com/a.png) | ![|200](b.png) | ![a \\] b|medium](c.png "t") |',
      ).map((c) => c.text),
    ).toEqual([
      "![photo|small](https://example.com/a.png)",
      "![|200](b.png)",
      '![a \\] b|medium](c.png "t")',
    ])
    expect(splitRowRanges("| ![not an image | still a pipe |").map((c) => c.text)).toEqual([
      "![not an image",
      "still a pipe",
    ])
  })

  test("finds table and cursor cell", () => {
    const m = at(SAMPLE, "4 |")
    expect(m.model.header).toEqual(["a", "b"])
    expect(m.model.aligns).toEqual(["none", "center"])
    expect(m.model.rows).toEqual([
      ["1", "2"],
      ["3", "4"],
    ])
    expect(m.cursor).toEqual({ row: 2, col: 1 })
    expect(findTableAt(SAMPLE, 0)).toBeNull()
  })

  test("ignores tables in fenced code", () => {
    expect(findTableAt("```\n| a |\n|---|\n| 1 |\n```", 8)).toBeNull()
  })

  test("formats and aligns", () => {
    const m = at(SAMPLE, "1 |")
    expect(formatTable(m.model)).toBe("| a   |  b  |\n| --- | :-: |\n| 1   |  2  |\n| 3   |  4  |")
  })

  test("row operations", () => {
    const m = at(SAMPLE, "1 |")
    const added = insertRow(m.model, m.cursor, "below")
    expect(added.model.rows.length).toBe(3)
    expect(added.target.row).toBe(2)
    expect(deleteRow(m.model, m.cursor).model.rows).toEqual([["3", "4"]])
    expect(moveRow(m.model, m.cursor, "down").model.rows[1]).toEqual(["1", "2"])
    const head = { row: 0, col: 0 }
    expect(deleteRow(m.model, head).model.rows.length).toBe(2)
  })

  test("column operations", () => {
    const m = at(SAMPLE, "1 |")
    const cur = { row: 1, col: 0 }
    expect(insertColumn(m.model, cur, "right").model.header.length).toBe(3)
    expect(deleteColumn(m.model, cur).model.header).toEqual(["b"])
    expect(moveColumn(m.model, cur, "right").model.header).toEqual(["b", "a"])
    expect(moveColumn(m.model, cur, "right").model.aligns).toEqual(["center", "none"])
    const single = deleteColumn(deleteColumn(m.model, cur).model, cur)
    expect(single.model.header.length).toBe(1)
    expect(setColumnAlign(m.model, cur, "right").model.aligns[0]).toBe("right")
  })

  test("sort numeric", () => {
    const model = { header: ["n"], aligns: ["none" as const], rows: [["10"], ["9"], ["100"]] }
    expect(sortByColumn(model, { row: 1, col: 0 }, "asc").model.rows).toEqual([
      ["9"],
      ["10"],
      ["100"],
    ])
    expect(sortByColumn(model, { row: 1, col: 0 }, "desc").model.rows[0]).toEqual(["100"])
  })

  test("fixes ragged tables", () => {
    const text = "a | b | c\n--|--\n1 |\n2 | 3 | 4 | 5"
    const m = findTableAt(text, 0)
    if (!m) throw new Error("no table")
    const fixed = fixTable(m.model, m.cursor)
    const out = commitTable(text, m, fixed.model, fixed.target).text
    const lines = out.split("\n")
    expect(new Set(lines.map((l) => l.length)).size).toBe(1)
    expect(lines[0]?.split("|").length).toBe(lines[3]?.split("|").length)
  })

  test("fixes and compacts tables containing images with size config", () => {
    const text =
      "| Image | Notes |\n|---|---|\n| ![photo|small](https://example.com/a.png) | hello |\n| ![|200](b.png) | world |"
    const m = at(text, "hello")
    expect(m.model.header).toEqual(["Image", "Notes"])
    expect(m.model.rows).toEqual([
      ["![photo|small](https://example.com/a.png)", "hello"],
      ["![|200](b.png)", "world"],
    ])
    expect(m.cursor).toEqual({ row: 1, col: 1 })

    const fixed = fixTable(m.model, m.cursor)
    const padded = commitTable(text, m, fixed.model, fixed.target)
    expect(padded.text).toBe(
      "| Image                                     | Notes |\n" +
        "| ----------------------------------------- | ----- |\n" +
        "| ![photo|small](https://example.com/a.png) | hello |\n" +
        "| ![|200](b.png)                            | world |",
    )

    const compacted = commitTable(text, m, fixed.model, fixed.target, { compact: true })
    expect(compacted.text).toBe(
      "|Image|Notes|\n" +
        "|-|-|\n" +
        "|![photo|small](https://example.com/a.png)|hello|\n" +
        "|![|200](b.png)|world|",
    )
  })

  test("supports all table actions when cells contain images with size config", () => {
    const text =
      "| Image | Notes |\n| --- | --- |\n| ![photo|small](a.png) | alpha |\n| ![|200](b.png) | beta |"
    // Caret placed directly on the size pipe inside ![photo|small]
    const m = at(text, "|small")
    expect(m.cursor).toEqual({ row: 1, col: 0 })

    // Column operations
    const insCol = insertColumn(m.model, m.cursor, "right")
    expect(commitTable(text, m, insCol.model, insCol.target, { compact: true }).text).toBe(
      "|Image|Column 3|Notes|\n" +
        "|-|-|-|\n" +
        "|![photo|small](a.png)||alpha|\n" +
        "|![|200](b.png)||beta|",
    )

    const movCol = moveColumn(m.model, m.cursor, "right")
    expect(commitTable(text, m, movCol.model, movCol.target, { compact: true }).text).toBe(
      "|Notes|Image|\n|-|-|\n|alpha|![photo|small](a.png)|\n|beta|![|200](b.png)|",
    )

    const delCol = deleteColumn(m.model, m.cursor)
    expect(commitTable(text, m, delCol.model, delCol.target, { compact: true }).text).toBe(
      "|Notes|\n|-|\n|alpha|\n|beta|",
    )

    // Row operations
    const insRow = insertRow(m.model, m.cursor, "below")
    expect(insRow.model.rows.length).toBe(3)
    expect(insRow.model.rows[0]?.[0]).toBe("![photo|small](a.png)")

    const movRow = moveRow(m.model, m.cursor, "down")
    expect(movRow.model.rows.map((r) => r[0])).toEqual(["![|200](b.png)", "![photo|small](a.png)"])

    const delRow = deleteRow(m.model, m.cursor)
    expect(delRow.model.rows).toEqual([["![|200](b.png)", "beta"]])

    // Align, sort, nextCell, removeTable
    const aligned = setColumnAlign(m.model, m.cursor, "center")
    expect(aligned.model.aligns).toEqual(["center", "none"])

    const sorted = sortByColumn(m.model, { row: 1, col: 1 }, "desc")
    expect(sorted.model.rows.map((r) => r[0])).toEqual(["![|200](b.png)", "![photo|small](a.png)"])

    const next = nextCell(m.model, m.cursor, false)
    expect(next.target).toEqual({ row: 1, col: 1 })

    expect(removeTable(text, m).text).toBe("")
  })

  test("formats compact table without padding and preserves alignment", () => {
    const formatted = formatCompactTable({
      header: ["Name", "Age", "City", "Score"],
      aligns: ["none", "right", "center", "left"],
      rows: [["Alice", "30", "New York", "99"]],
    })
    expect(formatted).toBe("|Name|Age|City|Score|\n|-|-:|:-:|:-|\n|Alice|30|New York|99|")
  })

  test("commit with compact option strips padding and places caret in target cell", () => {
    const padded = "intro\n\n| Name  | Age |\n| :---- | --: |\n| Alice |  30 |\n\noutro"
    const m = at(padded, "30")
    const fixed = fixTable(m.model, m.cursor)
    const res = commitTable(padded, m, fixed.model, fixed.target, { compact: true })
    expect(res.text).toBe("intro\n\n|Name|Age|\n|:-|-:|\n|Alice|30|\n\noutro")
    expect(res.text.slice(res.caret, res.caret + 2)).toBe("30")
  })

  test("commit puts caret in target cell", () => {
    const m = at(SAMPLE, "1 |")
    const op = insertRow(m.model, m.cursor, "below")
    const res = commitTable(SAMPLE, m, op.model, op.target)
    expect(res.text.startsWith("intro\n\n| a")).toBe(true)
    expect(res.text.endsWith("\n\noutro")).toBe(true)
    const line = res.text.slice(0, res.caret).split("\n").length - 1
    expect(res.text.split("\n")[line]?.startsWith("|")).toBe(true)
    expect(res.text.split("\n")[line]?.replaceAll(/[|\s]/g, "")).toBe("")
  })

  test("tab navigation appends a row at the end", () => {
    const m = at(SAMPLE, "4 |")
    const res = nextCell(m.model, m.cursor, false)
    expect(res.model.rows.length).toBe(3)
    expect(res.target).toEqual({ row: 3, col: 0 })
  })

  test("create and remove", () => {
    const { text, caret } = createTableText(2, 3)
    expect(text.split("\n").length).toBe(4)
    expect(text.slice(caret - 2, caret)).toBe("| ")
    const m = at(SAMPLE, "1 |")
    expect(removeTable(SAMPLE, m).text).toBe("intro\n\n\noutro")
  })
})

describe("textToTableText", () => {
  const t = (s: string) => textToTableText(s)?.text

  test("single line becomes header-only table", () => {
    expect(t("Name")).toBe("| Name |\n| ---- |")
  })
  test("first line header, rest rows (one column)", () => {
    expect(t("Fruit\napple\npear")).toBe("| Fruit |\n| ----- |\n| apple |\n| pear  |")
  })
  test("tab separated", () => {
    expect(t("a\tb\n1\t2")).toBe("| a   | b   |\n| --- | --- |\n| 1   | 2   |")
    expect(t("Image\tNotes\n![photo|small](a.png)\thello")).toBe(
      "| Image                 | Notes |\n| --------------------- | ----- |\n| ![photo|small](a.png) | hello |",
    )
  })
  test("csv with quotes", () => {
    expect(t('a,b\n"x, y",2')).toContain("| x, y | 2   |")
  })
  test("comma in a single line is not split", () => {
    expect(t("Hello, world")).toBe("| Hello, world |\n| ------------ |")
  })
  test("list markers stripped", () => {
    expect(t("- one\n- two")).toBe("| one |\n| --- |\n| two |")
  })
  test("existing markdown table is reformatted", () => {
    expect(t("|a|b|\n|:-|-:|\n|1|2|")).toBe("| a   |   b |\n| :-- | --: |\n| 1   |   2 |")
  })
  test("blank selection returns null", () => {
    expect(textToTableText("  \n ")).toBeNull()
  })
})

describe("toggleTableCellPrefix", () => {
  test("returns null outside a table", () => {
    const md = "plain text\n\n| a | b |\n| - | - |\n| 1 | 2 |"
    expect(toggleTableCellPrefix(md, 0, 0, "bullet")).toBeNull()
  })

  test("toggles bullet, number, task, heading, and quote on a single cell without altering row", () => {
    const md = "| Task | Note |\n| ---- | ---- |\n| milk | soon |"
    const caret = md.indexOf("milk") + 2 // "mi|lk"
    const must = (res: ReturnType<typeof toggleTableCellPrefix>) => {
      expect(res).not.toBeNull()
      if (!res) throw new Error("expected table edit")
      return res
    }

    const b = must(toggleTableCellPrefix(md, caret, caret, "bullet"))
    expect(b.text).toBe("| Task   | Note |\n| ------ | ---- |\n| - milk | soon |")
    expect(b.text.slice(b.selectionStart, b.selectionStart + 2)).toBe("lk")

    // Toggle off
    const off = must(toggleTableCellPrefix(b.text, b.selectionStart, b.selectionEnd, "bullet"))
    expect(off.text).toBe("| Task | Note |\n| ---- | ---- |\n| milk | soon |")
    expect(off.text.slice(off.selectionStart, off.selectionStart + 2)).toBe("lk")

    // Switch directly between bullet -> number -> task
    const num = must(toggleTableCellPrefix(b.text, b.selectionStart, b.selectionEnd, "number"))
    expect(num.text).toBe("| Task    | Note |\n| ------- | ---- |\n| 1. milk | soon |")

    const task = must(toggleTableCellPrefix(num.text, num.selectionStart, num.selectionEnd, "task"))
    expect(task.text).toBe("| Task       | Note |\n| ---------- | ---- |\n| - [ ] milk | soon |")

    // Heading & quote alter cell, not row
    const heading = must(toggleTableCellPrefix(md, caret, caret, "heading"))
    expect(heading.text).toBe("| Task     | Note |\n| -------- | ---- |\n| ### milk | soon |")

    const quote = must(toggleTableCellPrefix(md, caret, caret, "quote"))
    expect(quote.text).toBe("| Task   | Note |\n| ------ | ---- |\n| > milk | soon |")
  })

  test("handles empty cell and places caret after inserted prefix", () => {
    const md = "| Task | Note |\n| ---- | ---- |\n|      | soon |"
    const caret = md.indexOf("|      |") + 2

    const b = toggleTableCellPrefix(md, caret, caret, "bullet")
    expect(b).not.toBeNull()
    if (!b) return
    expect(b.text.split("\n")[2]?.startsWith("| - ")).toBe(true)
    expect(b.text.slice(b.selectionStart - 2, b.selectionStart)).toBe("- ")

    const off = toggleTableCellPrefix(b.text, b.selectionStart, b.selectionEnd, "bullet")
    expect(off?.text).toBe("| Task | Note |\n| ---- | ---- |\n|      | soon |")
  })

  test("toggles only targeted <br> segment or all selected <br> segments with auto-numbering", () => {
    const md = "| Items |\n| ----- |\n| alpha<br>beta<br>gamma |"
    const betaCaret = md.indexOf("beta") + 1
    const single = toggleTableCellPrefix(md, betaCaret, betaCaret, "bullet")
    expect(single?.text).toBe(
      "| Items                    |\n| ------------------------ |\n| alpha<br>- beta<br>gamma |",
    )

    const selStart = md.indexOf("alpha")
    const selEnd = md.indexOf("gamma") + 5
    const multi = toggleTableCellPrefix(md, selStart, selEnd, "number")
    expect(multi).not.toBeNull()
    if (!multi) return
    expect(multi.text).toBe(
      "| Items                           |\n| ------------------------------- |\n| 1. alpha<br>2. beta<br>3. gamma |",
    )

    // Toggle numbered list off across all selected segments
    const multiOff = toggleTableCellPrefix(
      multi.text,
      multi.selectionStart,
      multi.selectionEnd,
      "number",
    )
    expect(multiOff?.text).toBe(
      "| Items                  |\n| ---------------------- |\n| alpha<br>beta<br>gamma |",
    )
  })

  test("continues numbering from preceding <br> segment", () => {
    const md = "| Items |\n| ----- |\n| 1. one<br>two |"
    const caret = md.indexOf("two")
    const res = toggleTableCellPrefix(md, caret, caret, "number")
    expect(res?.text).toBe("| Items            |\n| ---------------- |\n| 1. one<br>2. two |")
  })

  test("multi-cell selection alters each cell without breaking rows", () => {
    const md = "| A | B |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |"
    const start = md.indexOf("1")
    const end = md.indexOf("3") + 1
    const res = toggleTableCellPrefix(md, start, end, "task")
    expect(res?.text).toBe(
      "| A       | B       |\n| ------- | ------- |\n| - [ ] 1 | - [ ] 2 |\n| - [ ] 3 | 4       |",
    )
  })

  test("delimiter row is a safe no-op", () => {
    const md = "| A | B |\n| - | - |\n| 1 | 2 |"
    const delimCaret = md.indexOf("| - |") + 2
    const res = toggleTableCellPrefix(md, delimCaret, delimCaret, "bullet")
    expect(res?.text).toBe(md)
  })
})

describe("insertTableLineBreak", () => {
  test("inserts plain <br> in regular cell", () => {
    const md = "| A |\n| - |\n| hello |"
    const caret = md.indexOf("hello") + 5
    const res = insertTableLineBreak(md, caret)
    expect(res?.text).toBe("| A |\n| - |\n| hello<br> |")
    expect(res?.caret).toBe(caret + 4)
  })

  test("continues bullet, numbered, and task list items across <br>", () => {
    const bulletMd = "| A |\n| - |\n| - one |"
    const bCaret = bulletMd.indexOf("one") + 3
    expect(insertTableLineBreak(bulletMd, bCaret)?.text).toBe("| A |\n| - |\n| - one<br>-  |")

    const numMd = "| A |\n| - |\n| 2. two |"
    const nCaret = numMd.indexOf("two") + 3
    expect(insertTableLineBreak(numMd, nCaret)?.text).toBe("| A |\n| - |\n| 2. two<br>3.  |")

    const taskMd = "| A |\n| - |\n| - [x] done |"
    const tCaret = taskMd.indexOf("done") + 4
    expect(insertTableLineBreak(taskMd, tCaret)?.text).toBe(
      "| A |\n| - |\n| - [x] done<br>- [ ]  |",
    )
  })

  test("exits empty list item on Shift+Enter", () => {
    const md = "| A |\n| - |\n| - one<br>-  |"
    const caret = md.indexOf("<br>- ") + 6
    const res = insertTableLineBreak(md, caret)
    expect(res?.text).toBe("| A |\n| - |\n| - one<br>  |")
  })
})
