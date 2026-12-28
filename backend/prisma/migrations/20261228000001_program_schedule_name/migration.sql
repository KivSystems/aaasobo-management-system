-- Existing schedules have no verified class name. Preserve their type-based display.
ALTER TABLE "InstructorProgramSchedule" ADD COLUMN "name" TEXT;
