-- Additive migration: retain existing date-specific slots as legacy blocks.
-- Do not infer an indefinite program from one historical or future dated slot.
CREATE TABLE "InstructorProgramSchedule" (
    "id" SERIAL NOT NULL,
    "instructorId" INTEGER NOT NULL,
    "program" "InstructorProgram" NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startTime" TIME(6) NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    CONSTRAINT "InstructorProgramSchedule_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InstructorProgramSchedule_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
    CONSTRAINT "InstructorProgramSchedule_time_check" CHECK (EXTRACT(MINUTE FROM "startTime") IN (0, 30) AND EXTRACT(SECOND FROM "startTime") = 0),
    CONSTRAINT "InstructorProgramSchedule_effective_check" CHECK ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom"),
    CONSTRAINT "InstructorProgramSchedule_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "Instructor"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "InstructorProgramSchedule_instructorId_weekday_startTime_ef_key" ON "InstructorProgramSchedule"("instructorId", "weekday", "startTime", "effectiveFrom");
CREATE INDEX "InstructorProgramSchedule_instructorId_effectiveTo_idx" ON "InstructorProgramSchedule"("instructorId", "effectiveTo");
CREATE INDEX "InstructorProgramSchedule_effectiveTo_idx" ON "InstructorProgramSchedule"("effectiveTo");
CREATE UNIQUE INDEX "InstructorProgramSchedule_active_weekly_slot_key" ON "InstructorProgramSchedule"("instructorId", "weekday", "startTime") WHERE "effectiveTo" IS NULL;
