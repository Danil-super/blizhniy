import type { NextConfig } from "next";
import type { photoDecoderNoticePlugin } from "./src/lib/photo-decoder-webpack-notice";

const nextConfig: NextConfig = {
  output: "standalone",
  // The release probe runs outside Next's server module graph.
  outputFileTracingIncludes: {
    "/": [
      "./node_modules/parse5/package.json", "./node_modules/parse5/LICENSE", "./node_modules/parse5/dist/**/*.js",
      "./node_modules/entities/package.json", "./node_modules/entities/LICENSE", "./node_modules/entities/dist/**/*.js",
      // The opt-in push worker runs from source outside the Next server graph.
      "./node_modules/{web-push,agent-base,asn1.js,bn.js,buffer-equal-constant-time,debug,ecdsa-sig-formatter,http_ece,https-proxy-agent,inherits,jwa,jws,minimalistic-assert,minimist,ms,safe-buffer,safer-buffer}/**/*",
    ],
  },
  // Opt-in trusted-builder binding. Source deploys retain Next's default build ID.
  async generateBuildId() {
    const commit = process.env.BLIZHNIY_BUILD_COMMIT;
    if (commit === undefined) return null;
    if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("Invalid prebuilt build commit");
    return commit;
  },
  reactStrictMode: true,
  poweredByHeader: false,
  // Rejected query credentials must not enter Next's development access log; structured auth events remain.
  logging: { incomingRequests: { ignore: [/^\/(?:api\/account|api\/admin\/local|auth)(?:\/|\?|$)/] } },
  distDir: process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_LOCAL_DEVELOPMENT === "true"
    ? ".next-local"
    : ".next",
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
  webpack(config, { isServer, dev }) {
    if (!isServer) {
      config.plugins.push({
        apply(compiler: Parameters<ReturnType<typeof photoDecoderNoticePlugin>["apply"]>[0]) {
          // A configuration check need not load the compiler or its filesystem inputs.
          const { createRequire } = process.getBuiltinModule("module");
          const load = createRequire(`${compiler.context}/next.config.ts`);
          const notice = load("./src/lib/photo-decoder-webpack-notice.ts") as typeof import("./src/lib/photo-decoder-webpack-notice");
          notice.photoDecoderNoticePlugin(!dev).apply(compiler);
        },
      });
    }
    if (isServer && config.output) {
      config.output.chunkFilename = "chunks/[name].js";
    }

    return config;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000",
          },
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      {
        source: "/_next/static/:path*",
        headers: [{ key: "Cross-Origin-Resource-Policy", value: "same-origin" }],
      },
      {
        source: "/api/listings",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        source: "/licenses/photo-decoders.txt",
        headers: [
          { key: "X-Robots-Tag", value: "noindex" },
          // Keep the license available to recipients of old decoder chunks during the release overlap.
          { key: "Content-Disposition", value: 'attachment; filename="photo-decoders.txt"' },
        ],
      },
      ...["/robots.txt", "/sitemap.xml"].map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate" },
          { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
        ],
      })),
      // Next config headers override route response headers: put auth-specific privacy rules last.
      ...["/api/account/:path*", "/api/admin/local/:path*", "/auth/local/:path*", "/auth", "/auth/:path*"].map((source) => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      })),
    ];
  },
  async redirects() {
    return [
      {
        source: "/katalog",
        destination: "/#kategorii",
        permanent: true,
      },
      {
        source: "/katalog/sad-i-rasteniya-0",
        destination: "/katalog/sad-i-rasteniya",
        permanent: true,
      },
      {
        source: encodeURI("/katalog/dlya-doma-i-dachi/для-дома-и-дачи"),
        destination: "/katalog/dlya-doma-i-dachi",
        permanent: true,
      },
      {
        source: "/katalog/zhivotnye/domashnie-pitomtsy-1",
        destination: "/katalog/zhivotnye/domashnie-pitomtsy",
        permanent: true,
      },
      {
        source: "/katalog/dlya-doma-i-dachi-0",
        destination: "/katalog/dlya-doma-i-dachi",
        permanent: true,
      },
      {
        source: "/katalog/zhivotnye-0",
        destination: "/katalog/zhivotnye",
        permanent: true,
      },
      {
        source: "/katalog/dlya-doma-i-dachi/dekor-1",
        destination: "/katalog/dlya-doma-i-dachi/dekor",
        permanent: true,
      },
      {
        source: "/krasnodar",
        destination: "/",
        permanent: true,
      },
      {
        source: "/krasnodar/kategorii",
        destination: "/#kategorii",
        permanent: true,
      },
      {
        source: "/krasnodar/kategorii/:path*",
        destination: "/katalog/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/sozdat/obyavlenie",
        destination: "/razmestit/obyavlenie",
        permanent: true,
      },
      {
        source: "/krasnodar/sozdat",
        destination: "/razmestit",
        permanent: true,
      },
      {
        source: "/obyavleniya/menyayu",
        destination: "/obyavleniya/otdam-darom",
        permanent: true,
      },
      {
        source: "/obyavleniya/obmen-i-darom",
        destination: "/obyavleniya/otdam-darom",
        permanent: true,
      },
      {
        source: "/krasnodar/prodam",
        destination: "/obyavleniya/prodam",
        permanent: true,
      },
      {
        source: "/krasnodar/kuplyu",
        destination: "/obyavleniya/kuplyu",
        permanent: true,
      },
      {
        source: "/krasnodar/menyayu",
        destination: "/obyavleniya/otdam-darom",
        permanent: true,
      },
      {
        source: "/krasnodar/otdam-darom",
        destination: "/obyavleniya/otdam-darom",
        permanent: true,
      },
      {
        source: "/krasnodar/obmen-i-darom",
        destination: "/obyavleniya/otdam-darom",
        permanent: true,
      },
      {
        source: "/krasnodar/obyavlenie/:path*",
        destination: "/obyavlenie/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota",
        destination: "/rabota",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/vakansii",
        destination: "/rabota/vakansii",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/vakansii/sozdat",
        destination: "/rabota/vakansii/sozdat",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/vakansii/:slug/redaktirovat",
        destination: "/rabota/vakansii/:slug/edit",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/specialisty",
        destination: "/rabota/specialisty",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/specialisty/anketa",
        destination: "/rabota/specialisty/anketa",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/specialisty/klassifikator",
        destination: "/rabota/specialisty",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/specialisty/:path*",
        destination: "/rabota/specialisty/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/zakazy/:slug/redaktirovat",
        destination: "/rabota/zakazy/:slug/edit",
        permanent: true,
      },
      {
        source: "/krasnodar/rabota/zakazy/:path*",
        destination: "/rabota/zakazy/:path*",
        permanent: true,
      },
      {
        source: "/rabota/orders/:path*",
        destination: "/rabota/zakazy/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/zhivotnye/:path*",
        destination: "/katalog/zhivotnye/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/sad-i-rasteniya/:path*",
        destination: "/katalog/sad-i-rasteniya/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/tovary-dlya-detey/:path*",
        destination: "/katalog/tovary-dlya-detey/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/ritualnye-uslugi/:path*",
        destination: "/katalog/ritualnye-uslugi/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/nedvizhimost/:path*",
        destination: "/katalog/nedvizhimost/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/odezhda-obuv-aksessuary/:path*",
        destination: "/katalog/odezhda-obuv-aksessuary/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/otdyh/:path*",
        destination: "/katalog/otdyh/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/transport/:path*",
        destination: "/katalog/transport/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/biznes/:path*",
        destination: "/katalog/biznes/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/uslugi-dlya-doma/:path*",
        destination: "/katalog/uslugi-dlya-doma/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/elektronika/:path*",
        destination: "/katalog/elektronika/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/dlya-doma-i-dachi/:path*",
        destination: "/katalog/dlya-doma-i-dachi/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/instrumenty/:path*",
        destination: "/katalog/instrumenty/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/krasota-i-uhod/:path*",
        destination: "/katalog/krasota-i-uhod/:path*",
        permanent: true,
      },
      {
        source: "/krasnodar/raznoe/:path*",
        destination: "/katalog/raznoe/:path*",
        permanent: true,
      },
      {
        source: "/blizhniy/obyavlenie/:path*",
        destination: "/obyavlenie/:path*",
        permanent: true,
      },
      {
        source: "/blizhniy/vakansiya/:path*",
        destination: "/vakansiya/:path*",
        permanent: true,
      },
      {
        source: "/blizhniy/specialist/:path*",
        destination: "/specialist/:path*",
        permanent: true,
      },
      {
        source: "/blizhniy/oplata/:path*",
        destination: "/oplata/:path*",
        permanent: true,
      },
      {
        source: "/blizhniy/prodavets/:path*",
        destination: "/prodavets/:path*",
        permanent: true,
      },
      {
        source: "/blizhniy/poisk",
        destination: "/poisk",
        permanent: true,
      },
      {
        source: "/blizhniy/yarmarka-masterov",
        destination: "/yarmarka-masterov",
        permanent: true,
      },
      {
        source: "/blizhniy/yarmarka-masterov/zayavka",
        destination: "/yarmarka-masterov/zayavka",
        permanent: true,
      },
      {
        source: "/blizhniy",
        destination: "/",
        permanent: true,
      },
      {
        source: "/blizhniy/:path*",
        destination: "/:path*",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www\\.xn----9sbphbgks4a4a\\.xn--p1ai" }],
        destination: "https://xn----9sbphbgks4a4a.xn--p1ai/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
