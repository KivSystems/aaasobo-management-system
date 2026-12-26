import { z } from "zod";

const id = z.number().int().positive();
const source = { requestId: z.uuid(), classId: id, version: z.iso.datetime() };
const makeup = {
  ...source,
  instructorId: id,
  dateTime: z.iso.datetime({ offset: true }),
  childIds: z.array(id).min(1),
};

export const SpreadsheetClassChange = z.discriminatedUnion("type", [
  z.object({ ...source, type: z.literal("cancel") }),
  z.object({ ...makeup, type: z.literal("rebook") }),
  z.object({ ...makeup, type: z.literal("cancelAndRebook") }),
]);
export type SpreadsheetClassChange = z.infer<typeof SpreadsheetClassChange>;

export const SpreadsheetChangeBatch = z
  .array(SpreadsheetClassChange)
  .min(1)
  .max(12)
  .refine(
    (changes) =>
      new Set(changes.map((change) => change.requestId)).size ===
      changes.length,
  );

export type SpreadsheetChild = { id: number; name: string };
export type SpreadsheetCustomer = {
  id: number;
  name: string;
  children: SpreadsheetChild[];
};
export type SpreadsheetInstructor = { id: number; nickname: string };
export type SpreadsheetClassOption = {
  id: number;
  dateTime: string;
  status: string;
  updatedAt: string;
  rebookableUntil: string | null;
  customerId: number;
  instructor: SpreadsheetInstructor | null;
  attendeeIds: number[];
};

export type SpreadsheetChangeResult =
  | { requestId: string; applied: true }
  | { requestId: string; applied: false; message: string };
