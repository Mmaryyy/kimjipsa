// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("PL/pgSQL IF 조건의 CASE는 괄호 안에 둔다", () => {
  // Static guard for this delimiter bug, not a PostgreSQL compiler.
  const bareCases = (body: string) => {
    const tokens = [
      ...body.matchAll(
        /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|\\.|[^'\\])*'|"(?:""|[^"])*"|[a-z_][a-z_0-9]*|[();]/gi,
      ),
    ]
      .filter(
        ([token]) =>
          !token.startsWith("--") &&
          !token.startsWith("/*") &&
          !token.startsWith("'") &&
          !token.startsWith('"'),
      )
      .map(([token]) => token.toLowerCase());
    const found: number[] = [];
    for (let index = 0; index < tokens.length; index++) {
      if (
        !["if", "elsif"].includes(tokens[index]) ||
        tokens[index - 1] === "end"
      )
        continue;
      let depth = 0;
      for (let next = index + 1; next < tokens.length; next++) {
        const token = tokens[next];
        if (token === "(") depth++;
        if (token === ")") depth--;
        if (token === "case" && depth === 0) found.push(next);
        if ((token === "then" && depth === 0) || token === ";") break;
      }
    }
    return found;
  };
  expect(
    bareCases(
      "if a is distinct from case when b then c else d end then null; end if;",
    ),
  ).toHaveLength(1);
  expect(
    bareCases(
      "if a is distinct from (case when b then c else d end) then null; end if;",
    ),
  ).toEqual([]);
  expect(
    bareCases(
      "if true then null; elsif a=case when b then c end then null; end if;",
    ),
  ).toHaveLength(1);
  expect(
    bareCases(
      "if exists(select 'case then', \"case\") then null; end if; -- case then",
    ),
  ).toEqual([]);
  for (const path of [
    "supabase/cleanup/20261207_choice_cleanup.sql",
    "supabase/migrations/20261207000000_standalone_project_lists.sql",
  ]) {
    const sql = readFileSync(path, "utf8");
    const bodies = [...sql.matchAll(/\$\$([\s\S]*?)\$\$/g)];
    expect(bodies.length).toBeGreaterThan(0);
    for (const [, body] of bodies) expect(bareCases(body), path).toEqual([]);
  }
});

it("정리 SQL의 date 사본은 UTC 시각이 아닌 한국 날짜로 대조한다", () => {
  const sql = readFileSync(
    "supabase/cleanup/20261207_choice_cleanup.sql",
    "utf8",
  );
  const expectations = [
    ...sql.matchAll(
      /insert into cleanup_expected values \('([^']+)',\$snapshot\$([\s\S]*?)\$snapshot\$::jsonb\);/g,
    ),
  ];
  expect(expectations).toHaveLength(5);
  const rows = new Map(
    expectations.map(([, table, json]) => [
      table,
      JSON.parse(json) as Record<string, unknown>[],
    ]),
  );
  for (const table of ["project_decisions", "project_tasks"]) {
    for (const row of rows.get(table) ?? []) {
      for (const key of ["starts_on", "target_on", "due_on"]) {
        if (row[key] != null) expect(row[key]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  }
  expect(
    rows
      .get("project_decisions")
      ?.find((row) => row.source_ref === "wedd:records/seed-decisions-2")
      ?.due_on,
  ).toBe("2026-11-30");
  expect(
    rows
      .get("project_tasks")
      ?.find((row) => row.source_ref === "wedd:records/seed-tasks-4"),
  ).toMatchObject({ starts_on: "2026-11-01", due_on: "2026-11-30" });
});

it("사본 대조는 정리 대상만 포함하고 나머지는 현재 행을 전후 대조한다", () => {
  const sql = readFileSync(
    "supabase/cleanup/20261207_choice_cleanup.sql",
    "utf8",
  );
  const rows = new Map(
    [
      ...sql.matchAll(
        /insert into cleanup_expected values \('([^']+)',\$snapshot\$([\s\S]*?)\$snapshot\$::jsonb\);/g,
      ),
    ].map(([, table, json]) => [
      table,
      JSON.parse(json) as Record<string, unknown>[],
    ]),
  );
  expect([...rows.keys()].sort()).toEqual([
    "project_decision_opinions",
    "project_decisions",
    "project_list_items",
    "project_lists",
    "project_tasks",
  ]);
  expect(rows.get("project_lists")).toHaveLength(12);
  expect(
    rows.get("project_lists")?.every((row) => row.kind === "candidates"),
  ).toBe(true);
  expect(rows.get("project_decisions")).toHaveLength(12);
  expect(rows.get("project_tasks")).toHaveLength(5);
  expect(rows.get("project_decision_opinions")).toHaveLength(1);
  expect(rows.get("project_list_items")).toHaveLength(29);
  const guard = sql.slice(
    sql.indexOf("-- Lock the entire target"),
    sql.indexOf("-- Capture rows"),
  );
  expect(guard).toContain("project_modules_changed");
  expect(guard).toContain("gift_quantity_source_changed");
  expect(guard).toContain("snapshot_changed");
  expect(guard).toContain("jsonb_array_length(rows)");
  expect(guard).not.toMatch(/<>\s*(68|78|39|6)\b|kind='people'\)<>2/);
  for (const kind of ["people_lists", "areas", "people", "tasks"]) {
    expect(sql).toContain(`count(*) from cleanup_before where kind='${kind}'`);
  }
  expect(sql).toContain("roster_changed");
  expect(sql).toContain("area_changed");
  expect(sql).toContain("project_changed");
});
