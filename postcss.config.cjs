/*
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 *
 * PostCSS runs because vite.config.ts uses Vite's default CSS transformer
 * rather than lightningcss (which disables PostCSS); lightningcss is kept only
 * as the minifier.
 *
 * Plugins, in order:
 *
 * 1. @pandacss/dev/postcss — generates Panda's CSS into the cascade-layer
 *    declaration in src/layers.css at build time (replaces the old `panda
 *    cssgen` CLI step). `panda codegen` still runs up front for the
 *    styled-system/* helpers.
 *
 * The others make that output work on Safari <16.4. They run in production
 * builds only: dev browsers don't need the downleveling, and the flattened
 * @layer output makes devtools CSS tracing painful. They are also TEMPORARY —
 * drop them, and the safari14.1 floor in vite.config.ts, once support rises
 * past those browsers:
 *
 * 2. expandLogicalShorthands (@microbit/ui/postcss-legacy-safari) — Safari 14.x
 *    silently drops logical *shorthands* whose value contains var()
 *    (`padding-inline: var(--spacing-2)` applies nothing, though a literal value
 *    or `padding-inline-start: var(...)` both work). Panda emits these for its
 *    px/py/mx/my utilities, so the bug removes most spacing. Expands each into
 *    its -start/-end longhands, kept logical so RTL still flips.
 * 3. @csstools/postcss-media-minmax — Safari <16.4 drops Panda's
 *    `(width < 62rem)` breakpoints. The lightningcss minifier lowers them to
 *    `not (min-width: 62rem)`, which those browsers drop too, so they must
 *    become `max-width` before it runs.
 * 4. @csstools/postcss-cascade-layers — Safari <15.4 drops @layer wholesale;
 *    flatten it into :not(#\#) specificity fallbacks.
 */
const {
  expandLogicalShorthands,
} = require("@microbit/ui/postcss-legacy-safari");

module.exports = (ctx) => ({
  plugins: [
    require("@pandacss/dev/postcss")(),
    ...(ctx.env === "production"
      ? [
          expandLogicalShorthands(),
          require("@csstools/postcss-media-minmax"),
          require("@csstools/postcss-cascade-layers"),
        ]
      : []),
  ],
});
