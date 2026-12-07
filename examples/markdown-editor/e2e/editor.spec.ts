import { expect, test } from "@playwright/test"

test("typing Markdown renders it in Preview and in the published output", async ({ page }) => {
  await page.goto("/")
  const input = page.locator("textarea").first()
  await input.click()
  await input.pressSequentially("# Hello **world**")
  const output = page.getByTestId("output")
  await expect(output.locator("h1")).toHaveText("Hello world")
  await expect(output.locator("strong")).toHaveText("world")

  await page.getByRole("tab", { name: "Preview" }).click()
  const preview = page.locator(".markdown-editor h1", { hasText: "Hello world" })
  await expect(preview).toBeVisible()
  await expect(preview.locator("strong")).toHaveText("world")
})

test("tables is opt-in", async ({ page }) => {
  await page.goto("/")
  await expect(page.locator("textarea").first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Insert table" })).toHaveCount(0)

  await page.goto("/?tables=1")
  await expect(page.getByRole("button", { name: "Insert table" })).toBeVisible()
})

const textarea = (page: import("@playwright/test").Page) => page.locator("textarea").first()
const countEscapes = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __esc: number }
    w.__esc = 0
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") w.__esc++
    })
  })
const escapes = (page: import("@playwright/test").Page) =>
  page.evaluate(() => (window as unknown as { __esc: number }).__esc)

test.describe("@mention", () => {
  test("filters, moves with ArrowDown and inserts with Enter", async ({ page }) => {
    await page.goto("/?mentions=1")
    await textarea(page).click()
    await textarea(page).pressSequentially("hi @an")
    const options = page.getByRole("option")
    await expect(options).toHaveText(["Ân Lê", "Anh Vũ"])
    await page.keyboard.press("ArrowDown")
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true")
    await page.keyboard.press("Enter")
    await expect(textarea(page)).toHaveValue("hi @Anh Vũ ")
    await expect(options).toHaveCount(0)
  })

  test("Tab picks the first item and Escape closes without leaking", async ({ page }) => {
    await page.goto("/?mentions=1")
    await countEscapes(page)
    await textarea(page).click()
    await textarea(page).pressSequentially("@b")
    await expect(page.getByRole("option")).toHaveText(["Bình Trần"])
    await page.keyboard.press("Escape")
    await expect(page.getByRole("option")).toHaveCount(0)
    expect(await escapes(page)).toBe(0)
    await textarea(page).fill("")
    await textarea(page).pressSequentially("@b")
    await page.keyboard.press("Tab")
    await expect(textarea(page)).toHaveValue("@Bình Trần ")
  })

  test("is off without the option", async ({ page }) => {
    await page.goto("/")
    await textarea(page).click()
    await textarea(page).pressSequentially("@an")
    await expect(page.getByRole("option")).toHaveCount(0)
  })
})

test.describe("tabs and focus", () => {
  test("arrow keys cycle only the visible tabs and keep focus on the tab", async ({ page }) => {
    await page.goto("/")
    const write = page.getByRole("tab", { name: "Write" })
    const preview = page.getByRole("tab", { name: "Preview" })
    await expect(page.getByRole("tab")).toHaveCount(2)
    await write.focus()
    await page.keyboard.press("ArrowRight")
    await expect(preview).toBeFocused()
    await expect(preview).toHaveAttribute("aria-selected", "true")
    await page.keyboard.press("ArrowRight") // wraps to Write: no hidden Attachments tab
    await expect(write).toBeFocused()
    await expect(write).toHaveAttribute("aria-selected", "true")
    await expect(textarea(page)).not.toBeFocused()
    await page.keyboard.press("End")
    await expect(preview).toBeFocused()
  })

  test("with attachments enabled the third tab joins the arrow order", async ({ page }) => {
    await page.goto("/?attachments=1")
    await page.getByRole("tab", { name: "Write" }).focus()
    await page.keyboard.press("ArrowLeft")
    await expect(page.getByRole("tab", { name: /Attachments/ })).toBeFocused()
  })

  test("clicking the Write tab still focuses the editor", async ({ page }) => {
    await page.goto("/")
    await page.getByRole("tab", { name: "Preview" }).click()
    await page.getByRole("tab", { name: "Write" }).click()
    await expect(textarea(page)).toBeFocused()
  })

  test("Tab indents by default and moves focus with tabIndents=false", async ({ page }) => {
    await page.goto("/")
    await textarea(page).click()
    await page.keyboard.press("Tab")
    await expect(textarea(page)).toBeFocused()
    await expect(textarea(page)).not.toHaveValue("")

    await page.goto("/?tabIndents=0")
    await textarea(page).click()
    await page.keyboard.press("Tab")
    await expect(textarea(page)).not.toBeFocused()
    await expect(textarea(page)).toHaveValue("")
  })

  test("Escape closes the overflow menu without reaching parent handlers", async ({ page }) => {
    await page.setViewportSize({ width: 340, height: 700 })
    await page.goto("/")
    await countEscapes(page)
    await page.getByRole("button", { name: "More formatting options" }).click()
    await expect(page.getByRole("menu")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toBeHidden()
    expect(await escapes(page)).toBe(0)
  })
})

test.describe("accessibility and toolbar config", () => {
  test("toolbar has a role and name; ariaLabel names the textarea", async ({ page }) => {
    await page.goto("/?aria=1")
    await expect(page.getByRole("toolbar", { name: "Formatting" })).toBeVisible()
    await expect(page.getByRole("textbox", { name: "Notes body" })).toBeVisible()
  })

  test("toolbar.hide removes default buttons", async ({ page }) => {
    await page.goto("/")
    await expect(page.getByRole("button", { name: "Strikethrough" })).toBeVisible()
    await page.goto("/?hide=strikethrough,code,taskList")
    await expect(page.getByRole("button", { name: "Bold" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Strikethrough" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Code" })).toHaveCount(0)
  })
})
