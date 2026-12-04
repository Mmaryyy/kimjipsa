import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const target = process.argv[2];
if (!target)
  throw new Error("출력 SQL 경로를 지정해 주세요. DB에는 연결하지 않아요.");
const migration = await readFile(
  "supabase/migrations/20261203000000_project_choices.sql",
  "utf8",
);
const template = await readFile(
  "supabase/tests/project_choices_rehearsal.sql.in",
  "utf8",
);
const boundaries = [
  ...migration.matchAll(/^\s*(begin|commit|rollback)\s*;\s*$/gim),
];
if (
  boundaries.length !== 2 ||
  boundaries[0][1].toLowerCase() !== "begin" ||
  boundaries[1][1].toLowerCase() !== "commit"
)
  throw new Error(
    "마이그레이션 트랜잭션 경계가 바뀌었어요. 리허설 생성기를 검토해 주세요.",
  );
const body = migration.slice(
  boundaries[0].index + boundaries[0][0].length,
  boundaries[1].index,
);
const output = template.replace("-- REHEARSAL_MIGRATION_BODY", body);
if (/^\s*commit\s*;/im.test(output) || !/rollback;\s*$/i.test(output))
  throw new Error("리허설은 ROLLBACK으로만 끝나야 해요.");
await writeFile(path.resolve(target), output, { flag: "wx" });
console.log(
  `리허설 SQL 생성 완료 · ${path.resolve(target)} · 사용자 실행 후 반드시 ROLLBACK을 확인하세요.`,
);
