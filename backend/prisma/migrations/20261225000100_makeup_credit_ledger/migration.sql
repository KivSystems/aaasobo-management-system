CREATE TYPE "MakeupCreditKind" AS ENUM ('imported', 'granted', 'reduced', 'booked');

CREATE TABLE "MakeupCreditEntry" (
    "id" SERIAL PRIMARY KEY,
    "customerId" INTEGER NOT NULL REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" "MakeupCreditKind" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "grantId" INTEGER REFERENCES "MakeupCreditEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "bookingClassId" INTEGER,
    "adminId" INTEGER,
    "requestKey" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MakeupCreditEntry_shape_check" CHECK (
        ("kind" IN ('imported', 'granted') AND "quantity" > 0 AND "expiresAt" IS NOT NULL AND "grantId" IS NULL AND "bookingClassId" IS NULL)
        OR ("kind" = 'reduced' AND "quantity" < 0 AND "expiresAt" IS NULL AND "grantId" IS NOT NULL AND "bookingClassId" IS NULL)
        OR ("kind" = 'booked' AND "quantity" = -1 AND "expiresAt" IS NULL AND "grantId" IS NOT NULL AND "bookingClassId" IS NOT NULL)
    )
);

CREATE INDEX "MakeupCreditEntry_customerId_id_idx" ON "MakeupCreditEntry"("customerId", "id");
CREATE INDEX "MakeupCreditEntry_grantId_idx" ON "MakeupCreditEntry"("grantId");
CREATE UNIQUE INDEX "MakeupCreditEntry_customerId_requestKey_key" ON "MakeupCreditEntry"("customerId", "requestKey");
CREATE UNIQUE INDEX "MakeupCreditEntry_bookingClassId_key" ON "MakeupCreditEntry"("bookingClassId");
