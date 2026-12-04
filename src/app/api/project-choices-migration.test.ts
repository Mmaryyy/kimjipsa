// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
it("리허설은 전체 이전을 포함하고 COMMIT을 차단하며 ROLLBACK으로 끝난다", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "choices-rehearsal-"));
  try {
    const target = path.join(dir, "rehearsal.sql");
    execFileSync(process.execPath, [
      "scripts/rehearse-project-choices.mjs",
      target,
    ]);
    const sql = readFileSync(target, "utf8");
    expect(sql).not.toMatch(/^\s*commit\s*;/im);
    expect(sql).toMatch(/rollback;\s*$/i);
    expect(sql).toContain("REHEARSAL_COMMIT_FORBIDDEN");
    expect(sql).toContain("deferrable initially deferred");
    expect(sql).toContain("CHOICES_REHEARSAL_OK_PENDING_ROLLBACK");
    expect(sql).toContain(
      "alter table public.project_tasks add unique(id,project_id,family_id)",
    );
    expect(sql).toContain("with ordinality as option_line(value,ordinality)");
    expect(sql).toContain("create or replace function public.agent_cleanup");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
