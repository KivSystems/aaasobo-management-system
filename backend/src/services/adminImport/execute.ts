import {
  firstWeeklyOccurrence,
  getWeeklyParts,
} from "../programScheduleOccurrences";
import { isTwiceMonthlyPlan } from "./monthlyReservations";
import { InstructorBirthday } from "../../../../shared/schemas/instructors";
import JSZip from "jszip";
import { InstructorProgram, Prisma, Status } from "@prisma/client";
import { prisma } from "../../../prisma/prismaClient";
import {
  importMakeupGrant,
  MAX_IMPORTED_MAKEUP_CREDITS,
} from "../makeupCreditsService";
import { hashPassword } from "../../utils/commonUtils";
import {
  MANDATORY_NORMALIZED_FILES,
  NORMALIZED_FILES,
  NORMALIZED_HEADERS,
  normalizeCsvCell,
  parseCsv,
  type NormalizedFileName,
} from "./normalize";

type RowByFile = {
  "plans.csv": Record<
    | "plan_ref"
    | "name"
    | "description"
    | "weekly_class_times"
    | "twice_monthly"
    | "english_background"
    | "termination_at",
    string
  >;
  "customers.csv": Record<
    | "customer_ref"
    | "name"
    | "email"
    | "temp_password"
    | "prefecture"
    | "termination_at"
    | "has_seen_welcome",
    string
  > & { makeup_credit_count?: string };
  "children.csv": Record<
    "child_ref" | "customer_ref" | "name" | "birthdate" | "personal_info",
    string
  >;
  "subscriptions.csv": Record<
    | "subscription_ref"
    | "customer_ref"
    | "plan_ref"
    | "select_type"
    | "start_at"
    | "end_at",
    string
  >;
  "instructors.csv": Record<
    | "instructor_ref"
    | "name"
    | "email"
    | "temp_password"
    | "class_url"
    | "icon"
    | "nickname"
    | "meeting_id"
    | "passcode"
    | "birthdate"
    | "favorite_food"
    | "hobby"
    | "life_history"
    | "message_for_children"
    | "skill"
    | "working_time"
    | "english_background"
    | "termination_at",
    string
  >;
  "instructor_fees.csv": Record<
    | "instructor_ref"
    | "currency"
    | "effective_from"
    | "effective_to"
    | "trial_fee"
    | "regular_fee"
    | "cancel_fee"
    | "cancel_without_notice_fee"
    | "monthly_cancel_fee",
    string
  >;
  "instructor_schedules.csv": Record<
    | "instructor_ref"
    | "effective_from"
    | "effective_to"
    | "timezone"
    | "weekday"
    | "start_time",
    string
  >;
  "instructor_absences.csv": Record<"instructor_ref" | "absent_at", string> & {
    program?: string;
  };
  "instructor_program_schedules.csv": Record<
    "instructor_ref" | "program" | "weekday" | "start_time" | "effective_from",
    string
  > & { name?: string };
  "events.csv": Record<"event_ref" | "name" | "color", string>;
  "schedules.csv": Record<"schedule_ref" | "date" | "event_ref", string>;
  "system_status.csv": Record<"status", string>;
  "recurring_classes.csv": Record<
    | "recurring_class_ref"
    | "subscription_ref"
    | "instructor_ref"
    | "start_at"
    | "end_at"
    | "is_group",
    string
  >;
  "recurring_class_attendance.csv": Record<
    "recurring_class_ref" | "child_ref",
    string
  >;
  "classes.csv": Record<
    | "class_ref"
    | "customer_ref"
    | "instructor_ref"
    | "recurring_class_ref"
    | "subscription_ref"
    | "date_time"
    | "status"
    | "rebookable_until"
    | "class_code"
    | "is_free_trial",
    string
  >;
  "class_attendance.csv": Record<"class_ref" | "child_ref", string>;
};

type HeaderKeysFor<K extends NormalizedFileName> = keyof RowByFile[K] & string;
type HeaderValuesByFile = typeof NORMALIZED_HEADERS;
type RequiredHeaderKeysFor<K extends NormalizedFileName> = {
  [Key in HeaderKeysFor<K>]: Pick<RowByFile[K], Key> extends Required<
    Pick<RowByFile[K], Key>
  >
    ? Key
    : never;
}[HeaderKeysFor<K>];

const OPTIONAL_TRAILING_HEADER: Partial<Record<NormalizedFileName, string>> = {
  "instructor_absences.csv": "program",
  "instructor_program_schedules.csv": "name",
  "customers.csv": "makeup_credit_count",
  "plans.csv": "twice_monthly",
  "recurring_classes.csv": "is_group",
};

type MissingRowKeysInHeaders = {
  [K in NormalizedFileName]: Exclude<
    RequiredHeaderKeysFor<K>,
    HeaderValuesByFile[K][number]
  >;
}[NormalizedFileName];

type ExtraHeaderKeysNotInRows = {
  [K in NormalizedFileName]: Exclude<
    HeaderValuesByFile[K][number],
    HeaderKeysFor<K>
  >;
}[NormalizedFileName];

type AssertNever<T extends never> = T;
type _CheckMissingRowKeysInHeaders = AssertNever<MissingRowKeysInHeaders>;
type _CheckExtraHeaderKeysNotInRows = AssertNever<ExtraHeaderKeysNotInRows>;

interface ImportValidationIssue {
  file: NormalizedFileName;
  row: number | null;
  column: string | null;
  message: string;
}

interface ImportValidationReport {
  rowsByFile: Record<NormalizedFileName, number>;
}

interface ImportValidationResult {
  isValid: boolean;
  issues: ImportValidationIssue[];
  report: ImportValidationReport;
}

const REF_PATTERN = /^[A-Z]{2}[0-9]{4,}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;
const STATUS_VALUES = new Set([
  "booked",
  "reservedMonthly",
  "completed",
  "canceledByCustomer",
  "canceledByInstructor",
  "canceledByAdmin",
  "pending",
  "rebooked",
  "declined",
]);
const IMPORT_TRANSACTION_TIMEOUT_MS = 180_000;
export const IMPORT_RESET_TABLES = [
  "ClassChangeOutbox",
  "ClassChangeHistory",
  "MakeupCreditEntry",
  "ClassAttendance",
  "Class",
  "MonthlyClassSelection",
  "RecurringClassAttendance",
  "RecurringClass",
  "Subscription",
  "Child",
  "Customer",
  "InstructorAbsence",
  "InstructorProgramSlot",
  "InstructorProgramSchedule",
  "InstructorSlot",
  "InstructorSchedule",
  "InstructorFee",
  "InstructorTagAssignment",
  "InstructorTagCatalog",
  "Instructor",
  "MessageBoardPost",
  "Schedule",
  "Event",
  "Plan",
  "SystemStatus",
  "PasswordResetToken",
  "VerificationToken",
] as const;
export const IMPORT_PRESERVED_TABLES = ["Admin"] as const;
const IMPORT_RESET_TRUNCATE_SQL = `TRUNCATE TABLE ${IMPORT_RESET_TABLES.filter(
  (table) => table !== "ClassChangeOutbox" && table !== "ClassChangeHistory",
)
  .map((table) => `"${table}"`)
  .join(", ")} RESTART IDENTITY CASCADE`;

interface RowEnvelope<T> {
  rowNumber: number;
  data: T;
}

type ParsedNormalizedRows = {
  "plans.csv": RowEnvelope<RowByFile["plans.csv"]>[];
  "customers.csv": RowEnvelope<RowByFile["customers.csv"]>[];
  "children.csv": RowEnvelope<RowByFile["children.csv"]>[];
  "subscriptions.csv": RowEnvelope<RowByFile["subscriptions.csv"]>[];
  "instructors.csv": RowEnvelope<RowByFile["instructors.csv"]>[];
  "instructor_fees.csv": RowEnvelope<RowByFile["instructor_fees.csv"]>[];
  "instructor_schedules.csv": RowEnvelope<
    RowByFile["instructor_schedules.csv"]
  >[];
  "instructor_absences.csv": RowEnvelope<
    RowByFile["instructor_absences.csv"]
  >[];
  "instructor_program_schedules.csv": RowEnvelope<
    RowByFile["instructor_program_schedules.csv"]
  >[];
  "events.csv": RowEnvelope<RowByFile["events.csv"]>[];
  "schedules.csv": RowEnvelope<RowByFile["schedules.csv"]>[];
  "system_status.csv": RowEnvelope<RowByFile["system_status.csv"]>[];
  "recurring_classes.csv": RowEnvelope<RowByFile["recurring_classes.csv"]>[];
  "recurring_class_attendance.csv": RowEnvelope<
    RowByFile["recurring_class_attendance.csv"]
  >[];
  "classes.csv": RowEnvelope<RowByFile["classes.csv"]>[];
  "class_attendance.csv": RowEnvelope<RowByFile["class_attendance.csv"]>[];
};

type TxClient = Prisma.TransactionClient;

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function isValidDateTime(value: string): boolean {
  if (!DATETIME_PATTERN.test(value)) {
    return false;
  }
  const date = new Date(value);
  return !Number.isNaN(date.getTime());
}

function isValidTime(value: string): boolean {
  if (!TIME_PATTERN.test(value)) {
    return false;
  }
  const [hours, minutes] = value.split(":").map(Number);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function normalizeCell(value: string | undefined): string {
  return normalizeCsvCell(value);
}

function addIssue(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number | null,
  column: string | null,
  message: string,
) {
  issues.push({ file, row, column, message });
}

function assertRequired(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
) {
  if (!value) {
    addIssue(issues, file, row, column, "Value is required");
  }
}

function assertRefFormat(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
) {
  if (!value) {
    return;
  }
  if (!REF_PATTERN.test(value)) {
    addIssue(
      issues,
      file,
      row,
      column,
      `Reference key must match ${REF_PATTERN.source}`,
    );
  }
}

function assertBoolean(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
) {
  if (!value) {
    return;
  }
  if (value !== "true" && value !== "false") {
    addIssue(issues, file, row, column, 'Boolean must be "true" or "false"');
  }
}

function assertDate(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
) {
  if (!value) {
    return;
  }
  if (!isValidDate(value)) {
    addIssue(issues, file, row, column, "Date must be YYYY-MM-DD");
  }
}

function assertDateTime(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
) {
  if (!value) {
    return;
  }
  if (!isValidDateTime(value)) {
    addIssue(
      issues,
      file,
      row,
      column,
      "DateTime must be ISO 8601 with timezone",
    );
  }
}

function assertTime(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
) {
  if (!value) {
    return;
  }
  if (!isValidTime(value)) {
    addIssue(issues, file, row, column, "Time must be HH:mm");
  }
}

function assertUnique(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  rows: RowEnvelope<Record<string, string>>[],
  columns: string[],
  label: string,
) {
  const seen = new Map<string, number>();
  for (const row of rows) {
    const values = columns.map((column) => row.data[column]);
    if (values.some((value) => !value)) {
      continue;
    }
    const key = values.join("\u0000");
    const firstRow = seen.get(key);
    if (firstRow) {
      addIssue(
        issues,
        file,
        row.rowNumber,
        columns.join(","),
        `${label} must be unique (already used on row ${firstRow})`,
      );
    } else {
      seen.set(key, row.rowNumber);
    }
  }
}

function assertExists(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
  refSet: Set<string>,
  targetFile: NormalizedFileName,
) {
  if (!value) {
    return;
  }
  if (!refSet.has(value)) {
    addIssue(
      issues,
      file,
      row,
      column,
      `Reference \"${value}\" does not exist in ${targetFile}`,
    );
  }
}

function assertEnglishBackground(
  issues: ImportValidationIssue[],
  file: NormalizedFileName,
  row: number,
  column: string,
  value: string,
) {
  if (!value) return;

  if (!["0", "1", "2"].includes(value)) {
    addIssue(
      issues,
      file,
      row,
      column,
      'english_background must be one of "0", "1", or "2"',
    );
  }
}

function parseFileRows<K extends NormalizedFileName>(
  file: K,
  content: string,
  issues: ImportValidationIssue[],
): RowEnvelope<RowByFile[K]>[] {
  const parsedRows = parseCsv(content);
  if (parsedRows.length === 0) {
    addIssue(issues, file, null, null, "CSV must include a header row");
    return [];
  }

  const canonicalHeaders = NORMALIZED_HEADERS[file] as readonly string[];
  const optionalHeader = OPTIONAL_TRAILING_HEADER[file];
  const requiredHeaders =
    optionalHeader && canonicalHeaders.at(-1) === optionalHeader
      ? canonicalHeaders.slice(0, -1)
      : canonicalHeaders;
  const actualHeaders = (parsedRows[0] ?? []).map(normalizeCell);
  const expectedHeaders =
    optionalHeader && actualHeaders[requiredHeaders.length] === optionalHeader
      ? [...requiredHeaders, optionalHeader]
      : requiredHeaders;
  const sameLength = actualHeaders.length === expectedHeaders.length;
  const sameOrder = expectedHeaders.every(
    (header, index) => actualHeaders[index] === header,
  );

  if (!sameLength || !sameOrder) {
    addIssue(
      issues,
      file,
      1,
      null,
      `Header mismatch. Expected: ${expectedHeaders.join(",")}`,
    );
    return [];
  }

  const rows: RowEnvelope<RowByFile[K]>[] = [];
  for (let i = 1; i < parsedRows.length; i += 1) {
    const row = parsedRows[i];
    if (row.length === 1 && normalizeCell(row[0]) === "") {
      continue;
    }

    if (row.length > expectedHeaders.length) {
      addIssue(
        issues,
        file,
        i + 1,
        null,
        `Row has too many columns. Expected ${expectedHeaders.length}`,
      );
      continue;
    }

    const normalized: Record<string, string> = {};
    for (let col = 0; col < expectedHeaders.length; col += 1) {
      const header = expectedHeaders[col];
      normalized[header] = normalizeCell(row[col]);
    }

    rows.push({
      rowNumber: i + 1,
      data: normalized as RowByFile[K],
    });
  }

  return rows;
}

function parseNormalizedRows(
  files: Partial<Record<NormalizedFileName, string>>,
  issues: ImportValidationIssue[],
): ParsedNormalizedRows {
  return {
    "plans.csv": parseFileRows("plans.csv", files["plans.csv"] ?? "", issues),
    "customers.csv": parseFileRows(
      "customers.csv",
      files["customers.csv"] ?? "",
      issues,
    ),
    "children.csv": parseFileRows(
      "children.csv",
      files["children.csv"] ?? "",
      issues,
    ),
    "subscriptions.csv": parseFileRows(
      "subscriptions.csv",
      files["subscriptions.csv"] ?? "",
      issues,
    ),
    "instructors.csv": parseFileRows(
      "instructors.csv",
      files["instructors.csv"] ?? "",
      issues,
    ),
    "instructor_fees.csv": parseFileRows(
      "instructor_fees.csv",
      files["instructor_fees.csv"] ?? "",
      issues,
    ),
    "instructor_schedules.csv": parseFileRows(
      "instructor_schedules.csv",
      files["instructor_schedules.csv"] ?? "",
      issues,
    ),
    "instructor_absences.csv": parseFileRows(
      "instructor_absences.csv",
      files["instructor_absences.csv"] ?? "",
      issues,
    ),
    "instructor_program_schedules.csv":
      files["instructor_program_schedules.csv"] === undefined
        ? []
        : parseFileRows(
            "instructor_program_schedules.csv",
            files["instructor_program_schedules.csv"],
            issues,
          ),
    "events.csv": parseFileRows(
      "events.csv",
      files["events.csv"] ?? "",
      issues,
    ),
    "schedules.csv": parseFileRows(
      "schedules.csv",
      files["schedules.csv"] ?? "",
      issues,
    ),
    "system_status.csv": parseFileRows(
      "system_status.csv",
      files["system_status.csv"] ?? "",
      issues,
    ),
    "recurring_classes.csv": parseFileRows(
      "recurring_classes.csv",
      files["recurring_classes.csv"] ?? "",
      issues,
    ),
    "recurring_class_attendance.csv": parseFileRows(
      "recurring_class_attendance.csv",
      files["recurring_class_attendance.csv"] ?? "",
      issues,
    ),
    "classes.csv": parseFileRows(
      "classes.csv",
      files["classes.csv"] ?? "",
      issues,
    ),
    "class_attendance.csv": parseFileRows(
      "class_attendance.csv",
      files["class_attendance.csv"] ?? "",
      issues,
    ),
  };
}

export async function extractNormalizedFilesFromZip(
  zipBuffer: Buffer,
): Promise<Partial<Record<NormalizedFileName, string>>> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const files: Partial<Record<NormalizedFileName, string>> = {};

  for (const fileName of NORMALIZED_FILES) {
    const entry = zip.file(fileName);
    if (!entry) {
      continue;
    }
    files[fileName] = await entry.async("string");
  }

  return files;
}

function instructorTimeKey(instructorRef: string, dateTime: string): string {
  return `${instructorRef}|${Date.parse(dateTime)}`;
}

export function validateNormalizedImportFiles(
  files: Partial<Record<NormalizedFileName, string>>,
): ImportValidationResult {
  const issues: ImportValidationIssue[] = [];

  for (const fileName of MANDATORY_NORMALIZED_FILES) {
    if (typeof files[fileName] !== "string") {
      addIssue(
        issues,
        fileName,
        null,
        null,
        `Missing required file: ${fileName}`,
      );
    }
  }

  const parsed = parseNormalizedRows(files, issues);

  const rowsByFile: Record<NormalizedFileName, number> = {
    "plans.csv": parsed["plans.csv"].length,
    "customers.csv": parsed["customers.csv"].length,
    "children.csv": parsed["children.csv"].length,
    "subscriptions.csv": parsed["subscriptions.csv"].length,
    "instructors.csv": parsed["instructors.csv"].length,
    "instructor_fees.csv": parsed["instructor_fees.csv"].length,
    "instructor_schedules.csv": parsed["instructor_schedules.csv"].length,
    "instructor_absences.csv": parsed["instructor_absences.csv"].length,
    "instructor_program_schedules.csv":
      parsed["instructor_program_schedules.csv"].length,
    "events.csv": parsed["events.csv"].length,
    "schedules.csv": parsed["schedules.csv"].length,
    "system_status.csv": parsed["system_status.csv"].length,
    "recurring_classes.csv": parsed["recurring_classes.csv"].length,
    "recurring_class_attendance.csv":
      parsed["recurring_class_attendance.csv"].length,
    "classes.csv": parsed["classes.csv"].length,
    "class_attendance.csv": parsed["class_attendance.csv"].length,
  };

  for (const row of parsed["plans.csv"]) {
    assertRequired(
      issues,
      "plans.csv",
      row.rowNumber,
      "plan_ref",
      row.data.plan_ref,
    );
    assertRequired(issues, "plans.csv", row.rowNumber, "name", row.data.name);
    if (
      row.data.twice_monthly &&
      !["true", "false"].includes(row.data.twice_monthly)
    ) {
      addIssue(
        issues,
        "plans.csv",
        row.rowNumber,
        "twice_monthly",
        "twice_monthly must be true or false",
      );
    }
    assertRefFormat(
      issues,
      "plans.csv",
      row.rowNumber,
      "plan_ref",
      row.data.plan_ref,
    );
    if (
      row.data.weekly_class_times &&
      !/^\d+$/.test(row.data.weekly_class_times)
    ) {
      addIssue(
        issues,
        "plans.csv",
        row.rowNumber,
        "weekly_class_times",
        "weekly_class_times must be an integer",
      );
    }
    assertRequired(
      issues,
      "plans.csv",
      row.rowNumber,
      "english_background",
      row.data.english_background,
    );
    assertDateTime(
      issues,
      "plans.csv",
      row.rowNumber,
      "termination_at",
      row.data.termination_at,
    );
  }

  for (const row of parsed["customers.csv"]) {
    const creditCount = row.data.makeup_credit_count;
    if (
      creditCount &&
      (!/^\d+$/.test(creditCount) ||
        Number(creditCount) > MAX_IMPORTED_MAKEUP_CREDITS)
    ) {
      addIssue(
        issues,
        "customers.csv",
        row.rowNumber,
        "makeup_credit_count",
        `Expected a whole number from 0 to ${MAX_IMPORTED_MAKEUP_CREDITS}`,
      );
    }
    assertRequired(
      issues,
      "customers.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertRequired(
      issues,
      "customers.csv",
      row.rowNumber,
      "email",
      row.data.email,
    );
    assertRefFormat(
      issues,
      "customers.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertBoolean(
      issues,
      "customers.csv",
      row.rowNumber,
      "has_seen_welcome",
      row.data.has_seen_welcome,
    );
    assertDateTime(
      issues,
      "customers.csv",
      row.rowNumber,
      "termination_at",
      row.data.termination_at,
    );
  }

  for (const row of parsed["children.csv"]) {
    assertRequired(
      issues,
      "children.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
    );
    assertRequired(
      issues,
      "children.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertRefFormat(
      issues,
      "children.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
    );
    assertRefFormat(
      issues,
      "children.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertDate(
      issues,
      "children.csv",
      row.rowNumber,
      "birthdate",
      row.data.birthdate,
    );
  }

  for (const row of parsed["subscriptions.csv"]) {
    assertRequired(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "subscription_ref",
      row.data.subscription_ref,
    );
    assertRequired(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertRequired(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "plan_ref",
      row.data.plan_ref,
    );
    assertRequired(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "select_type",
      row.data.select_type,
    );
    assertRefFormat(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "subscription_ref",
      row.data.subscription_ref,
    );
    assertRefFormat(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertRefFormat(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "plan_ref",
      row.data.plan_ref,
    );
    assertDateTime(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "start_at",
      row.data.start_at,
    );
    assertDateTime(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "end_at",
      row.data.end_at,
    );
  }

  for (const row of parsed["instructors.csv"]) {
    assertRequired(
      issues,
      "instructors.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    // These are non-null unique strings in the Instructor table. In particular,
    // an empty icon is stored as "", not SQL NULL, and multiple empty icons
    // would otherwise bypass assertUnique and fail during insertion.
    for (const column of [
      "email",
      "class_url",
      "icon",
      "nickname",
      "meeting_id",
      "passcode",
    ] as const) {
      assertRequired(
        issues,
        "instructors.csv",
        row.rowNumber,
        column,
        row.data[column],
      );
    }
    assertRefFormat(
      issues,
      "instructors.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertEnglishBackground(
      issues,
      "instructors.csv",
      row.rowNumber,
      "english_background",
      row.data.english_background,
    );
    if (!InstructorBirthday.safeParse(row.data.birthdate).success) {
      addIssue(
        issues,
        "instructors.csv",
        row.rowNumber,
        "birthdate",
        "Birthday must be a valid MM-DD",
      );
    }
    assertDateTime(
      issues,
      "instructors.csv",
      row.rowNumber,
      "termination_at",
      row.data.termination_at,
    );
  }

  for (const row of parsed["instructor_fees.csv"]) {
    assertRequired(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertRequired(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "currency",
      row.data.currency,
    );
    assertRequired(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "effective_from",
      row.data.effective_from,
    );
    assertRequired(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "trial_fee",
      row.data.trial_fee,
    );
    assertRequired(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "regular_fee",
      row.data.regular_fee,
    );
    assertRequired(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "cancel_fee",
      row.data.cancel_fee,
    );
    assertRequired(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "cancel_without_notice_fee",
      row.data.cancel_without_notice_fee,
    );
    assertRefFormat(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertDate(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "effective_from",
      row.data.effective_from,
    );
    assertDate(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "effective_to",
      row.data.effective_to,
    );
    if (row.data.currency && !/^[A-Z]{3}$/.test(row.data.currency)) {
      addIssue(
        issues,
        "instructor_fees.csv",
        row.rowNumber,
        "currency",
        "currency must be a 3-letter uppercase code",
      );
    }
    for (const [column, value] of [
      ["trial_fee", row.data.trial_fee],
      ["regular_fee", row.data.regular_fee],
      ["cancel_fee", row.data.cancel_fee],
      ["cancel_without_notice_fee", row.data.cancel_without_notice_fee],
      ["monthly_cancel_fee", row.data.monthly_cancel_fee],
    ] as const) {
      if (value && !/^\d+$/.test(value)) {
        addIssue(
          issues,
          "instructor_fees.csv",
          row.rowNumber,
          column,
          `${column} must be a non-negative integer`,
        );
      }
    }
  }

  for (const row of parsed["instructor_schedules.csv"]) {
    assertRequired(
      issues,
      "instructor_schedules.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertRefFormat(
      issues,
      "instructor_schedules.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertDate(
      issues,
      "instructor_schedules.csv",
      row.rowNumber,
      "effective_from",
      row.data.effective_from,
    );
    assertDate(
      issues,
      "instructor_schedules.csv",
      row.rowNumber,
      "effective_to",
      row.data.effective_to,
    );
    if (row.data.weekday && !/^\d$/.test(row.data.weekday)) {
      addIssue(
        issues,
        "instructor_schedules.csv",
        row.rowNumber,
        "weekday",
        "weekday must be 0-6",
      );
    }
    if (row.data.weekday) {
      const weekday = Number(row.data.weekday);
      if (weekday < 0 || weekday > 6) {
        addIssue(
          issues,
          "instructor_schedules.csv",
          row.rowNumber,
          "weekday",
          "weekday must be 0-6",
        );
      }
    }
    assertTime(
      issues,
      "instructor_schedules.csv",
      row.rowNumber,
      "start_time",
      row.data.start_time,
    );
  }

  const programByWeeklySlot = new Map<
    string,
    RowEnvelope<RowByFile["instructor_program_schedules.csv"]>
  >();
  const instructorByRef = new Map(
    parsed["instructors.csv"].map(({ data }) => [data.instructor_ref, data]),
  );
  for (const row of parsed["instructor_program_schedules.csv"]) {
    const file = "instructor_program_schedules.csv";
    const {
      instructor_ref,
      program,
      weekday,
      start_time,
      effective_from,
      name,
    } = row.data;
    if (name !== undefined && (!name || name.length > 200))
      addIssue(
        issues,
        file,
        row.rowNumber,
        "name",
        "Name must be 1-200 characters",
      );
    for (const column of [
      "instructor_ref",
      "program",
      "weekday",
      "start_time",
      "effective_from",
    ] as const)
      assertRequired(issues, file, row.rowNumber, column, row.data[column]);
    assertRefFormat(
      issues,
      file,
      row.rowNumber,
      "instructor_ref",
      instructor_ref,
    );
    assertDate(issues, file, row.rowNumber, "effective_from", effective_from);
    if (!Object.values(InstructorProgram).some((value) => value === program))
      addIssue(
        issues,
        file,
        row.rowNumber,
        "program",
        "program must be CLUB or ALA",
      );
    if (!/^[0-6]$/.test(weekday))
      addIssue(issues, file, row.rowNumber, "weekday", "weekday must be 0-6");
    if (!/^(?:[01][0-9]|2[0-3]):(?:00|30)$/.test(start_time))
      addIssue(
        issues,
        file,
        row.rowNumber,
        "start_time",
        "start_time must be a half-hour JST slot (HH:MM)",
      );
    if (
      !isValidDate(effective_from) ||
      !/^[0-6]$/.test(weekday) ||
      !/^(?:[01][0-9]|2[0-3]):(?:00|30)$/.test(start_time)
    )
      continue;
    const key = [instructor_ref, weekday, start_time].join("|");
    if (programByWeeklySlot.has(key))
      addIssue(
        issues,
        file,
        row.rowNumber,
        null,
        "Duplicate instructor weekly program slot",
      );
    programByWeeklySlot.set(key, row);
    const terminationAt = instructorByRef.get(instructor_ref)?.termination_at;
    if (
      terminationAt &&
      Date.parse(terminationAt) <=
        firstWeeklyOccurrence(
          Number(weekday),
          start_time,
          new Date(`${effective_from}T00:00:00+09:00`),
        ).getTime()
    )
      addIssue(
        issues,
        file,
        row.rowNumber,
        "instructor_ref",
        "Instructor terminates before the first program occurrence",
      );
  }
  function programForDate(instructorRef: string, dateTime: string) {
    const date = new Date(dateTime);
    if (!Number.isFinite(date.getTime())) return undefined;
    const { weekday, startTime } = getWeeklyParts(date);
    return programByWeeklySlot.get(
      [instructorRef, weekday, startTime].join("|"),
    );
  }

  const monthlyOccupancy = new Set<string>();
  const classOccupancy = new Set<string>();
  for (const row of parsed["classes.csv"]) {
    if (
      !["booked", "rebooked", "completed", "reservedMonthly"].includes(
        row.data.status,
      )
    )
      continue;
    const key = instructorTimeKey(row.data.instructor_ref, row.data.date_time);
    if (
      row.data.instructor_ref &&
      row.data.date_time &&
      (monthlyOccupancy.has(key) ||
        (row.data.status === "reservedMonthly" && classOccupancy.has(key)))
    ) {
      addIssue(
        issues,
        "classes.csv",
        row.rowNumber,
        "date_time",
        "Monthly reservation overlaps an occupied class",
      );
    }
    classOccupancy.add(key);
    if (row.data.status === "reservedMonthly") monthlyOccupancy.add(key);
    const program = programForDate(row.data.instructor_ref, row.data.date_time);
    if (
      program &&
      Date.parse(row.data.date_time) >=
        Date.parse(`${program.data.effective_from}T00:00:00+09:00`)
    )
      addIssue(
        issues,
        "classes.csv",
        row.rowNumber,
        "date_time",
        "Weekly program schedule overlaps an occupied class",
      );
  }
  for (const row of parsed["recurring_classes.csv"]) {
    const program = programForDate(row.data.instructor_ref, row.data.start_at);
    if (!program) continue;
    const first = firstWeeklyOccurrence(
      Number(program.data.weekday),
      program.data.start_time,
      new Date(
        Math.max(
          Date.parse(row.data.start_at),
          Date.parse(`${program.data.effective_from}T00:00:00+09:00`),
        ),
      ),
    );
    if (!row.data.end_at || first.getTime() < Date.parse(row.data.end_at))
      addIssue(
        issues,
        "recurring_classes.csv",
        row.rowNumber,
        "start_at",
        "Weekly program schedule overlaps a recurring class",
      );
  }

  for (const row of parsed["instructor_absences.csv"]) {
    if (row.data.program)
      addIssue(
        issues,
        "instructor_absences.csv",
        row.rowNumber,
        "program",
        "Legacy dated program slots must be moved to instructor_program_schedules.csv with explicit weekday, start_time and effective_from",
      );
    if (
      monthlyOccupancy.has(
        instructorTimeKey(row.data.instructor_ref, row.data.absent_at),
      )
    )
      addIssue(
        issues,
        "instructor_absences.csv",
        row.rowNumber,
        "absent_at",
        "Instructor absence overlaps a monthly reservation",
      );
    assertRequired(
      issues,
      "instructor_absences.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertRequired(
      issues,
      "instructor_absences.csv",
      row.rowNumber,
      "absent_at",
      row.data.absent_at,
    );
    assertRefFormat(
      issues,
      "instructor_absences.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertDateTime(
      issues,
      "instructor_absences.csv",
      row.rowNumber,
      "absent_at",
      row.data.absent_at,
    );
  }

  for (const row of parsed["events.csv"]) {
    assertRequired(
      issues,
      "events.csv",
      row.rowNumber,
      "event_ref",
      row.data.event_ref,
    );
    assertRequired(issues, "events.csv", row.rowNumber, "name", row.data.name);
    assertRequired(
      issues,
      "events.csv",
      row.rowNumber,
      "color",
      row.data.color,
    );
    assertRefFormat(
      issues,
      "events.csv",
      row.rowNumber,
      "event_ref",
      row.data.event_ref,
    );
  }

  for (const row of parsed["schedules.csv"]) {
    assertRequired(
      issues,
      "schedules.csv",
      row.rowNumber,
      "schedule_ref",
      row.data.schedule_ref,
    );
    assertRequired(
      issues,
      "schedules.csv",
      row.rowNumber,
      "date",
      row.data.date,
    );
    assertRequired(
      issues,
      "schedules.csv",
      row.rowNumber,
      "event_ref",
      row.data.event_ref,
    );
    assertRefFormat(
      issues,
      "schedules.csv",
      row.rowNumber,
      "schedule_ref",
      row.data.schedule_ref,
    );
    assertRefFormat(
      issues,
      "schedules.csv",
      row.rowNumber,
      "event_ref",
      row.data.event_ref,
    );
    assertDate(issues, "schedules.csv", row.rowNumber, "date", row.data.date);
  }

  if (parsed["system_status.csv"].length !== 1) {
    addIssue(
      issues,
      "system_status.csv",
      null,
      "status",
      "system_status.csv must contain exactly one row",
    );
  }
  for (const row of parsed["system_status.csv"]) {
    assertRequired(
      issues,
      "system_status.csv",
      row.rowNumber,
      "status",
      row.data.status,
    );
  }

  for (const row of parsed["recurring_classes.csv"]) {
    assertRequired(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "recurring_class_ref",
      row.data.recurring_class_ref,
    );
    assertRefFormat(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "recurring_class_ref",
      row.data.recurring_class_ref,
    );
    assertRefFormat(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "subscription_ref",
      row.data.subscription_ref,
    );
    assertRefFormat(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertDateTime(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "start_at",
      row.data.start_at,
    );
    assertDateTime(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "end_at",
      row.data.end_at,
    );
    if (row.data.is_group)
      assertBoolean(
        issues,
        "recurring_classes.csv",
        row.rowNumber,
        "is_group",
        row.data.is_group,
      );
  }

  for (const row of parsed["recurring_class_attendance.csv"]) {
    assertRequired(
      issues,
      "recurring_class_attendance.csv",
      row.rowNumber,
      "recurring_class_ref",
      row.data.recurring_class_ref,
    );
    assertRequired(
      issues,
      "recurring_class_attendance.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
    );
    assertRefFormat(
      issues,
      "recurring_class_attendance.csv",
      row.rowNumber,
      "recurring_class_ref",
      row.data.recurring_class_ref,
    );
    assertRefFormat(
      issues,
      "recurring_class_attendance.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
    );
  }

  const monthlyPlanRefs = new Set(
    parsed["plans.csv"]
      .filter(({ data }) => isTwiceMonthlyPlan(data))
      .map(({ data }) => data.plan_ref),
  );
  const monthlySubscriptionRefs = new Set(
    parsed["subscriptions.csv"]
      .filter(({ data }) => monthlyPlanRefs.has(data.plan_ref))
      .map(({ data }) => data.subscription_ref),
  );
  const monthlyRecurringRefs = new Set(
    parsed["recurring_classes.csv"]
      .filter(({ data }) => monthlySubscriptionRefs.has(data.subscription_ref))
      .map(({ data }) => data.recurring_class_ref),
  );
  for (const row of parsed["classes.csv"]) {
    const isMonthly =
      monthlySubscriptionRefs.has(row.data.subscription_ref) ||
      monthlyRecurringRefs.has(row.data.recurring_class_ref);
    if (isMonthly !== (row.data.status === "reservedMonthly")) {
      addIssue(
        issues,
        "classes.csv",
        row.rowNumber,
        "status",
        "Twice-monthly occurrences must be imported as reservedMonthly, and other plans cannot use reservedMonthly.",
      );
    }
    if (
      row.data.status === "reservedMonthly" &&
      (!row.data.date_time ||
        !row.data.instructor_ref ||
        row.data.rebookable_until ||
        row.data.is_free_trial !== "false")
    ) {
      addIssue(
        issues,
        "classes.csv",
        row.rowNumber,
        "status",
        "Monthly reservations require a scheduled instructor and date, no rebooking deadline, and a non-trial class.",
      );
    }
    assertRequired(
      issues,
      "classes.csv",
      row.rowNumber,
      "class_ref",
      row.data.class_ref,
    );
    assertRequired(
      issues,
      "classes.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertRequired(
      issues,
      "classes.csv",
      row.rowNumber,
      "status",
      row.data.status,
    );
    assertRefFormat(
      issues,
      "classes.csv",
      row.rowNumber,
      "class_ref",
      row.data.class_ref,
    );
    assertRefFormat(
      issues,
      "classes.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
    );
    assertRefFormat(
      issues,
      "classes.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
    );
    assertRefFormat(
      issues,
      "classes.csv",
      row.rowNumber,
      "recurring_class_ref",
      row.data.recurring_class_ref,
    );
    assertRefFormat(
      issues,
      "classes.csv",
      row.rowNumber,
      "subscription_ref",
      row.data.subscription_ref,
    );
    assertDateTime(
      issues,
      "classes.csv",
      row.rowNumber,
      "date_time",
      row.data.date_time,
    );
    assertDateTime(
      issues,
      "classes.csv",
      row.rowNumber,
      "rebookable_until",
      row.data.rebookable_until,
    );
    assertBoolean(
      issues,
      "classes.csv",
      row.rowNumber,
      "is_free_trial",
      row.data.is_free_trial,
    );
    if (row.data.status && !STATUS_VALUES.has(row.data.status)) {
      addIssue(
        issues,
        "classes.csv",
        row.rowNumber,
        "status",
        "status must match Prisma Status enum",
      );
    }
  }

  for (const row of parsed["class_attendance.csv"]) {
    assertRequired(
      issues,
      "class_attendance.csv",
      row.rowNumber,
      "class_ref",
      row.data.class_ref,
    );
    assertRequired(
      issues,
      "class_attendance.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
    );
    assertRefFormat(
      issues,
      "class_attendance.csv",
      row.rowNumber,
      "class_ref",
      row.data.class_ref,
    );
    assertRefFormat(
      issues,
      "class_attendance.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
    );
  }

  assertUnique(
    issues,
    "plans.csv",
    parsed["plans.csv"],
    ["plan_ref"],
    "plan_ref",
  );
  assertUnique(issues, "plans.csv", parsed["plans.csv"], ["name"], "name");
  assertUnique(
    issues,
    "customers.csv",
    parsed["customers.csv"],
    ["customer_ref"],
    "customer_ref",
  );
  assertUnique(
    issues,
    "customers.csv",
    parsed["customers.csv"],
    ["email"],
    "email",
  );
  assertUnique(
    issues,
    "children.csv",
    parsed["children.csv"],
    ["child_ref"],
    "child_ref",
  );
  assertUnique(
    issues,
    "subscriptions.csv",
    parsed["subscriptions.csv"],
    ["subscription_ref"],
    "subscription_ref",
  );
  assertUnique(
    issues,
    "subscriptions.csv",
    parsed["subscriptions.csv"],
    ["select_type"],
    "select_type",
  );
  assertUnique(
    issues,
    "instructors.csv",
    parsed["instructors.csv"],
    ["instructor_ref"],
    "instructor_ref",
  );
  assertUnique(
    issues,
    "instructors.csv",
    parsed["instructors.csv"],
    ["email"],
    "email",
  );
  assertUnique(
    issues,
    "instructors.csv",
    parsed["instructors.csv"],
    ["class_url"],
    "class_url",
  );
  assertUnique(
    issues,
    "instructors.csv",
    parsed["instructors.csv"],
    ["icon"],
    "icon",
  );
  assertUnique(
    issues,
    "instructors.csv",
    parsed["instructors.csv"],
    ["nickname"],
    "nickname",
  );
  assertUnique(
    issues,
    "instructors.csv",
    parsed["instructors.csv"],
    ["meeting_id"],
    "meeting_id",
  );
  assertUnique(
    issues,
    "instructors.csv",
    parsed["instructors.csv"],
    ["passcode"],
    "passcode",
  );
  assertUnique(
    issues,
    "instructor_fees.csv",
    parsed["instructor_fees.csv"],
    ["instructor_ref", "effective_from"],
    "(instructor_ref,effective_from)",
  );
  assertUnique(
    issues,
    "instructor_schedules.csv",
    parsed["instructor_schedules.csv"],
    [
      "instructor_ref",
      "effective_from",
      "effective_to",
      "timezone",
      "weekday",
      "start_time",
    ],
    "(instructor_ref,effective_from,effective_to,timezone,weekday,start_time)",
  );
  assertUnique(
    issues,
    "instructor_absences.csv",
    parsed["instructor_absences.csv"].map((row) => {
      const dateTime = Date.parse(row.data.absent_at);
      return {
        ...row,
        data: {
          ...row.data,
          absent_at: Number.isNaN(dateTime)
            ? row.data.absent_at
            : new Date(dateTime).toISOString(),
        },
      };
    }),
    ["instructor_ref", "absent_at"],
    "(instructor_ref,absent_at)",
  );
  assertUnique(
    issues,
    "events.csv",
    parsed["events.csv"],
    ["event_ref"],
    "event_ref",
  );
  assertUnique(issues, "events.csv", parsed["events.csv"], ["name"], "name");
  assertUnique(issues, "events.csv", parsed["events.csv"], ["color"], "color");
  assertUnique(
    issues,
    "schedules.csv",
    parsed["schedules.csv"],
    ["schedule_ref"],
    "schedule_ref",
  );
  assertUnique(
    issues,
    "schedules.csv",
    parsed["schedules.csv"],
    ["date"],
    "date",
  );
  assertUnique(
    issues,
    "recurring_classes.csv",
    parsed["recurring_classes.csv"],
    ["recurring_class_ref"],
    "recurring_class_ref",
  );
  assertUnique(
    issues,
    "recurring_class_attendance.csv",
    parsed["recurring_class_attendance.csv"],
    ["recurring_class_ref", "child_ref"],
    "(recurring_class_ref,child_ref)",
  );
  assertUnique(
    issues,
    "classes.csv",
    parsed["classes.csv"],
    ["class_ref"],
    "class_ref",
  );
  assertUnique(
    issues,
    "class_attendance.csv",
    parsed["class_attendance.csv"],
    ["class_ref", "child_ref"],
    "(class_ref,child_ref)",
  );

  const planRefs = new Set(parsed["plans.csv"].map((r) => r.data.plan_ref));
  const customerRefs = new Set(
    parsed["customers.csv"].map((r) => r.data.customer_ref),
  );
  const childRefs = new Set(
    parsed["children.csv"].map((r) => r.data.child_ref),
  );
  const subscriptionRefs = new Set(
    parsed["subscriptions.csv"].map((r) => r.data.subscription_ref),
  );
  const instructorRefs = new Set(
    parsed["instructors.csv"].map((r) => r.data.instructor_ref),
  );
  const eventRefs = new Set(parsed["events.csv"].map((r) => r.data.event_ref));
  const recurringClassRefs = new Set(
    parsed["recurring_classes.csv"].map((r) => r.data.recurring_class_ref),
  );
  const classRefs = new Set(parsed["classes.csv"].map((r) => r.data.class_ref));

  for (const row of parsed["children.csv"]) {
    assertExists(
      issues,
      "children.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
      customerRefs,
      "customers.csv",
    );
  }

  for (const row of parsed["subscriptions.csv"]) {
    assertExists(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
      customerRefs,
      "customers.csv",
    );
    assertExists(
      issues,
      "subscriptions.csv",
      row.rowNumber,
      "plan_ref",
      row.data.plan_ref,
      planRefs,
      "plans.csv",
    );
  }

  for (const row of parsed["instructor_fees.csv"]) {
    assertExists(
      issues,
      "instructor_fees.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
      instructorRefs,
      "instructors.csv",
    );
  }

  for (const row of parsed["instructor_schedules.csv"]) {
    assertExists(
      issues,
      "instructor_schedules.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
      instructorRefs,
      "instructors.csv",
    );
  }

  for (const row of parsed["instructor_absences.csv"]) {
    assertExists(
      issues,
      "instructor_absences.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
      instructorRefs,
      "instructors.csv",
    );
  }

  for (const row of parsed["instructor_program_schedules.csv"]) {
    assertExists(
      issues,
      "instructor_program_schedules.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
      instructorRefs,
      "instructors.csv",
    );
  }

  for (const row of parsed["schedules.csv"]) {
    assertExists(
      issues,
      "schedules.csv",
      row.rowNumber,
      "event_ref",
      row.data.event_ref,
      eventRefs,
      "events.csv",
    );
  }

  for (const row of parsed["recurring_classes.csv"]) {
    assertExists(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "subscription_ref",
      row.data.subscription_ref,
      subscriptionRefs,
      "subscriptions.csv",
    );
    assertExists(
      issues,
      "recurring_classes.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
      instructorRefs,
      "instructors.csv",
    );
  }

  for (const row of parsed["recurring_class_attendance.csv"]) {
    assertExists(
      issues,
      "recurring_class_attendance.csv",
      row.rowNumber,
      "recurring_class_ref",
      row.data.recurring_class_ref,
      recurringClassRefs,
      "recurring_classes.csv",
    );
    assertExists(
      issues,
      "recurring_class_attendance.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
      childRefs,
      "children.csv",
    );
  }

  for (const row of parsed["classes.csv"]) {
    assertExists(
      issues,
      "classes.csv",
      row.rowNumber,
      "customer_ref",
      row.data.customer_ref,
      customerRefs,
      "customers.csv",
    );
    assertExists(
      issues,
      "classes.csv",
      row.rowNumber,
      "instructor_ref",
      row.data.instructor_ref,
      instructorRefs,
      "instructors.csv",
    );
    assertExists(
      issues,
      "classes.csv",
      row.rowNumber,
      "recurring_class_ref",
      row.data.recurring_class_ref,
      recurringClassRefs,
      "recurring_classes.csv",
    );
    assertExists(
      issues,
      "classes.csv",
      row.rowNumber,
      "subscription_ref",
      row.data.subscription_ref,
      subscriptionRefs,
      "subscriptions.csv",
    );
  }

  for (const row of parsed["class_attendance.csv"]) {
    assertExists(
      issues,
      "class_attendance.csv",
      row.rowNumber,
      "class_ref",
      row.data.class_ref,
      classRefs,
      "classes.csv",
    );
    assertExists(
      issues,
      "class_attendance.csv",
      row.rowNumber,
      "child_ref",
      row.data.child_ref,
      childRefs,
      "children.csv",
    );
  }

  const householdByChildRef = new Map(
    parsed["children.csv"].map(({ data }) => [
      data.child_ref,
      data.customer_ref,
    ]),
  );
  const householdBySubscriptionRef = new Map(
    parsed["subscriptions.csv"].map(({ data }) => [
      data.subscription_ref,
      data.customer_ref,
    ]),
  );
  const recurringByRef = new Map(
    parsed["recurring_classes.csv"].map((row) => [
      row.data.recurring_class_ref,
      row,
    ]),
  );
  const occurrenceByRef = new Map(
    parsed["classes.csv"].map((row) => [row.data.class_ref, row]),
  );
  const groupRoster = getGroupRoster(parsed);
  for (const row of parsed["recurring_classes.csv"]) {
    if (row.data.is_group !== "true") continue;
    if (monthlySubscriptionRefs.has(row.data.subscription_ref)) {
      addIssue(
        issues,
        "recurring_classes.csv",
        row.rowNumber,
        "is_group",
        "Group classes require a weekly plan in the pilot.",
      );
    }
    const childRefs = groupRoster.get(row.data.recurring_class_ref) ?? [];
    const households = new Set(
      childRefs.map((ref) => householdByChildRef.get(ref)).filter(Boolean),
    );
    const host = householdBySubscriptionRef.get(row.data.subscription_ref);
    if (
      !row.data.instructor_ref ||
      !row.data.start_at ||
      !host ||
      !households.has(host) ||
      households.size < 2
    ) {
      addIssue(
        issues,
        "recurring_classes.csv",
        row.rowNumber,
        "is_group",
        "Group classes require a scheduled instructor, a host subscription and children from at least two households including the host.",
      );
    }
  }

  for (const row of parsed["recurring_class_attendance.csv"]) {
    const recurring = recurringByRef.get(row.data.recurring_class_ref);
    const host =
      recurring &&
      householdBySubscriptionRef.get(recurring.data.subscription_ref);
    if (
      host &&
      recurring.data.is_group !== "true" &&
      host !== householdByChildRef.get(row.data.child_ref)
    ) {
      addIssue(
        issues,
        "recurring_class_attendance.csv",
        row.rowNumber,
        "child_ref",
        "Cross-household attendance requires a group class.",
      );
    }
  }

  for (const row of parsed["classes.csv"]) {
    const recurring = recurringByRef.get(row.data.recurring_class_ref);
    if (
      row.data.status === "reservedMonthly" &&
      (!recurring ||
        !monthlyRecurringRefs.has(row.data.recurring_class_ref) ||
        row.data.subscription_ref !== recurring.data.subscription_ref ||
        row.data.instructor_ref !== recurring.data.instructor_ref ||
        row.data.customer_ref !==
          householdBySubscriptionRef.get(row.data.subscription_ref))
    ) {
      addIssue(
        issues,
        "classes.csv",
        row.rowNumber,
        "recurring_class_ref",
        "Monthly reservations must match their recurring class, subscription, instructor and household.",
      );
    }
    if (recurring?.data.is_group !== "true") continue;
    if (
      row.data.is_free_trial !== "false" ||
      !row.data.date_time ||
      !row.data.instructor_ref ||
      row.data.customer_ref !==
        householdBySubscriptionRef.get(recurring.data.subscription_ref) ||
      row.data.subscription_ref !== recurring.data.subscription_ref
    ) {
      addIssue(
        issues,
        "classes.csv",
        row.rowNumber,
        "recurring_class_ref",
        "Group occurrences must keep the host subscription and have an instructor and date.",
      );
    }
  }

  for (const row of parsed["class_attendance.csv"]) {
    const occurrence = occurrenceByRef.get(row.data.class_ref);
    if (!occurrence) continue;
    const roster = groupRoster.get(occurrence.data.recurring_class_ref);
    const eligible = roster
      ? roster.includes(row.data.child_ref)
      : occurrence.data.customer_ref ===
        householdByChildRef.get(row.data.child_ref);
    if (!eligible) {
      addIssue(
        issues,
        "class_attendance.csv",
        row.rowNumber,
        "child_ref",
        "Child is outside the class roster.",
      );
    }
  }

  return {
    isValid: issues.length === 0,
    issues,
    report: { rowsByFile },
  };
}

function getGroupRoster(parsed: ParsedNormalizedRows) {
  const groups = new Map<string, string[]>();
  for (const { data } of parsed["recurring_classes.csv"]) {
    if (data.is_group === "true") groups.set(data.recurring_class_ref, []);
  }
  for (const { data } of parsed["recurring_class_attendance.csv"]) {
    groups.get(data.recurring_class_ref)?.push(data.child_ref);
  }
  return groups;
}

function parseOptionalDate(value: string): Date | null {
  if (!value) {
    return null;
  }
  return new Date(`${value}T00:00:00.000Z`);
}

function parseOptionalDateTime(value: string): Date | null {
  if (!value) {
    return null;
  }
  return new Date(value);
}

function parseTimeAsDate(value: string): Date {
  return new Date(`1970-01-01T${value}:00.000Z`);
}

export function getCreatedIdsInInputOrder(
  createdRows: ReadonlyArray<{ id: number }>,
  expectedCount: number,
): number[] {
  if (createdRows.length !== expectedCount) {
    throw new Error(
      `Bulk insert returned ${createdRows.length} rows; expected ${expectedCount}`,
    );
  }

  // PostgreSQL allocates these sequence-backed IDs in VALUES input order, but
  // Prisma does not guarantee the order of rows returned by createManyAndReturn.
  return createdRows.map(({ id }) => id).sort((a, b) => a - b);
}

async function resetImportTargetData(tx: TxClient) {
  // Keep audit sequences monotonic so an in-flight digest cannot acknowledge a new event after import.
  await tx.classChangeOutbox.deleteMany();
  await tx.classChangeHistory.deleteMany();
  await tx.$executeRawUnsafe(IMPORT_RESET_TRUNCATE_SQL);
}

async function insertValidatedRows(
  tx: TxClient,
  parsed: ParsedNormalizedRows,
  customerPasswords: string[],
  instructorPasswords: string[],
) {
  const planIdByRef = new Map<string, number>();
  const createdPlans = await tx.plan.createManyAndReturn({
    data: parsed["plans.csv"].map((row) => ({
      name: row.data.name,
      description: row.data.description,
      weeklyClassTimes: Number(row.data.weekly_class_times),
      twiceMonthly: isTwiceMonthlyPlan(row.data),
      englishBackground: Number(row.data.english_background),
      terminationAt: parseOptionalDateTime(row.data.termination_at),
    })),
    select: {
      id: true,
    },
  });
  const planIds = getCreatedIdsInInputOrder(
    createdPlans,
    parsed["plans.csv"].length,
  );
  parsed["plans.csv"].forEach((row, index) => {
    planIdByRef.set(row.data.plan_ref, planIds[index]);
  });

  const customerIdByRef = new Map<string, number>();
  const createdCustomers = await tx.customer.createManyAndReturn({
    data: parsed["customers.csv"].map((row, index) => ({
      name: row.data.name,
      email: row.data.email,
      password: customerPasswords[index],
      prefecture: row.data.prefecture,
      emailVerified: new Date(),
      hasSeenWelcome: row.data.has_seen_welcome === "true",
      terminationAt: parseOptionalDateTime(row.data.termination_at),
    })),
    select: {
      id: true,
    },
  });
  const customerIds = getCreatedIdsInInputOrder(
    createdCustomers,
    parsed["customers.csv"].length,
  );
  parsed["customers.csv"].forEach((row, index) => {
    customerIdByRef.set(row.data.customer_ref, customerIds[index]);
  });

  const importStartedAt = new Date();
  const grants = parsed["customers.csv"].flatMap((row, index) => {
    const quantity = Number(row.data.makeup_credit_count || 0);
    return quantity > 0
      ? Array.from({ length: quantity }, () =>
          importMakeupGrant(customerIds[index], importStartedAt),
        )
      : [];
  });
  if (grants.length) await tx.makeupCreditEntry.createMany({ data: grants });

  const childIdByRef = new Map<string, number>();
  const createdChildren = await tx.child.createManyAndReturn({
    data: parsed["children.csv"].map((row) => ({
      customerId: customerIdByRef.get(row.data.customer_ref)!,
      name: row.data.name,
      birthdate: parseOptionalDate(row.data.birthdate),
      personalInfo: row.data.personal_info || null,
    })),
    select: {
      id: true,
    },
  });
  const childIds = getCreatedIdsInInputOrder(
    createdChildren,
    parsed["children.csv"].length,
  );
  parsed["children.csv"].forEach((row, index) => {
    childIdByRef.set(row.data.child_ref, childIds[index]);
  });

  const subscriptionIdByRef = new Map<string, number>();
  const createdSubscriptions = await tx.subscription.createManyAndReturn({
    data: parsed["subscriptions.csv"].map((row) => ({
      customerId: customerIdByRef.get(row.data.customer_ref)!,
      planId: planIdByRef.get(row.data.plan_ref)!,
      selectType: row.data.select_type,
      startAt: new Date(row.data.start_at),
      endAt: parseOptionalDateTime(row.data.end_at),
    })),
    select: {
      id: true,
    },
  });
  const subscriptionIds = getCreatedIdsInInputOrder(
    createdSubscriptions,
    parsed["subscriptions.csv"].length,
  );
  parsed["subscriptions.csv"].forEach((row, index) => {
    subscriptionIdByRef.set(row.data.subscription_ref, subscriptionIds[index]);
  });

  const instructorIdByRef = new Map<string, number>();
  const createdInstructors = await tx.instructor.createManyAndReturn({
    data: parsed["instructors.csv"].map((row, index) => ({
      name: row.data.name,
      email: row.data.email,
      password: instructorPasswords[index],
      classURL: row.data.class_url,
      icon: row.data.icon,
      nickname: row.data.nickname,
      meetingId: row.data.meeting_id,
      passcode: row.data.passcode,
      birthdate: row.data.birthdate,
      favoriteFood: row.data.favorite_food,
      hobby: row.data.hobby,
      lifeHistory: row.data.life_history,
      messageForChildren: row.data.message_for_children,
      skill: row.data.skill,
      workingTime: row.data.working_time,
      englishBackground: Number(row.data.english_background),
      terminationAt: parseOptionalDateTime(row.data.termination_at),
    })),
    select: {
      id: true,
    },
  });
  const instructorIds = getCreatedIdsInInputOrder(
    createdInstructors,
    parsed["instructors.csv"].length,
  );
  parsed["instructors.csv"].forEach((row, index) => {
    instructorIdByRef.set(row.data.instructor_ref, instructorIds[index]);
  });

  if (parsed["instructor_fees.csv"].length > 0) {
    await tx.instructorFee.createMany({
      data: parsed["instructor_fees.csv"].map((row) => ({
        instructorId: instructorIdByRef.get(row.data.instructor_ref)!,
        currency: row.data.currency,
        effectiveFrom: parseOptionalDate(row.data.effective_from)!,
        effectiveTo: parseOptionalDate(row.data.effective_to),
        trialFee: Number(row.data.trial_fee),
        regularFee: Number(row.data.regular_fee),
        cancelFee: Number(row.data.cancel_fee),
        cancelWithoutNoticeFee: Number(row.data.cancel_without_notice_fee),
        monthlyCancelFee: Number(row.data.monthly_cancel_fee || "0"),
      })),
    });
  }

  const scheduleGroups = new Map<
    string,
    {
      instructorId: number;
      effectiveFrom: Date;
      effectiveTo: Date | null;
      timezone: string;
      slots: Array<{ weekday: number; startTime: Date }>;
    }
  >();

  for (const row of parsed["instructor_schedules.csv"]) {
    const key = [
      row.data.instructor_ref,
      row.data.effective_from,
      row.data.effective_to,
      row.data.timezone,
    ].join("\u0000");
    if (!scheduleGroups.has(key)) {
      scheduleGroups.set(key, {
        instructorId: instructorIdByRef.get(row.data.instructor_ref)!,
        effectiveFrom: parseOptionalDate(row.data.effective_from)!,
        effectiveTo: parseOptionalDate(row.data.effective_to),
        timezone: row.data.timezone,
        slots: [],
      });
    }
    scheduleGroups.get(key)!.slots.push({
      weekday: Number(row.data.weekday),
      startTime: parseTimeAsDate(row.data.start_time),
    });
  }

  const scheduleRows = Array.from(scheduleGroups.values());
  const createdSchedules = await tx.instructorSchedule.createManyAndReturn({
    data: scheduleRows.map((group) => ({
      instructorId: group.instructorId,
      effectiveFrom: group.effectiveFrom,
      effectiveTo: group.effectiveTo,
      timezone: group.timezone,
    })),
    select: {
      id: true,
    },
  });
  const scheduleIds = getCreatedIdsInInputOrder(
    createdSchedules,
    scheduleRows.length,
  );

  const slotRows = scheduleRows.flatMap((group, index) =>
    group.slots.map((slot) => ({
      scheduleId: scheduleIds[index],
      weekday: slot.weekday,
      startTime: slot.startTime,
    })),
  );
  if (slotRows.length > 0) {
    await tx.instructorSlot.createMany({
      data: slotRows,
    });
  }

  const absenceRows = parsed["instructor_absences.csv"];
  if (absenceRows.length > 0) {
    await tx.instructorAbsence.createMany({
      data: absenceRows.map((row) => ({
        instructorId: instructorIdByRef.get(row.data.instructor_ref)!,
        absentAt: new Date(row.data.absent_at),
      })),
    });
  }
  const programRows = parsed["instructor_program_schedules.csv"];
  if (programRows.length > 0) {
    await tx.instructorProgramSchedule.createMany({
      data: programRows.map((row) => ({
        instructorId: instructorIdByRef.get(row.data.instructor_ref)!,
        program: row.data.program as InstructorProgram,
        name: row.data.name ?? null,
        weekday: Number(row.data.weekday),
        startTime: parseTimeAsDate(row.data.start_time),
        effectiveFrom: new Date(`${row.data.effective_from}T00:00:00+09:00`),
      })),
    });
  }

  const eventIdByRef = new Map<string, number>();
  const createdEvents = await tx.event.createManyAndReturn({
    data: parsed["events.csv"].map((row) => ({
      name: row.data.name,
      color: row.data.color,
    })),
    select: {
      id: true,
    },
  });
  const eventIds = getCreatedIdsInInputOrder(
    createdEvents,
    parsed["events.csv"].length,
  );
  parsed["events.csv"].forEach((row, index) => {
    eventIdByRef.set(row.data.event_ref, eventIds[index]);
  });

  if (parsed["schedules.csv"].length > 0) {
    await tx.schedule.createMany({
      data: parsed["schedules.csv"].map((row) => ({
        date: parseOptionalDate(row.data.date)!,
        eventId: eventIdByRef.get(row.data.event_ref)!,
      })),
    });
  }

  await tx.systemStatus.create({
    data: {
      status: parsed["system_status.csv"][0].data.status,
    },
  });

  const recurringClassIdByRef = new Map<string, number>();
  const createdRecurringClasses = await tx.recurringClass.createManyAndReturn({
    data: parsed["recurring_classes.csv"].map((row) => ({
      subscriptionId: row.data.subscription_ref
        ? subscriptionIdByRef.get(row.data.subscription_ref)!
        : null,
      instructorId: row.data.instructor_ref
        ? instructorIdByRef.get(row.data.instructor_ref)!
        : null,
      startAt: parseOptionalDateTime(row.data.start_at),
      endAt: parseOptionalDateTime(row.data.end_at),
      isGroup: row.data.is_group === "true",
    })),
    select: {
      id: true,
    },
  });
  const recurringClassIds = getCreatedIdsInInputOrder(
    createdRecurringClasses,
    parsed["recurring_classes.csv"].length,
  );
  parsed["recurring_classes.csv"].forEach((row, index) => {
    recurringClassIdByRef.set(
      row.data.recurring_class_ref,
      recurringClassIds[index],
    );
  });

  if (parsed["recurring_class_attendance.csv"].length > 0) {
    await tx.recurringClassAttendance.createMany({
      data: parsed["recurring_class_attendance.csv"].map((row) => ({
        recurringClassId: recurringClassIdByRef.get(
          row.data.recurring_class_ref,
        )!,
        childrenId: childIdByRef.get(row.data.child_ref)!,
      })),
    });
  }

  const classIdByRef = new Map<string, number>();
  const classUpdatedAt = new Date();
  const groupRoster = getGroupRoster(parsed);
  const createdClasses = await tx.class.createManyAndReturn({
    data: parsed["classes.csv"].map((row) => ({
      customerId: customerIdByRef.get(row.data.customer_ref)!,
      instructorId: row.data.instructor_ref
        ? instructorIdByRef.get(row.data.instructor_ref)!
        : null,
      recurringClassId: row.data.recurring_class_ref
        ? recurringClassIdByRef.get(row.data.recurring_class_ref)!
        : null,
      subscriptionId: row.data.subscription_ref
        ? subscriptionIdByRef.get(row.data.subscription_ref)!
        : null,
      dateTime: parseOptionalDateTime(row.data.date_time),
      status: row.data.status as Status,
      rebookableUntil: parseOptionalDateTime(row.data.rebookable_until),
      classCode: row.data.class_code,
      isFreeTrial: row.data.is_free_trial === "true",
      isGroup: groupRoster.has(row.data.recurring_class_ref),
      updatedAt: classUpdatedAt,
    })),
    select: {
      id: true,
    },
  });
  const classIds = getCreatedIdsInInputOrder(
    createdClasses,
    parsed["classes.csv"].length,
  );
  parsed["classes.csv"].forEach((row, index) => {
    classIdByRef.set(row.data.class_ref, classIds[index]);
  });

  const attendance = parsed["class_attendance.csv"].map(({ data }) => ({
    classId: classIdByRef.get(data.class_ref)!,
    childrenId: childIdByRef.get(data.child_ref)!,
  }));
  for (const { data } of parsed["classes.csv"]) {
    for (const childRef of groupRoster.get(data.recurring_class_ref) ?? []) {
      attendance.push({
        classId: classIdByRef.get(data.class_ref)!,
        childrenId: childIdByRef.get(childRef)!,
      });
    }
  }
  if (attendance.length > 0) {
    await tx.classAttendance.createMany({
      data: attendance,
      skipDuplicates: true,
    });
  }
}

export async function executeNormalizedImportFiles(
  files: Partial<Record<NormalizedFileName, string>>,
) {
  const validation = validateNormalizedImportFiles(files);
  if (!validation.isValid) {
    throw new Error("Normalized import validation failed");
  }

  const parseIssues: ImportValidationIssue[] = [];
  const parsed = parseNormalizedRows(files, parseIssues);
  if (parseIssues.length > 0) {
    throw new Error("Normalized import parsing failed");
  }

  const [customerPasswords, instructorPasswords] = await Promise.all([
    Promise.all(
      parsed["customers.csv"].map((row) =>
        hashPassword(row.data.temp_password),
      ),
    ),
    Promise.all(
      parsed["instructors.csv"].map((row) =>
        hashPassword(row.data.temp_password),
      ),
    ),
  ]);

  await prisma.$transaction(
    async (tx) => {
      await resetImportTargetData(tx);
      await insertValidatedRows(
        tx,
        parsed,
        customerPasswords,
        instructorPasswords,
      );
    },
    { timeout: IMPORT_TRANSACTION_TIMEOUT_MS },
  );

  return {
    report: validation.report,
  };
}
