import { z } from "zod";

export const MonthlyClassSelectionQuery = z.object({
  customerId: z.coerce.number().int().positive(),
});

export const MonthlyClassSelectionRequest = z.object({
  customerId: z.number().int().positive(),
  subscriptionId: z.number().int().positive(),
  recurringClassId: z.number().int().positive(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  selectedDates: z
    .array(z.iso.datetime().transform((value) => new Date(value).toISOString()))
    .max(2)
    .refine((dates) => new Set(dates).size === dates.length),
});

export type MonthlyClassSelectionRequest = z.infer<
  typeof MonthlyClassSelectionRequest
>;

export const MonthlyClassSelectionOption = z.object({
  subscriptionId: z.number().int().positive(),
  recurringClassId: z.number().int().positive(),
  month: z.string(),
  instructorNames: z.array(z.string()),
  childrenNames: z.array(z.string()),
  candidates: z.array(z.string()),
  requiredCount: z.number().int().min(0).max(2),
  selectedDates: z.array(z.string()),
  shortageDates: z.array(z.string()),
  confirmed: z.boolean(),
});

export type MonthlyClassSelectionOption = z.infer<
  typeof MonthlyClassSelectionOption
>;
