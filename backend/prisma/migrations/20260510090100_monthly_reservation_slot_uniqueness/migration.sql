DROP INDEX "Class_instructorId_dateTime_unique_active";

CREATE UNIQUE INDEX "Class_instructorId_dateTime_unique_active"
ON "Class" ("instructorId", "dateTime")
WHERE "instructorId" IS NOT NULL AND "dateTime" IS NOT NULL
  AND "status" IN ('booked', 'rebooked', 'reservedMonthly');
