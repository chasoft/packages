<script lang="ts">
  import { computeFloatingPopoverPosition } from "./core/link-menu.js"
  import { formatLinkDisplayHost, type LinkHoverTarget } from "./core/link-preview.js"

  interface Props {
    target: LinkHoverTarget | null
    onPointerEnter?: () => void
    onPointerLeave?: () => void
    onDismiss?: () => void
  }

  const { target, onPointerEnter, onPointerLeave, onDismiss }: Props = $props()

  let popoverEl = $state<HTMLDivElement | null>(null)
  let failedImageRef = $state<object | null>(null)

  const displayHost = $derived(target ? formatLinkDisplayHost(target.details.url) : "")
  const imageSrc = $derived(
    target?.details.image && failedImageRef !== target ? target.details.image : null,
  )

  const cardPos = $derived.by(() => {
    if (!target || typeof window === "undefined") return null
    return computeFloatingPopoverPosition(target.anchorRect, {
      width: window.innerWidth,
      height: window.innerHeight,
    }, {
      maxWidth: 340,
      minWidth: 240,
      approxHeight: imageSrc ? 275 : 155,
      minHeight: 110,
      gap: 8,
      align: "start",
    })
  })

  $effect(() => {
    const el = popoverEl
    if (!el) return
    const supportsPopover = typeof el.showPopover === "function"
    if (target) {
      if (supportsPopover) {
        try {
          if (!el.matches(":popover-open")) {
            el.showPopover()
          }
        } catch {
          // Ignore disconnected / already-open popover errors
        }
      }
    } else if (supportsPopover) {
      try {
        if (el.matches(":popover-open")) {
          el.hidePopover()
        }
      } catch {
        // Ignore already-closed popover errors
      }
    }
  })
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape" && target) {
      onDismiss?.()
    }
  }}
/>

<div
  bind:this={popoverEl}
  popover="manual"
  role="tooltip"
  class={["link-hover-card", target && "is-open"]}
  aria-hidden={target ? undefined : "true"}
  style:left={cardPos ? `${cardPos.left}px` : undefined}
  style:top={cardPos && cardPos.top !== null ? `${cardPos.top}px` : undefined}
  style:bottom={cardPos && cardPos.bottom !== null ? `${cardPos.bottom}px` : undefined}
  style:width={cardPos ? `${cardPos.width}px` : undefined}
  style:max-height={cardPos ? `${cardPos.maxHeight}px` : undefined}
  style:transform-origin={cardPos ? (cardPos.bottom !== null ? "bottom left" : "top left") : undefined}
  onpointerenter={() => onPointerEnter?.()}
  onpointerleave={() => onPointerLeave?.()}
>
  {#if target}
    {#if imageSrc}
      <div class="link-hover-card__media">
        <img
          src={imageSrc}
          alt={target.details.title || displayHost || "Link preview"}
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
          onerror={() => {
            failedImageRef = target
          }}
        />
      </div>
    {/if}

    <div class="link-hover-card__body">
      <div class="link-hover-card__host">
        <span class="link-hover-card__host-dot" aria-hidden="true"></span>
        <span>{displayHost}</span>
      </div>

      {#if target.details.title}
        <div class="link-hover-card__title">{target.details.title}</div>
      {/if}

      {#if target.details.description}
        <p class="link-hover-card__desc">{target.details.description}</p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .link-hover-card {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    border-radius: 12px;
    border: 1px solid var(--md-border, #d1d9e0);
    background: var(--md-surface, #ffffff);
    color: var(--md-text, #1f2328);
    box-shadow:
      0 14px 36px rgba(15, 23, 42, 0.16),
      0 3px 10px rgba(15, 23, 42, 0.08);
    overflow: hidden;
    z-index: 1200;
    opacity: 0;
    pointer-events: none;
  }

  .link-hover-card:not(.is-open) {
    display: none;
  }

  .link-hover-card.is-open,
  .link-hover-card:is(:popover-open, :global(.\:popover-open)) {
    display: flex;
    flex-direction: column;
    opacity: 1;
    pointer-events: auto;
  }

  @media (prefers-reduced-motion: no-preference) {
    .link-hover-card {
      transform: translateY(-4px) scale(0.96);
      transition:
        opacity 160ms var(--md-ease, cubic-bezier(0.2, 0.8, 0.2, 1)),
        transform 160ms var(--md-ease, cubic-bezier(0.2, 0.8, 0.2, 1)),
        display 160ms,
        overlay 160ms;
      transition-behavior: allow-discrete;
    }

    .link-hover-card.is-open,
    .link-hover-card:is(:popover-open, :global(.\:popover-open)) {
      transform: translateY(0) scale(1);
    }

    @starting-style {
      .link-hover-card.is-open,
      .link-hover-card:is(:popover-open, :global(.\:popover-open)) {
        opacity: 0;
        transform: translateY(-4px) scale(0.96);
      }
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .link-hover-card {
      transition:
        opacity 120ms ease,
        display 120ms,
        overlay 120ms;
      transition-behavior: allow-discrete;
    }

    @starting-style {
      .link-hover-card.is-open,
      .link-hover-card:is(:popover-open, :global(.\:popover-open)) {
        opacity: 0;
      }
    }
  }

  :global(html[data-theme="dark"]) .link-hover-card,
  :global(html.dark) .link-hover-card {
    background: #1e293b;
    color: #f8fafc;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 16px 38px rgba(0, 0, 0, 0.5);
  }

  .link-hover-card__media {
    width: 100%;
    max-height: 152px;
    overflow: hidden;
    background: color-mix(in srgb, var(--md-muted, #59636e) 8%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--md-border, #d1d9e0) 75%, transparent);
  }

  :global(html[data-theme="dark"]) .link-hover-card__media,
  :global(html.dark) .link-hover-card__media {
    border-bottom-color: rgba(255, 255, 255, 0.1);
  }

  .link-hover-card__media img {
    display: block;
    width: 100%;
    max-height: 152px;
    object-fit: cover;
  }

  .link-hover-card__body {
    padding: 0.65rem 0.8rem 0.72rem;
    display: flex;
    flex-direction: column;
    gap: 0.28rem;
    overflow-y: auto;
  }

  .link-hover-card__host {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.7rem;
    font-weight: 600;
    color: var(--md-muted, #59636e);
    letter-spacing: 0.01em;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(html[data-theme="dark"]) .link-hover-card__host,
  :global(html.dark) .link-hover-card__host {
    color: #94a3b8;
  }

  .link-hover-card__host-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #0284c7;
    flex-shrink: 0;
  }

  .link-hover-card__title {
    font-size: 0.86rem;
    font-weight: 700;
    line-height: 1.32;
    color: inherit;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .link-hover-card__desc {
    margin: 0;
    font-size: 0.77rem;
    line-height: 1.42;
    color: var(--md-muted, #59636e);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  :global(html[data-theme="dark"]) .link-hover-card__desc,
  :global(html.dark) .link-hover-card__desc {
    color: #cbd5e1;
  }
</style>
