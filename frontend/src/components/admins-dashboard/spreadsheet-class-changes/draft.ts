import { z } from "zod";
import { SpreadsheetClassChange } from "@shared/schemas/spreadsheetClassChanges";

export const CHANGE_LABELS = {
  cancel: "キャンセル",
  rebook: "振替予約",
  cancelAndRebook: "キャンセルして振替予約",
} as const;

export const MAX_DRAFTS = 100;
export const BATCH_SIZE = 12;

const Draft = z.object({
  change: SpreadsheetClassChange,
  customerId: z.number().int().positive(),
  sourceAt: z.iso.datetime(),
  sourceInstructorId: z.number().int().positive().nullable(),
  error: z.string().optional(),
});
export type Draft = z.infer<typeof Draft>;

export function readDrafts(key: string) {
  const stored = localStorage.getItem(key);
  if (!stored) return [];
  const rows = z.array(z.unknown()).parse(JSON.parse(stored));
  return rows.slice(0, MAX_DRAFTS).flatMap((value) => {
    const parsed = Draft.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

const timeFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dayFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  month: "numeric",
  day: "numeric",
  weekday: "short",
});

export function formatClassTime(iso: string) {
  const date = new Date(iso);
  const parts = dayFormat.formatToParts(date);
  const part = (key: Intl.DateTimeFormatPartTypes) =>
    parts.find(({ type }) => type === key)?.value;
  return {
    day: part("month") + "/" + part("day"),
    weekday: "（" + part("weekday") + "）",
    time: timeFormat.format(date),
  };
}
