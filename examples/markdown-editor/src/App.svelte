<script lang="ts">
  import { type EditorFeatureFlags, MarkdownEditor } from "@startdoing/markdown-editor"
  import { finishHtml, prepareMarkdown, sanitizePolicy } from "@startdoing/markdown-editor/render"
  import DOMPurify from "dompurify"
  import { marked } from "marked"

  // ?tables=1 turns on the opt-in tables feature; everything else stays basic.
  const params = new URLSearchParams(location.search)
  const features: EditorFeatureFlags = { tables: params.get("tables") === "1" }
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
  <MarkdownEditor bind:value {features} {render} label="Body" placeholder="Write Markdown…" />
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
