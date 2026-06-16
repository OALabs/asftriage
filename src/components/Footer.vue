<script setup>
// Update to the canonical repo URL once the project is public.
const GITHUB_URL = 'https://github.com/OALabs/asftriage'
</script>

<template>
  <footer
    class="flex shrink-0 items-center gap-1.5 border-t border-border bg-surface2 px-3 py-1.5 text-[11px] text-muted"
  >
    <span class="font-semibold text-fg">OALABS</span>
    <!-- 8-bit pixel heart (inline SVG to match the app's no-emoji, inline-icon style) -->
    <svg
      viewBox="0 0 8 6"
      width="13"
      height="10"
      shape-rendering="crispEdges"
      fill="#ff4d4f"
      aria-hidden="true"
      class="shrink-0"
    >
      <rect x="1" y="0" width="2" height="1" />
      <rect x="5" y="0" width="2" height="1" />
      <rect x="0" y="1" width="8" height="1" />
      <rect x="0" y="2" width="8" height="1" />
      <rect x="1" y="3" width="6" height="1" />
      <rect x="2" y="4" width="4" height="1" />
      <rect x="3" y="5" width="2" height="1" />
    </svg>
    <a
      :href="GITHUB_URL"
      target="_blank"
      rel="noopener noreferrer"
      class="rounded-sm text-muted hover:text-accentfg hover:underline focus-visible:underline focus-visible:outline-none"
      aria-label="Fork ASF Triage on GitHub (opens in a new tab)"
    >
      Fork<span class="hidden sm:inline"> on GitHub</span>
    </a>
  </footer>
</template>
