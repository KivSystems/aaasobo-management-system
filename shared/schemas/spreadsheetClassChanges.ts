import { z } from "zod";

const id = z.number().int().positive();
const requestId = z.uuid();
const source = {
  requestId,
  classId: id,
  version: z.iso.datetime(),
};

export const SpreadsheetClassChange = z.discriminatedUnion("type", [
  z.object({ ...source, type: z.literal("cancel") }),
  z.object({
    ...source,
    type: z.literal("rebook"),
    instructorId: id,
    dateTime: z.iso.datetime({ offset: true }),
    childIds: z.array(id).min(1),
  }),
  z.object({
    requestId,
    type: z.literal("absence"),
    instructorId: id,
    dateTime: z.iso.datetime({ offset: true }),
    classId: id.nullable(),
    version: z.iso.datetime().nullable(),
  }),
]);
export type SpreadsheetClassChange = z.infer<typeof SpreadsheetClassChange>;

export type SpreadsheetClassOption = {
  id: number;
  dateTime: string;
  status: string;
  updatedAt: string;
  rebookableUntil: string | null;
  customer: { name: string };
  instructor: { id: number; nickname: string } | null;
  classAttendance: { children: { id: number; name: string } }[];
  customerChildren: { id: number; name: string }[];
};

export type SpreadsheetInstructor = { id: number; nickname: string };
