// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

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
