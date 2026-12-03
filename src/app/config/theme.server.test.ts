// @vitest-environment node
import { readFileSync } from "node:fs";
import { parse } from "postcss";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("node:fs", { spy: true });

beforeEach(() => {
  vi.resetModules();
  vi.mocked(readFileSync).mockReset();
});

it("앱 토큰의 실제 라이트·다크 배경을 읽어요", async () => {
  const css = readFileSync("src/app/styles/tokens.css", "utf8");
  const tokens = parse(css);
  let light: string | undefined;
  let dark: string | undefined;
  tokens.walkDecls("--bg", ({ parent, value }) => {
    if (parent?.type !== "rule" || parent.parent !== tokens) return;
    const { selectors } = parent;
    if (selectors.includes('[data-theme="light"]')) light ??= value.trim();
    if (selectors.includes('[data-theme="dark"]')) dark ??= value.trim();
  });
  expect(light).toBeDefined();
  expect(dark).toBeDefined();
  expect(light).not.toBe(dark);

  const { themeBackground } = await import("./theme.server");
  expect(themeBackground).toEqual({ light, dark });
});

it("정확한 선택자와 직접 선언된 배경 토큰만 읽어요", async () => {
  vi.mocked(readFileSync).mockReturnValue(`
    /* [data-theme="light"] { --bg: ignored; } */
    html[data-theme="light"] { --bg: ignored; }
    :root, [data-theme="light"]
    {
      --bg-accent: ignored;
      & > * { --bg: ignored; }
      --bg: var(--fixture-light)
    }
    [data-theme="dark"]{--bg:var(--fixture-dark)}
  `);
  const { themeBackground } = await import("./theme.server");
  expect(themeBackground).toEqual({
    light: "var(--fixture-light)",
    dark: "var(--fixture-dark)",
  });
});

it("정확한 배경 토큰이 없으면 모듈을 로드할 때 실패해요", async () => {
  vi.mocked(readFileSync).mockReturnValue(`
    [data-theme="light"] { --bg-accent: ignored; & > * { --bg: ignored; } }
    [data-theme="dark"] { --bg: var(--fixture-dark); }
  `);
  await expect(import("./theme.server")).rejects.toThrow(
    '배경 토큰 누락: [data-theme="light"]',
  );
});
