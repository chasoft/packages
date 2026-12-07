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
