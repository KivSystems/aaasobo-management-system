import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildNormalizedPackageZip,
  normalizeRawScheduleCsvToPackage,
  validateNormalizedImportFiles,
} from "../services/adminImport";

async function main() {
  const [source, firstDay, outDir] = process.argv.slice(2);
  if (
    !source ||
    !firstDay ||
    !outDir ||
    !/^\d{4}-\d{2}-\d{2}$/.test(firstDay)
  ) {
    throw new Error(
      "Usage: preparePilotImport <Data base.csv> <start date YYYY-MM-DD> <private output directory>",
    );
  }
  const { files, report } = normalizeRawScheduleCsvToPackage(
    await readFile(source, "utf8"),
    {
      recurringClasses: {
        startAt: firstDay + "T00:00:00+09:00",
        classTypes: ["R"],
      },
    },
  );
  const result = validateNormalizedImportFiles(files);
  await mkdir(outDir, { recursive: true, mode: 0o700 });
  const diagnostics = report.warnings.map((message) =>
    message.replace(
      /^(Row \d+:).*/,
      "$1 " +
        (message.includes("monthly weeks")
          ? "confirm the monthly week pair in column P"
          : message.includes("weekday")
            ? "check class weekday"
            : "check class time or attendance"),
    ),
  );
  await writeFile(
    join(outDir, "reconciliation.json"),
    JSON.stringify(
      {
        startDateJst: firstDay,
        rawRows: report.rawRows,
        rowsByFile: report.normalizedRowsByFile,
        missingCustomerEmailRows: report.generatedCustomerEmails.map(
          ({ row }) => row,
        ),
        diagnostics,
        validationIssues: result.issues.map(({ file, row, column }) => ({
          file,
          row,
          column,
        })),
        requiredReview: [
          "roster and contact details",
          "instructor working slots",
          "calendar closures",
          "dated bookings, cancellations and outstanding makeup credits",
        ],
      },
      null,
      2,
    ),
    { mode: 0o600, flag: "wx" },
  );
  if (!result.isValid || diagnostics.length) {
    throw new Error(
      "Resolve the rows in reconciliation.json before generating the candidate package.",
    );
  }
  await writeFile(
    join(outDir, "candidate.zip"),
    await buildNormalizedPackageZip(files),
    { mode: 0o600, flag: "wx" },
  );
  console.log(
    "Candidate package prepared. Review the reconciliation report and enrich verified schedules and profiles before importing.",
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
