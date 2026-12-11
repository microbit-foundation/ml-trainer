/// <reference types="vitest" />
/**
 * (c) 2023, Center for Computational Thinking and Design at Aarhus University and contributors
 * Modifications (c) 2024, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { sentryVitePlugin } from "@sentry/vite-plugin";
import react from "@vitejs/plugin-react";
import ejs from "ejs";
import * as esbuild from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  IndexHtmlTransformContext,
  IndexHtmlTransformResult,
  Plugin,
  ServerOptions,
  UserConfig,
  defineConfig,
  loadEnv,
  searchForWorkspaceRoot,
} from "vite";
import svgr from "vite-plugin-svgr";
import { configDefaults } from "vitest/config";

interface TemplateStrings {
  appNameFull: string;
  ogDescription: undefined | string;
  metaDescription: undefined | string;
  iosAppStoreId: undefined | string;
  buildMode?: string;
}

// Support optionally pulling in external branding if the module is installed.
const theme = "@microbit-foundation/ml-trainer-microbit";
const external = `node_modules/${theme}`;
const internal = "src/deployment/default";
const themePackageExternal = fs.existsSync(external);
const themePackageAlias = themePackageExternal
  ? theme
  : path.resolve(__dirname, internal);

// A brand-optional theme image that neither the branded package nor the OSS
// default provides resolves to this virtual module, so the import evaluates
// to `undefined` and the component hides the affected UI. See
// resolveThemeImage and the "theme-package/images/optional/*" declaration in
// src/vite-env.d.ts.
const missingOptionalImage = "\0theme-package-missing-optional-image";

const themeOptionalImagesPlugin = (): Plugin => ({
  name: "theme-package-optional-images",
  load(id) {
    if (id === missingOptionalImage) {
      return "export default undefined;";
    }
  },
});

/**
 * Resolves theme-package/images/* imports per file rather than per package:
 * the branded package wins when it ships the file, and the OSS default in
 * src/deployment/default stands in otherwise, so the branded package only
 * needs to carry images that differ from the defaults.
 *
 * Images under images/optional/ are brand-only extras with no OSS
 * counterpart (e.g. the licensed app store badges). When absent everywhere
 * they resolve to `undefined` via the virtual module above instead of
 * failing the build. All other images are required: a miss resolves to the
 * nonexistent default path so the build fails loudly, typos included.
 */
const resolveThemeImage = (id: string): string => {
  if (themePackageExternal) {
    const branded = path.resolve(__dirname, external, "dist", id);
    if (fs.existsSync(branded)) {
      return branded;
    }
  }
  const fallback = path.resolve(__dirname, internal, id);
  if (fs.existsSync(fallback)) {
    return fallback;
  }
  return id.startsWith("images/optional/") ? missingOptionalImage : fallback;
};

process.env.VITE_VERSION ??= process.env.npm_package_version;

// Auto-derive the runtime Firebase-config gate from the theme-package's
// native/ directory — the source of truth for whether real Firebase
// config is available for this build. Controls whether `createLogging`
// instantiates `NativeLogging` or falls back to `ConsoleLogging`; see
// src/deployment/index.ts. Setting this here means a contributor never
// has to remember to flip the env var manually.
const themePackageNative = path.resolve(__dirname, external, "native");
if (
  process.env.VITE_HAS_FIREBASE_CONFIG === undefined &&
  fs.existsSync(path.join(themePackageNative, "GoogleService-Info.plist")) &&
  fs.existsSync(path.join(themePackageNative, "google-services.json"))
) {
  process.env.VITE_HAS_FIREBASE_CONFIG = "true";
}

const viteEjsPlugin = (data: ejs.Data): Plugin => {
  return {
    name: "ejs",
    transformIndexHtml: {
      order: "pre",
      handler: (
        html: string,
        _ctx: IndexHtmlTransformContext
      ): IndexHtmlTransformResult => ejs.render(html, data),
    },
  };
};

const charsetMeta = '<meta charset="utf-8" />';

/**
 * Bundles `entry` and inlines it as a classic script straight after the
 * charset <meta>, so it runs before the page loads. A module script would
 * run only after the document has been parsed. (The charset <meta> must
 * stay within the first 1024 bytes, so the script can't go before it.)
 */
const inlineHeadScriptPlugin = (entry: string): Plugin => ({
  name: "inline-head-script",
  transformIndexHtml: {
    order: "post",
    handler: async (html: string) => {
      if (!html.includes(charsetMeta)) {
        throw new Error(`index.html must contain ${charsetMeta}`);
      }
      const result = await esbuild.build({
        entryPoints: [path.resolve(__dirname, entry)],
        bundle: true,
        minify: true,
        format: "iife",
        target: BUILD_TARGETS,
        write: false,
      });
      const script = `<script>${result.outputFiles[0].text}</script>`;
      return html.replace(charsetMeta, `${charsetMeta}\n    ${script}`);
    },
  },
});

// Browser-support floor (esbuild/lightningcss target syntax) for JS
// (build.target) and CSS (build.cssTarget). Keep in sync with the
// "browserslist" field in package.json.
const BUILD_TARGETS = [
  "chrome90",
  "edge90",
  "firefox88",
  "safari14.1",
  "ios14.5",
];

export default defineConfig(async ({ mode }): Promise<UserConfig> => {
  const strings: TemplateStrings = themePackageExternal
    ? // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
      ((await import(themePackageAlias)).default({}) as TemplateStrings)
    : {
        appNameFull: "ml-trainer",
        ogDescription: undefined,
        metaDescription: undefined,
        iosAppStoreId: undefined,
      };

  // Add VITE_BUILD_MODE environment variable to template data
  strings.buildMode = process.env.VITE_BUILD_MODE;

  // EJS resolves template variables via `with`, so a key the brand package
  // omits entirely throws rather than reading as undefined. Define it here so
  // a brand package predating the field still builds.
  strings.iosAppStoreId = strings.iosAppStoreId ?? undefined;

  return {
    base: process.env.BASE_URL ?? "/",
    plugins: [
      viteEjsPlugin(strings),
      inlineHeadScriptPlugin("src/head.ts"),
      react(),
      svgr(),
      themeOptionalImagesPlugin(),
      // Source maps are public (open source) so there's nothing to delete;
      // uploading them means Sentry doesn't depend on fetching from the CDN,
      // which it can't do for the native app builds anyway.
      process.env.SENTRY_AUTH_TOKEN
        ? sentryVitePlugin({
            org: "microbit",
            project: "createai",
            authToken: process.env.SENTRY_AUTH_TOKEN,
            telemetry: false,
            release: {
              // Must match the release passed to Sentry.init in src/logging/sentry.ts.
              name: `createai-v${process.env.VITE_VERSION}`,
            },
          })
        : false,
    ],
    assetsInclude: ["**/*.hex"],
    build: {
      target: BUILD_TARGETS,
      cssTarget: BUILD_TARGETS,
      cssMinify: "lightningcss",
      sourcemap: true,
      rollupOptions: {
        input: "index.html",
      },
    },
    server: createServer(mode),
    preview: {
      port: 4003,
      strictPort: true,
    },
    test: {
      globals: true,
      environment: "jsdom",
      exclude: [...configDefaults.exclude, "**/e2e/**"],
      setupFiles: ["fake-indexeddb/auto", "@testing-library/jest-dom/vitest"],
    },
    resolve: {
      alias: [
        {
          // Theme images resolve per file so the branded package only ships
          // images that differ from the OSS defaults. See resolveThemeImage.
          find: /^theme-package\/(images\/.+)$/,
          replacement: "$1",
          customResolver: (id: string) => resolveThemeImage(id),
        },
        { find: "theme-package", replacement: themePackageAlias },
        {
          // Also resolves the styled-system/* imports inside @microbit/ui's
          // shipped source onto this app's generated output (Panda's
          // ship-as-source library pattern).
          find: "styled-system",
          replacement: path.resolve(__dirname, "styled-system"),
        },
      ],
      // @microbit/ui may be installed as a symlink to a sibling checkout;
      // its files then resolve bare imports through the sibling's own
      // node_modules, which would load second copies of these (breaking
      // React hooks and react-aria's context sharing).
      dedupe: [
        "react",
        "react-dom",
        "react-aria-components",
        "react-icons",
        "react-intl",
      ],
    },
  };
});

const createServer = (mode: string): ServerOptions => {
  const commonEnv = loadEnv(mode, process.cwd(), "");
  // Sandboxed environments (Claude's cage) have no direct egress: the
  // dev-server-side proxy request must itself go via the HTTP proxy.
  // https-proxy-agent is a transitive dep, hence the lazy resolution; this
  // is a no-op when HTTPS_PROXY is unset.
  /* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
  const proxyAgent = process.env.HTTPS_PROXY
    ? {
        agent: new (createRequire(__filename)(
          "https-proxy-agent"
        ).HttpsProxyAgent)(process.env.HTTPS_PROXY),
      }
    : undefined;
  /* eslint-enable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
  const options = {
    port: 3003,
    strictPort: true,
    fs: {
      // The theme package and @microbit/ui may be installed as symlinks to
      // sibling checkouts, so their files resolve to real paths outside the
      // project root that Vite's default allow list rejects.
      allow: [
        searchForWorkspaceRoot(process.cwd()),
        ...(themePackageExternal ? [fs.realpathSync(external)] : []),
        fs.realpathSync("node_modules/@microbit/ui"),
      ],
    },
    proxy: {
      "/microbit-org-proxy/": {
        target: "https://downloads.microbit.org/",
        changeOrigin: true,
        rewrite: (path: string) => path.replace(/^\/microbit-org-proxy/, ""),
        ...proxyAgent,
      },
    },
  };

  if (commonEnv.API_PROXY) {
    options.proxy["/api/v1"] = {
      target: commonEnv.API_PROXY,
      changeOrigin: true,
      ...proxyAgent,
    };
  }
  return options;
};
