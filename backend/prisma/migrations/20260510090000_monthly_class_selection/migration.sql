ALTER TYPE "Status" ADD VALUE 'reservedMonthly';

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
