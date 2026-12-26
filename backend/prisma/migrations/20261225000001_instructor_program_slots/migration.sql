CREATE TYPE "InstructorProgram" AS ENUM ('CLUB', 'ALA');

CREATE TABLE "InstructorProgramSlot" (
  "instructorId" INTEGER NOT NULL,
  "dateTime" TIMESTAMP(3) NOT NULL,
  "program" "InstructorProgram" NOT NULL,
  CONSTRAINT "InstructorProgramSlot_pkey" PRIMARY KEY ("instructorId", "dateTime"),
  CONSTRAINT "InstructorProgramSlot_instructorId_fkey" FOREIGN KEY ("instructorId")
    REFERENCES "Instructor"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "InstructorProgramSlot_dateTime_idx" ON "InstructorProgramSlot"("dateTime");
