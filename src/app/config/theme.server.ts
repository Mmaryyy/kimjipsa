import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, type Declaration, type Rule } from "postcss";

// 메타데이터도 앱 CSS와 같은 원본에서 읽어요. 토큰 누락은 빌드에서 실패해요.
const tokenPath = join(process.cwd(), "src/app/styles/tokens.css");
const tokens = parse(readFileSync(tokenPath, "utf8"), { from: tokenPath });

function background(selector: string): string {
  const rule = tokens.nodes.find(
    (node): node is Rule =>
      node.type === "rule" && node.selectors.includes(selector),
  );
  const declaration = rule?.nodes.find(
    (node): node is Declaration => node.type === "decl" && node.prop === "--bg",
  );
  const color = declaration?.value.trim();
  if (!color) throw new Error(`배경 토큰 누락: ${selector}`);
  return color;
}

export const themeBackground = {
  light: background('[data-theme="light"]'),
  dark: background('[data-theme="dark"]'),
};
