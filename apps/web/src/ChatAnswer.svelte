<script lang="ts">
  import { markdownBlocks, inlineMarkdown } from './chat-markdown'
  let { text, full = false }: { text: string; full?: boolean } = $props()
  let expanded = $state(false)
  const previewLimit = 420
  let preview = $derived(text.slice(0, previewLimit).split('\n', 8).join('\n'))
  let long = $derived(!full && preview.length < text.length)
  let blocks = $derived(markdownBlocks(expanded || !long ? text : preview.trimEnd() + '…'))
</script>

{#snippet inline(value: string)}
  {#each inlineMarkdown(value) as part}{#if part.kind === 'link'}<a
        href={part.href}
        target="_blank"
        rel="noreferrer">{part.text}</a
      >{:else if part.kind === 'strong'}<strong>{part.text}</strong>{:else if part.kind === 'em'}<em
        >{part.text}</em
      >{:else if part.kind === 'code'}<code>{part.text}</code>{:else}{part.text}{/if}{/each}
{/snippet}
<div class="markdown">
  {#each blocks as block}
    {#if block.kind === 'heading'}<svelte:element this={'h' + block.level}
        >{@render inline(block.text)}</svelte:element
      >
    {:else if block.kind === 'code'}<pre><code>{block.text}</code></pre>
    {:else if block.kind === 'quote'}<blockquote>{@render inline(block.text)}</blockquote>
    {:else if block.kind === 'list'}
      {#if block.ordered}<ol start={block.start}>
          {#each block.items as item}<li>{@render inline(item)}</li>{/each}
        </ol>
      {:else}<ul>
          {#each block.items as item}<li>{@render inline(item)}</li>{/each}
        </ul>{/if}
    {:else}<p>{@render inline(block.text)}</p>{/if}
  {/each}
</div>
{#if long}<button class="more" aria-expanded={expanded} onclick={() => (expanded = !expanded)}
    >{expanded ? '접기' : '더 보기'}</button
  >{/if}
