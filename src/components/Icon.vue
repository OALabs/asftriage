<script>
// Custom inline-SVG icon set (no emojis anywhere in the app). Implemented as a
// FUNCTIONAL component: it creates no component instance, reactive scope, or
// render effect, so mounting hundreds of icons while scrolling a large session
// is dramatically cheaper than a stateful SFC with an 11-branch v-if chain.
import { h, mergeProps } from 'vue'

const PATHS = {
  chevron: () => [h('path', { d: 'M6 3.5 10.5 8 6 12.5' })],
  flag: () => [
    h('path', { d: 'M4 2v12' }),
    h('path', { d: 'M4 2.5h8l-2 2.5 2 2.5H4z', fill: 'currentColor', stroke: 'none' }),
  ],
  triangle: () => [h('path', { d: 'M3 2.5 13 8 3 13.5z', fill: 'currentColor', stroke: 'none' })],
  translate: () => [
    h('circle', { cx: 8, cy: 8, r: 6 }),
    h('path', { d: 'M2 8h12' }),
    h('path', { d: 'M8 2c2.2 1.8 2.2 10.2 0 12M8 2c-2.2 1.8-2.2 10.2 0 12' }),
  ],
  search: () => [h('circle', { cx: 6.8, cy: 6.8, r: 4.3 }), h('path', { d: 'm10 10 3.5 3.5' })],
  close: () => [h('path', { d: 'M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5' })],
  histogram: () => [h('path', { d: 'M3 13V7M8 13V3M13 13V9', 'stroke-width': 2 })],
  activity: () => [h('path', { d: 'M1.5 8h3l2-4 3 8 2-4h3' })],
  sun: () => [
    h('circle', { cx: 8, cy: 8, r: 3 }),
    h('path', { d: 'M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.5 1.5M11.5 11.5 13 13M13 3l-1.5 1.5M4.5 11.5 3 13' }),
  ],
  moon: () => [h('path', { d: 'M13 9.5A5.5 5.5 0 1 1 6.5 3 4.5 4.5 0 0 0 13 9.5z' })],
  gear: () => [
    h('circle', { cx: 8, cy: 8, r: 2.2 }),
    h('path', { d: 'M8 1.5v1.7M8 12.8v1.7M2.3 4.8l1.5.85M12.2 10.35l1.5.85M2.3 11.2l1.5-.85M12.2 5.65l1.5-.85' }),
  ],
  trash: () => [
    h('path', { d: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.5' }),
  ],
  plus: () => [h('path', { d: 'M8 3v10M3 8h10' })],
  copy: () => [
    h('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1 }),
    h('path', { d: 'M3.5 10.5h-1a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v1' }),
  ],
  download: () => [
    h('path', { d: 'M8 2v7' }),
    h('path', { d: 'M5 6.5 8 9.5 11 6.5' }),
    h('path', { d: 'M3 11v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V11' }),
  ],
  upload: () => [
    h('path', { d: 'M8 9.5v-7' }),
    h('path', { d: 'M5 5 8 2 11 5' }),
    h('path', { d: 'M3 11v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V11' }),
  ],
  warning: () => [
    h('path', { d: 'M8 2 14.5 13.5h-13z' }),
    h('path', { d: 'M8 6.5v3.5', 'stroke-width': 1.8 }),
    h('circle', { cx: 8, cy: 11.8, r: 0.4, fill: 'currentColor', stroke: 'none' }),
  ],
}

// Functional (instance-less) component. Parent-supplied attributes (class, style,
// title, aria-*, …) are explicitly merged onto the root svg so nothing is dropped.
const Icon = (props, { attrs }) =>
  h(
    'svg',
    mergeProps(
      {
        width: props.size || 14,
        height: props.size || 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.6,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        class: 'inline-block shrink-0 align-middle',
        'aria-hidden': 'true',
      },
      attrs,
    ),
    (PATHS[props.name] || (() => []))(),
  )
Icon.props = {
  name: { type: String, required: true },
  size: { type: Number, default: 14 },
}

export default Icon
</script>
