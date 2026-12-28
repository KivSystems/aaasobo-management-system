import { z } from "zod";

// Batches are deliberately bounded, not perpetual weekly bookings.
export const MAX_PROGRAM_SLOTS = 104;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const ProgramSlot = z.object({
  instructorId: z.number().int().positive(),
  dateTime: z.iso.datetime(),
  program: z.enum(["ALA", "CLUB"]),
});
export type ProgramSlot = z.infer<typeof ProgramSlot>;

const ProgramSchedule = z
  .object({
    instructorId: z.number().int().positive(),
    program: z.enum(["ALA", "CLUB"]),
    firstDate: z.iso.date(),
    lastDate: z.iso.date(),
    startTime: z.string().regex(/^(?:[01]\d|2[0-3]):(?:00|30)$/),
  })
  .refine(({ firstDate, lastDate }) => {
    const interval = Date.parse(lastDate) - Date.parse(firstDate);
    return (
      interval >= 0 &&
      interval % WEEK_MS === 0 &&
      interval < MAX_PROGRAM_SLOTS * WEEK_MS
    );
  }, "Dates must be the same weekday and include no more than 104 weekly occurrences");
export type ProgramSchedule = z.infer<typeof ProgramSchedule>;

export const ProgramSlotChangeRequest = z
  .object({
    originals: z.array(ProgramSlot).max(MAX_PROGRAM_SLOTS).default([]),
    replacement: ProgramSchedule.optional(),
  })
  .refine(
    ({ originals, replacement }) => originals.length > 0 || !!replacement,
    "At least one slot is required",
  );
export type ProgramSlotChangeRequest = z.infer<typeof ProgramSlotChangeRequest>;

export const ProgramSlotsResponse = z.object({
  instructors: z.array(
    z.object({
      id: z.number().int().positive(),
      nickname: z.string(),
      terminationAt: z.iso.datetime().nullable(),
    }),
  ),
  slots: z.array(ProgramSlot.extend({ instructorName: z.string() })),
});
export type ProgramSlotsResponse = z.infer<typeof ProgramSlotsResponse>;

export const ProgramSlotChangeResponse = z.object({
  created: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
});
export type ProgramSlotChangeResponse = z.infer<
  typeof ProgramSlotChangeResponse
>;
