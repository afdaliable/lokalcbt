import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exportBankWorkbook } from "../../apps/server/src/lib/bank-excel";
import { mathQuestions } from "../../apps/server/src/lib/example-questions";
import { studentTemplate } from "../../apps/server/src/lib/xlsx";
import { root } from "./release-utils";

const dir = join(root, "templates");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "import-siswa.xlsx"), studentTemplate());
writeFileSync(
  join(dir, "import-soal.xlsx"),
  exportBankWorkbook(
    mathQuestions().map((draft) => ({ ...draft, tags: ["contoh"], stimulusTitle: null })),
    [],
    () => null,
  ),
);
