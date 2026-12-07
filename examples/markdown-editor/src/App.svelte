<script lang="ts">
  import {
    type EditorFeatureFlags,
    foldAccents,
    MarkdownEditor,
    type ToolbarButtonId,
  } from "@startdoing/markdown-editor"
  import { finishHtml, prepareMarkdown, sanitizePolicy } from "@startdoing/markdown-editor/render"
  import DOMPurify from "dompurify"
  import { marked } from "marked"

  // Query flags drive the e2e tests; with none, the editor is the basic one.
  //   ?tables=1        opt-in tables feature
  //   ?attachments=1   opt-in attachments tab (with a stub adapter)
  //   ?mentions=1      @mention autocomplete
  //   ?tabIndents=0    Tab moves focus instead of indenting
  //   ?hide=a,b        hide default toolbar buttons
  //   ?aria=1          name the textarea with ariaLabel instead of a visible label
  const params = new URLSearchParams(location.search)
  const features: EditorFeatureFlags = {
    tables: params.get("tables") === "1",
    attachments: params.get("attachments") === "1",
  }
  const adapter =
    features.attachments
      ? {
          upload: async (file: File) => ({ id: file.name, url: `/${file.name}`, filename: file.name }),
        }
      : undefined
  const people = [
    { id: "an", name: "Ân Lê" },
    { id: "binh", name: "Bình Trần" },
    { id: "anh", name: "Anh Vũ" },
  ]
  const mentions =
    params.get("mentions") === "1"
      ? {
          search: (query: string) =>
            people.filter((p) => foldAccents(p.name).startsWith(foldAccents(query))),
          insert: (p: (typeof people)[number]) => `@${p.name} `,
          label: (p: (typeof people)[number]) => p.name,
        }
      : undefined
  const hide = (params.get("hide") ?? "").split(",").filter(Boolean) as ToolbarButtonId[]
  const useAriaLabel = params.get("aria") === "1"
  const policy = sanitizePolicy({ features })
  DOMPurify.addHook("afterSanitizeAttributes", policy.afterSanitizeAttributes)

  function render(md: string): string {
    const prepared = prepareMarkdown(md, { features })
    const html = finishHtml(marked.parse(prepared.markdown, { async: false }), prepared)
    return DOMPurify.sanitize(html, { ADD_TAGS: policy.tags, ADD_ATTR: policy.attrs })
  }

  let value = $state("")
</script>

<main>
  <h1>@startdoing/markdown-editor</h1>
  <MarkdownEditor
    bind:value
    {features}
    {adapter}
    {mentions}
    {render}
    toolbar={{ hide }}
    tabIndents={params.get("tabIndents") !== "0"}
    label={useAriaLabel ? undefined : "Body"}
    ariaLabel={useAriaLabel ? "Notes body" : undefined}
    placeholder="Write Markdown…"
  />
  <h2>Published output</h2>
  <article data-testid="output">{@html render(value)}</article>
</main>

<style>
  main {
    max-width: 48rem;
    margin: 2rem auto;
    font-family: system-ui, sans-serif;
  }
</style>
