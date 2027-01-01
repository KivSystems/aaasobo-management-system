import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  bookWithMakeupCredit,
  getRebookableClasses,
  getRebookableClassCount,
} from "../../services/classesService";
import {
  adjustMakeupCredits,
  getMakeupCreditHistory,
  importMakeupGrant,
} from "../../services/makeupCreditsService";
import { prisma } from "../setup";
import {
  createChild,
  createCustomer,
  createInstructor,
  generateTestInstructor,
  createInstructorSchedule,
  createInstructorSlot,
  createPlan,
  createSubscription,
  nextWorkingInstant,
} from "../testUtils";

async function bookingFixture() {
  const customer = await createCustomer();
  const plan = await createPlan({
    name: "Test",
    description: "Test makeup",
    englishBackground: 0,
    weeklyClassTimes: 1,
  });
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 7);
  date.setUTCHours(12, 0, 0, 0);
  const dateTime = nextWorkingInstant(date);

  await createSubscription(plan.id, customer.id, {
    startAt: new Date(Date.now() - 86400000),
    endAt: new Date(Date.now() + 30 * 86400000),
  });
  const child = await createChild(customer.id);
  const grant = await prisma.makeupCreditEntry.create({
    data: importMakeupGrant(customer.id, new Date()),
  });
  const instructors = await Promise.all([
    createInstructor({ ...generateTestInstructor(), englishBackground: 0 }),
    createInstructor({ ...generateTestInstructor(), englishBackground: 0 }),
  ]);
  for (const instructor of instructors) {
    const schedule = await createInstructorSchedule(instructor.id, {
      effectiveFrom: new Date(
        `${dateTime.toISOString().slice(0, 10)}T00:00:00.000Z`,
      ),
      effectiveTo: null,
      timezone: "Asia/Tokyo",
    });
    await createInstructorSlot(
      schedule.id,
      dateTime.getUTCDay(),
      new Date("1970-01-01T21:00:00.000Z"),
    );
  }

  const booking = {
    grantId: grant.id,
    dateTime,
    instructorId: instructors[0].id,
    customerId: customer.id,
    childrenIds: [child.id],
    requestId: randomUUID(),
  };
  return { booking, secondInstructor: instructors[1], grant };
}

describe("makeup credit ledger", () => {
  it("replays a one-credit grant only once", async () => {
    const customer = await createCustomer();
    const request = randomUUID();
    expect(await adjustMakeupCredits(customer.id, 1, 1, "補填", request)).toBe(
      "saved",
    );
    expect(await adjustMakeupCredits(customer.id, 1, 1, "補填", request)).toBe(
      "saved",
    );
    expect((await getMakeupCreditHistory(customer.id))?.remaining).toBe(1);
  });

  it("removes only the selected grant and rejects a stale or foreign balance", async () => {
    const customer = await createCustomer();
    const other = await createCustomer();
    const [older, selected] = await Promise.all([
      prisma.makeupCreditEntry.create({
        data: importMakeupGrant(customer.id, new Date(Date.now() - 86400000)),
      }),
      prisma.makeupCreditEntry.create({
        data: importMakeupGrant(customer.id, new Date()),
      }),
    ]);
    const requestId = randomUUID();
    const remove = (customerId: number, quantity: number, grantId: number) =>
      adjustMakeupCredits(customerId, 1, quantity, "削除", requestId, grantId);
    expect(await remove(other.id, -1, selected.id)).toBe("invalid");
    expect(await remove(customer.id, -2, selected.id)).toBe("invalid");
    expect(await remove(customer.id, -1, selected.id)).toBe("saved");
    expect(await remove(customer.id, -1, selected.id)).toBe("saved");
    expect(await remove(customer.id, -1, older.id)).toBe("conflict");
    expect(
      await prisma.makeupCreditEntry.findMany({
        where: { customerId: customer.id, kind: "reduced" },
        select: { grantId: true },
      }),
    ).toEqual([{ grantId: selected.id }]);
    expect((await getMakeupCreditHistory(customer.id))?.remaining).toBe(1);
  });

  it("retains ledger entries until the customer record is permanently removed", async () => {
    const customer = await createCustomer();
    const grant = await prisma.makeupCreditEntry.create({
      data: importMakeupGrant(customer.id, new Date()),
    });
    await adjustMakeupCredits(
      customer.id,
      1,
      -1,
      "訂正",
      randomUUID(),
      grant.id,
    );
    expect(
      await prisma.makeupCreditEntry.count({
        where: { customerId: customer.id },
      }),
    ).toBe(2);

    await prisma.customer.delete({ where: { id: customer.id } });
    expect(
      await prisma.makeupCreditEntry.count({
        where: { OR: [{ id: grant.id }, { grantId: grant.id }] },
      }),
    ).toBe(0);
  });

  it("uses one credit across concurrent requests and replays the successful booking once", async () => {
    const { booking, secondInstructor, grant } = await bookingFixture();
    expect(await getRebookableClassCount(booking.customerId)).toBe(1);
    expect(await getRebookableClasses(booking.customerId)).toMatchObject([
      { id: grant.id, makeupCreditCount: 1 },
    ]);
    const requests = [
      booking,
      {
        ...booking,
        requestId: randomUUID(),
        instructorId: secondInstructor.id,
      },
    ];
    const results = await Promise.allSettled(
      requests.map((request) => bookWithMakeupCredit(request)),
    );
    const successful = results.findIndex(
      (result) => result.status === "fulfilled",
    );
    expect(successful).toBeGreaterThanOrEqual(0);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(await bookWithMakeupCredit(requests[successful])).toBeNull();
    expect(await prisma.class.count()).toBe(1);
    expect(
      await prisma.makeupCreditEntry.count({
        where: { grantId: grant.id, kind: "booked" },
      }),
    ).toBe(1);
    expect(await getRebookableClasses(booking.customerId)).toEqual([]);
    expect(await getRebookableClassCount(booking.customerId)).toBe(0);
  });

  it("keeps the balance if the booking cannot acquire an available slot or exceeds expiry", async () => {
    const { booking, grant } = await bookingFixture();
    const unavailable = new Date(booking.dateTime);
    unavailable.setUTCMinutes(30);
    await expect(
      bookWithMakeupCredit({ ...booking, dateTime: unavailable }),
    ).rejects.toThrow("instructor unavailable");
    await expect(
      bookWithMakeupCredit({
        ...booking,
        dateTime: new Date(grant.expiresAt!.getTime() + 1),
      }),
    ).rejects.toThrow("invalid class data");
    expect(await prisma.class.count()).toBe(0);
    expect((await getMakeupCreditHistory(booking.customerId))?.remaining).toBe(
      1,
    );
  });
});
