import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { server } from "../../server";
import { prisma } from "../setup";
import {
  createAdminAuthCookie,
  createChild,
  createCustomer,
  createEvent,
  createSchedule,
  createInstructor,
  createInstructorAbsence,
  createInstructorSchedule,
  createInstructorSlot,
  createSubscription,
  generateAuthCookie,
} from "../testUtils";
import { getAllAvailableSlots } from "../../services/instructorScheduleService";
import { nDaysLater } from "../../utils/dateUtils";

const endpoint = "/recurring-classes/monthly-selections";
const month = "2027-02";
const dates = [1, 8, 15, 22].map(
  (day) => `2027-02-${String(day).padStart(2, "0")}T08:00:00.000Z`,
);

async function setupMonthlyClass() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-25T02:00:00.000Z"));
  const customer = await createCustomer();
  const instructor = await createInstructor();
  const child = await createChild(customer.id);
  const plan = await prisma.plan.create({
    data: {
      name: "月2回クラス / Twice-monthly class",
      description: "2 classes per month",
      weeklyClassTimes: 1,
      twiceMonthly: true,
      englishBackground: 0,
    },
  });
  const subscription = await createSubscription(plan.id, customer.id, {
    startAt: new Date("2027-01-01T00:00:00+09:00"),
    endAt: null,
  });
  const schedule = await createInstructorSchedule(instructor.id, {
    effectiveFrom: new Date("2027-01-01"),
    effectiveTo: null,
    timezone: "Asia/Tokyo",
  });
  await createInstructorSlot(
    schedule.id,
    1,
    new Date("1970-01-01T17:00:00.000Z"),
  );
  const recurringClass = await prisma.recurringClass.create({
    data: {
      subscriptionId: subscription.id,
      instructorId: instructor.id,
      startAt: new Date("2027-01-04T08:00:00.000Z"),
      recurringClassAttendance: { create: { childrenId: child.id } },
    },
  });
  const adminCookie = await createAdminAuthCookie();
  const createMonth = () =>
    request(server)
      .post("/classes/create-classes")
      .set("Cookie", adminCookie)
      .send({ year: 2027, month: "February" });
  const confirm = (selectedDates: string[], cookie = adminCookie) =>
    request(server).post(endpoint).set("Cookie", cookie).send({
      customerId: customer.id,
      subscriptionId: subscription.id,
      recurringClassId: recurringClass.id,
      month,
      selectedDates,
    });
  const getStoredClasses = () =>
    prisma.class.findMany({
      where: { subscriptionId: subscription.id },
      orderBy: { dateTime: "asc" },
      include: { classAttendance: true },
    });
  return {
    customer,
    instructor,
    child,
    createMonth,
    confirm,
    getStoredClasses,
    subscription,
    recurringClass,
    adminCookie,
  };
}

afterEach(() => vi.useRealTimers());

describe("twice-monthly regular class bookings", () => {
  it("reserves only explicitly open Sundays for a monthly rule", async () => {
    const monthly = await setupMonthlyClass();
    const schedule = await prisma.instructorSchedule.findFirstOrThrow({
      where: { instructorId: monthly.instructor.id },
    });
    await createInstructorSlot(
      schedule.id,
      0,
      new Date("1970-01-01T17:00:00.000Z"),
    );
    await prisma.recurringClass.update({
      where: { id: monthly.recurringClass.id },
      data: { startAt: new Date("2027-01-03T08:00:00.000Z") },
    });
    const regular = await createEvent({
      name: "Regular Class Day",
      color: "#FFFFFF",
    });
    await createSchedule(regular.id, new Date("2027-02-07"));
    await createSchedule(regular.id, new Date("2027-02-14"));
    expect((await monthly.createMonth()).status).toBe(201);
    expect(
      (await monthly.getStoredClasses()).map(({ dateTime }) =>
        dateTime?.toISOString(),
      ),
    ).toEqual([
      "2027-02-07T08:00:00.000Z",
      "2027-02-14T08:00:00.000Z",
    ]);
    expect(
      (
        await monthly.confirm([
          "2027-02-07T08:00:00.000Z",
          "2027-02-14T08:00:00.000Z",
        ])
      ).status,
    ).toBe(204);
    expect(
      (await monthly.getStoredClasses()).map(({ status }) => status),
    ).toEqual(["booked", "booked"]);
  });

  it("keeps Club and ALA occupied while issuing an ordinary monthly shortage credit", async () => {
    const monthly = await setupMonthlyClass();
    await prisma.instructorProgramSlot.createMany({
      data: dates.slice(1).map((date, index) => ({
        instructorId: monthly.instructor.id,
        dateTime: new Date(date),
        program: index === 0 ? "CLUB" : "ALA",
      })),
    });

    expect((await monthly.createMonth()).status).toBe(201);
    const reservations = await monthly.getStoredClasses();
    expect(reservations.map(({ dateTime }) => dateTime?.toISOString())).toEqual(
      [dates[0]],
    );
    expect((await monthly.confirm([dates[0], dates[3]])).status).toBe(409);
    expect((await monthly.confirm([dates[0]])).status).toBe(204);
    const confirmed = await monthly.getStoredClasses();
    expect(
      confirmed.map(({ dateTime, status }) => [
        dateTime?.toISOString(),
        status,
      ]),
    ).toEqual([
      [dates[0], "booked"],
      [dates[3], "canceledByAdmin"],
    ]);
    expect(confirmed[1].rebookableUntil).toEqual(
      nDaysLater(180, new Date(dates[3])),
    );
    expect(
      await prisma.instructorProgramSlot.count({
        where: { instructorId: monthly.instructor.id },
      }),
    ).toBe(3);
  });

  it("excludes a weekly program rule from all later monthly reservations", async () => {
    const monthly = await setupMonthlyClass();
    // Simulate a pre-existing inconsistent recurring rule; reservation generation still must not double-book.
    await prisma.instructorProgramSchedule.create({
      data: {
        instructorId: monthly.instructor.id,
        program: "ALA",
        weekday: 1,
        startTime: new Date("1970-01-01T17:00:00Z"),
        effectiveFrom: new Date(dates[1]),
      },
    });
    expect((await monthly.createMonth()).status).toBe(201);
    expect(
      (await monthly.getStoredClasses()).map((row) =>
        row.dateTime?.toISOString(),
      ),
    ).toEqual([dates[0]]);
    expect((await monthly.confirm([dates[0], dates[3]])).status).toBe(409);
    expect((await monthly.confirm([dates[0]])).status).toBe(204);
  });

  it("holds unconfirmed dates, confirms only selected classes and releases the rest", async () => {
    const monthly = await setupMonthlyClass();
    expect((await monthly.createMonth()).status).toBe(201);
    expect(
      (await monthly.getStoredClasses()).map(({ status }) => status),
    ).toEqual(Array(4).fill("reservedMonthly"));
    const customerCookie = await generateAuthCookie(
      monthly.customer.id,
      "customer",
    );
    const response = await request(server)
      .get(endpoint)
      .query({ customerId: monthly.customer.id })
      .set("Cookie", customerCookie);
    expect(response.status).toBe(200);
    const summary = await request(server)
      .get(`/customers/${monthly.customer.id}/booking-summary`)
      .set("Cookie", customerCookie)
      .expect(200);
    expect(summary.body).toEqual({
      rebookableCount: 0,
      hasMonthlySelection: true,
      hasChildProfile: true,
    });
    expect(
      response.body.find((record: { month: string }) => record.month === month),
    ).toMatchObject({
      candidates: dates,
      confirmed: false,
    });
    expect(
      (await monthly.confirm([dates[0], dates[2]], customerCookie)).status,
    ).toBe(403);
    expect((await monthly.confirm([dates[0]])).status).toBe(409);
    expect((await monthly.confirm([dates[0], dates[2]])).status).toBe(204);
    expect((await monthly.createMonth()).status).toBe(201);
    expect((await monthly.confirm([dates[0], dates[2]])).status).toBe(204);
    expect((await monthly.confirm([dates[1], dates[2]])).status).toBe(409);

    const saved = await monthly.getStoredClasses();
    expect(
      saved.map(({ dateTime, status }) => [dateTime?.toISOString(), status]),
    ).toEqual([
      [dates[0], "booked"],
      [dates[2], "booked"],
    ]);
    expect(
      saved.every(
        ({ classAttendance }) =>
          classAttendance[0].childrenId === monthly.child.id,
      ),
    ).toBe(true);
    const confirmed = await prisma.monthlyClassSelection.findMany({
      where: { subscriptionId: monthly.subscription.id },
    });
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].shortageDates).toEqual([]);
    const availability = await getAllAvailableSlots(
      "2027-02-01",
      "2027-03-01",
      "Asia/Tokyo",
    );
    const freeDates = availability
      .filter(({ availableInstructors }) =>
        availableInstructors.includes(monthly.instructor.id),
      )
      .map(({ dateTime }) => dateTime);
    expect(freeDates).toEqual([dates[1], dates[3]]);
  });

  it.each([0, 1])(
    "uses the latest weekly dates as cancellation sources with %i available",
    async (count) => {
      const monthly = await setupMonthlyClass();
      expect((await monthly.createMonth()).status).toBe(201);
      for (const date of dates.slice(count)) {
        await createInstructorAbsence(monthly.instructor.id, new Date(date));
      }
      if (count === 0) {
        // One unavailable date no longer has a reserved row. Confirmation still creates its credit.
        await prisma.class.deleteMany({
          where: { dateTime: new Date(dates[3]) },
        });
      }
      const chosen = dates.slice(0, count);
      const confirms = await Promise.all([
        monthly.confirm(chosen),
        monthly.confirm(chosen),
      ]);
      expect(confirms.map(({ status }) => status)).toEqual([204, 204]);
      expect((await monthly.createMonth()).status).toBe(201);

      const saved = await monthly.getStoredClasses();
      const shortage = dates.slice(count === 0 ? -2 : -1);
      expect(
        saved.map(({ dateTime, status }) => [dateTime?.toISOString(), status]),
      ).toEqual([
        ...chosen.map((date) => [date, "booked"]),
        ...shortage.map((date) => [date, "canceledByAdmin"]),
      ]);
      for (const cancellation of saved.filter(
        ({ status }) => status === "canceledByAdmin",
      )) {
        expect(cancellation.canceledAt).toEqual(new Date());
        expect(cancellation.rebookableUntil).toEqual(
          nDaysLater(180, cancellation.dateTime!),
        );
        expect(cancellation.classAttendance[0].childrenId).toBe(
          monthly.child.id,
        );
      }
      const customerCookie = await generateAuthCookie(
        monthly.customer.id,
        "customer",
      );
      const rebookable = await request(server)
        .get(`/customers/${monthly.customer.id}/rebookable-classes`)
        .set("Cookie", customerCookie);
      expect(rebookable.status).toBe(200);
      expect(rebookable.body).toHaveLength(2 - count);

      const replacementInstructor = await createInstructor();
      const replacementSchedule = await createInstructorSchedule(
        replacementInstructor.id,
        {
          effectiveFrom: new Date("2027-01-01"),
          effectiveTo: null,
          timezone: "Asia/Tokyo",
        },
      );
      await createInstructorSlot(
        replacementSchedule.id,
        1,
        new Date("1970-01-01T17:00:00.000Z"),
      );
      const creditId = rebookable.body[0].id;
      await request(server)
        .post(`/classes/${creditId}/rebook`)
        .set("Cookie", customerCookie)
        .send({
          dateTime: dates[2],
          instructorId: replacementInstructor.id,
          customerId: monthly.customer.id,
          childrenIds: [monthly.child.id],
        })
        .expect(201);
      await expect(
        prisma.class.findUnique({ where: { id: creditId } }),
      ).resolves.toMatchObject({
        status: "canceledByAdmin",
        rebookableUntil: null,
      });
    },
  );
});
