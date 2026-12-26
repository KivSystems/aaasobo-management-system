ALTER TABLE "Plan" ADD COLUMN "twiceMonthly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RecurringClass" ADD COLUMN "monthWeeks" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];

CREATE TABLE "SpreadsheetClassChange" (
    "requestId" TEXT NOT NULL,
    "adminId" INTEGER NOT NULL,
    "input" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SpreadsheetClassChange_pkey" PRIMARY KEY ("requestId")
);
