-- Commit the enum value before using it in the partial index.
BEGIN;
ALTER TYPE "Status" ADD VALUE 'reservedMonthly';
COMMIT;

BEGIN;
ALTER TABLE "Plan" ADD COLUMN "twiceMonthly" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "MonthlyClassSelection" (
    "subscriptionId" INTEGER NOT NULL,
    "recurringClassId" INTEGER NOT NULL,
    "month" TIMESTAMP(3) NOT NULL,
    "selectedDates" TIMESTAMP(3)[] NOT NULL,
    "shortageDates" TIMESTAMP(3)[] NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedBy" INTEGER NOT NULL,

    CONSTRAINT "MonthlyClassSelection_pkey" PRIMARY KEY ("recurringClassId","month"),
    CONSTRAINT "MonthlyClassSelection_recurringClassId_fkey" FOREIGN KEY ("recurringClassId") REFERENCES "RecurringClass"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MonthlyClassSelection_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "MonthlyClassSelection_subscriptionId_idx" ON "MonthlyClassSelection"("subscriptionId");

DROP INDEX "Class_instructorId_dateTime_unique_active";

CREATE UNIQUE INDEX "Class_instructorId_dateTime_unique_active"
ON "Class" ("instructorId", "dateTime")
WHERE "instructorId" IS NOT NULL AND "dateTime" IS NOT NULL
  AND "status" IN ('booked', 'rebooked', 'reservedMonthly');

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

CREATE TYPE "MakeupCreditKind" AS ENUM ('imported', 'granted', 'reduced', 'booked');

CREATE TABLE "MakeupCreditEntry" (
    "id" SERIAL PRIMARY KEY,
    "customerId" INTEGER NOT NULL REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" "MakeupCreditKind" NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "grantId" INTEGER REFERENCES "MakeupCreditEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "bookingClassId" INTEGER,
    "adminId" INTEGER,
    "requestKey" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MakeupCreditEntry_shape_check" CHECK (
        ("kind" IN ('imported', 'granted') AND "expiresAt" IS NOT NULL AND "grantId" IS NULL AND "bookingClassId" IS NULL)
        OR ("kind" = 'reduced' AND "expiresAt" IS NULL AND "grantId" IS NOT NULL AND "bookingClassId" IS NULL)
        OR ("kind" = 'booked' AND "expiresAt" IS NULL AND "grantId" IS NOT NULL AND "bookingClassId" IS NOT NULL)
    )
);

CREATE INDEX "MakeupCreditEntry_customerId_id_idx" ON "MakeupCreditEntry"("customerId", "id");
CREATE UNIQUE INDEX "MakeupCreditEntry_grantId_key" ON "MakeupCreditEntry"("grantId");
CREATE UNIQUE INDEX "MakeupCreditEntry_customerId_requestKey_key" ON "MakeupCreditEntry"("customerId", "requestKey");
CREATE UNIQUE INDEX "MakeupCreditEntry_bookingClassId_key" ON "MakeupCreditEntry"("bookingClassId");

ALTER TABLE "Class" ADD COLUMN "isGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RecurringClass" ADD COLUMN "isGroup" BOOLEAN NOT NULL DEFAULT false;
COMMIT;
