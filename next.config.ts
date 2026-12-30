import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // oidc-provider는 모델 클래스 이름을 영속 저장과 검증에 사용해요.
  serverExternalPackages: ["oidc-provider"],
  async rewrites() {
    return [
      {
        source: "/.well-known/oauth-authorization-server/api/mcp-oauth",
        destination: "/api/mcp-oauth/.well-known/oauth-authorization-server",
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/mcp-connect",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },
  outputFileTracingIncludes: {
    "/*": ["./src/app/styles/tokens.css"],
  },
  outputFileTracingExcludes: {
    "/*": ["./mocks/**"],
  },
  // 저장소가 관리하는 AGENTS.md에
  // 개발 서버가 규칙을 덧붙이지 않게 해요.
  agentRules: false,
};

export default withSentryConfig(nextConfig, {
  silent: true,
  sourcemaps: { disable: true },
  telemetry: false,
});
