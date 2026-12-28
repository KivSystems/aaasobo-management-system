import { z } from "zod";

const ProgramSchedule = z.object({
  instructorId: z.number().int().positive(),
  program: z.enum(["ALA", "CLUB"]),
  name: z.string().trim().min(1).max(200),
  weekday: z.number().int().min(0).max(6),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):(?:00|30)$/),
});
export type ProgramSchedule = z.infer<typeof ProgramSchedule>;

export const ProgramSlotChangeRequest = z.union([
  z.strictObject({ schedule: ProgramSchedule }),
  z.strictObject({ scheduleId: z.number().int().positive() }),
]);
export type ProgramSlotChangeRequest = z.infer<typeof ProgramSlotChangeRequest>;

export const ProgramSlotsResponse = z.object({
  instructors: z.array(
    z.object({
      id: z.number().int().positive(),
      nickname: z.string(),
      terminationAt: z.iso.datetime().nullable(),
    }),
  ),
  schedules: z.array(
    ProgramSchedule.extend({
      id: z.number().int().positive(),
      instructorName: z.string(),
    }),
  ),
  legacySlotCount: z.number().int().nonnegative(),
});
export type ProgramSlotsResponse = z.infer<typeof ProgramSlotsResponse>;

export const ProgramSlotChangeResponse = z.object({
  created: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
});
export type ProgramSlotChangeResponse = z.infer<
  typeof ProgramSlotChangeResponse
>;
