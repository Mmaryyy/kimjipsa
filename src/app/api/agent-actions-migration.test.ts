// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

it("BOT-07 / SCN-BOT-5: 확인 실행 SQL에서 actions 별칭이 루프 변수와 충돌하지 않아요", () => {
  const directory = "supabase/migrations";
  const definition =
    /create (?:or replace )?function private\.execute_agent_actions_with_unbatched_inventory\([\s\S]*?\$\$([\s\S]*?)\$\$;/i;
  const body = readdirSync(directory)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .reverse()
    .map((file) =>
      readFileSync(`${directory}/${file}`, "utf8").match(definition),
    )
    .find(Boolean)?.[1];

  expect(body).toBeDefined();
  expect(body).not.toMatch(/jsonb_array_elements\(actions\)\s+(?:as\s+)?a\b/i);
});
