// @vitest-environment node
import { ESLint } from "eslint";
import { expect, it } from "vitest";
it("조건부 variant의 의미 이름을 허용하고 실제 스타일의 색은 검출한다", async () => {
  const lint = new ESLint();
  const [result] = await lint.lintText(
    'const active=true; const view=<><Button variant={active ? "gray" : "primary"}/><div style={{color:active ? "gray":"white"}}/></>',
    { filePath: "src/pages/project/color-check.tsx" },
  );
  expect(
    result.messages.filter(
      ({ ruleId }) => ruleId === "tokens/no-color-literals",
    ),
  ).toHaveLength(2);
});
