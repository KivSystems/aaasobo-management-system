import { afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { server } from "../../server";
import { prisma } from "../setup";
import { Prisma } from "@prisma/client";
import * as historyService from "../../services/classChangeHistoryService";
import {
  createAdminAuthCookie,
  createCustomer,
  createPlan,
  createSubscription,
  createChild,
  createInstructor,
  createInstructorSchedule,
  createInstructorSlot,
  createInstructorAbsence,
  createClass,
  createEvent,
  createSchedule,
  generateAuthCookie,
} from "../testUtils";

function time(strings: TemplateStringsArray, ...values: any[]): Date {
  const input = strings[0] + (values[0] || "");
  const timeMatch = input.match(/^(\d{1,2}):(\d{2})$/);

  if (!timeMatch) {
    throw new Error(`Invalid time format: "${input}". Use "HH:MM" format.`);
  }

  const [, hours, minutes] = timeMatch;
  return new Date(`1970-01-01T${hours.padStart(2, "0")}:${minutes}:00.000Z`);
}

function nextWeekdayOccurrenceUTC(
  startDate: string,
  targetWeekday: number,
  startTime: string,
): Date {
  const [hours, minutes] = startTime.split(":").map(Number);
  const result = new Date(startDate);

  const currentWeekday = result.getUTCDay();
  const daysUntilTarget = (targetWeekday - currentWeekday + 7) % 7;
  result.setUTCDate(result.getUTCDate() + daysUntilTarget);

  result.setUTCHours(hours - 9, minutes, 0, 0);
  return result;
}

async function setupCore({
  slotWeekday,
  slotStartTime,
  slotEffectiveFrom,
  childrenCount = 2,
}: {
  slotWeekday: number;
  slotStartTime: string;
  slotEffectiveFrom: Date;
  childrenCount?: number;
}) {
  const customer = await createCustomer();
  const plan = await createPlan();
  const subscription = await createSubscription(plan.id, customer.id, {
    startAt: new Date("2025-01-01T00:00:00.000Z"),
    endAt: null,
  });
  const children = await Promise.all(
    Array.from({ length: childrenCount }).map(() => createChild(customer.id)),
  );

  const instructor = await createInstructor();
  const schedule = await createInstructorSchedule(instructor.id, {
    effectiveFrom: slotEffectiveFrom,
    effectiveTo: null,
    timezone: "Asia/Tokyo",
  });
  await createInstructorSlot(schedule.id, slotWeekday, time`${slotStartTime}`);

  return { customer, subscription, children, instructor, schedule };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("POST /recurring-classes", () => {
  it("allows disjoint twice-monthly pairs to share a slot and generates only the selected weeks", async () => {
    const cookie = await createAdminAuthCookie();
    const first = await setupCore({
      slotWeekday: 6,
      slotStartTime: "16:00",
      slotEffectiveFrom: new Date("2026-01-01"),
      childrenCount: 1,
    });
    const second = await setupCore({
      slotWeekday: 6,
      slotStartTime: "16:00",
      slotEffectiveFrom: new Date("2026-01-01"),
      childrenCount: 1,
    });
    const third = await setupCore({
      slotWeekday: 6,
      slotStartTime: "16:00",
      slotEffectiveFrom: new Date("2026-01-01"),
      childrenCount: 1,
    });
    await prisma.plan.updateMany({
      where: {
        id: {
          in: [
            first.subscription.planId,
            second.subscription.planId,
            third.subscription.planId,
          ],
        },
      },
      data: { twiceMonthly: true },
    });
    const create = (fixture: typeof first, monthWeeks: number[]) =>
      request(server)
        .post("/recurring-classes")
        .set("Cookie", cookie)
        .send({
          instructorId: first.instructor.id,
          weekday: 6,
          startTime: "16:00",
          customerId: fixture.customer.id,
          childrenIds: fixture.children.map((child) => child.id),
          subscriptionId: fixture.subscription.id,
          startDate: "2027-01-01",
          monthWeeks,
        });
    await create(first, [2, 4]).expect(201);
    await create(second, [1, 3]).expect(201);
    await create(third, [1, 4]).expect(400);
    const dates = await prisma.class.findMany({
      where: {
        instructorId: first.instructor.id,
        customerId: first.customer.id,
        dateTime: { lt: new Date("2027-02-01T00:00:00+09:00") },
      },
      orderBy: { dateTime: "asc" },
    });
    expect(
      dates.map((row) => row.dateTime?.toISOString().slice(0, 10)),
    ).toEqual(["2027-01-09", "2027-01-23"]);
  });

  it("generates only the chosen monthly weeks and respects closures in the monthly job", async () => {
    const cookie = await createAdminAuthCookie();
    const f = await setupCore({
      slotWeekday: 6,
      slotStartTime: "16:00",
      slotEffectiveFrom: new Date("2026-01-01"),
      childrenCount: 1,
    });
    await prisma.plan.update({
      where: { id: f.subscription.planId },
      data: { twiceMonthly: true },
    });
    const schedule = await prisma.recurringClass.create({
      data: {
        subscriptionId: f.subscription.id,
        instructorId: f.instructor.id,
        startAt: new Date("2027-01-09T16:00:00+09:00"),
        monthWeeks: [2, 4],
        recurringClassAttendance: { create: { childrenId: f.children[0].id } },
      },
    });
    const closure = await createEvent({
      name: "お休み / No Class",
      color: "#111111",
    });
    await createSchedule(closure.id, new Date("2027-01-23"));
    const generate = () =>
      request(server)
        .post("/classes/create-classes")
        .set("Cookie", cookie)
        .send({ month: "January", year: 2027 });
    await generate().expect(201);
    await generate().expect(201);
    const dates = await prisma.class.findMany({
      where: { recurringClassId: schedule.id },
    });
    expect(
      dates.map((row) => row.dateTime?.toISOString().slice(0, 10)),
    ).toEqual(["2027-01-09"]);
  });

  it("rejects a week pair for a weekly plan", async () => {
    const cookie = await createAdminAuthCookie();
    const f = await setupCore({
      slotWeekday: 6,
      slotStartTime: "16:00",
      slotEffectiveFrom: new Date("2026-01-01"),
      childrenCount: 1,
    });
    await request(server)
      .post("/recurring-classes")
      .set("Cookie", cookie)
      .send({
        instructorId: f.instructor.id,
        weekday: 6,
        startTime: "16:00",
        customerId: f.customer.id,
        childrenIds: f.children.map((child) => child.id),
        subscriptionId: f.subscription.id,
        startDate: "2027-01-01",
        monthWeeks: [2, 4],
      })
      .expect(400);
  });
  it.each([
    ["2026-10-15", 400],
    ["2026-11-01", 201],
  ] as const)(
    "respects the future subscription start when enrolling from %s",
    async (startDate, expectedStatus) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-06T12:00:00Z"));
      const cookie = await createAdminAuthCookie();
      const f = await setupCore({
        slotWeekday: 4,
        slotStartTime: "16:00",
        slotEffectiveFrom: new Date("2026-01-01"),
      });
      const contractStart = new Date("2026-11-01T00:00:00+09:00");
      await prisma.subscription.update({
        where: { id: f.subscription.id },
        data: { startAt: contractStart },
      });
      await request(server)
        .post("/recurring-classes")
        .set("Cookie", cookie)
        .send({
          instructorId: f.instructor.id,
          weekday: 4,
          startTime: "16:00",
          customerId: f.customer.id,
          childrenIds: f.children.map((c) => c.id),
          subscriptionId: f.subscription.id,
          startDate,
          timezone: "Asia/Tokyo",
        })
        .expect(expectedStatus);
      const classes = await prisma.class.findMany({
        where: { customerId: f.customer.id },
      });
      if (expectedStatus === 400) {
        expect(classes).toHaveLength(0);
        expect(
          await prisma.recurringClass.count({
            where: { subscriptionId: f.subscription.id },
          }),
        ).toBe(0);
      } else {
        expect(classes.length).toBeGreaterThan(0);
        expect(classes.every((c) => c.dateTime! >= contractStart)).toBe(true);
      }
    },
  );

  it.each(["2026-09-01", "2026-10-20"])(
    "rejects new classes for a subscription canceled effective %s without mutation",
    async (endDate) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-06T12:00:00Z"));
      const cookie = await createAdminAuthCookie();
      const f = await setupCore({
        slotWeekday: 4,
        slotStartTime: "16:00",
        slotEffectiveFrom: new Date("2026-01-01"),
      });
      await prisma.subscription.update({
        where: { id: f.subscription.id },
        data: { endAt: new Date(endDate) },
      });
      const response = await request(server)
        .post("/recurring-classes")
        .set("Cookie", cookie)
        .send({
          instructorId: f.instructor.id,
          weekday: 4,
          startTime: "16:00",
          customerId: f.customer.id,
          childrenIds: f.children.map((c) => c.id),
          subscriptionId: f.subscription.id,
          startDate: "2026-11-01",
          timezone: "Asia/Tokyo",
        })
        .expect(400);
      expect(response.body.message).toBe(
        "Subscription no longer accepts regular classes",
      );
      expect(
        await prisma.recurringClass.count({
          where: { subscriptionId: f.subscription.id },
        }),
      ).toBe(0);
      expect(
        await prisma.class.count({ where: { customerId: f.customer.id } }),
      ).toBe(0);
    },
  );

  it("succeed creating recurring class when slot exists", async () => {
    const authCookie = await createAdminAuthCookie();
    const { customer, subscription, children, instructor } = await setupCore({
      slotWeekday: 1,
      slotStartTime: "10:00",
      slotEffectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
    });

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: children.map((c) => c.id),
        subscriptionId: subscription.id,
        startDate: "2025-01-15",
        timezone: "Asia/Tokyo",
      })
      .expect(201);

    const created = await prisma.recurringClass.findFirst({
      where: { subscriptionId: subscription.id },
      include: { recurringClassAttendance: true, classes: true },
    });

    expect(created).toBeTruthy();
    expect(created?.instructorId).toBe(instructor.id);
    expect(created?.recurringClassAttendance).toHaveLength(children.length);
    expect(created?.classes.length).toBeGreaterThan(6);

    const classAttendances = await prisma.classAttendance.count({
      where: { classId: { in: created!.classes.map((c) => c.id) } },
    });
    expect(classAttendances).toBe(created!.classes.length * children.length);
  });

  it("return 400 when instructor slot is missing", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id);
    const child = await createChild(customer.id);
    const instructor = await createInstructor();

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: [child.id],
        subscriptionId: subscription.id,
        startDate: "2025-01-15",
        timezone: "Asia/Tokyo",
      })
      .expect(400);
  });

  it("return 400 when conflicting recurring class exists", async () => {
    const authCookie = await createAdminAuthCookie();
    const { customer, subscription, children, instructor } = await setupCore({
      slotWeekday: 1,
      slotStartTime: "10:00",
      slotEffectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
    });

    await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2025-01-20T01:00:00.000Z"),
        endAt: null,
      },
    });

    const response = await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: children.map((c) => c.id),
        subscriptionId: subscription.id,
        startDate: "2025-01-15",
        timezone: "Asia/Tokyo",
      })
      .expect(400);

    expect(response.body.message).toBe(
      "Regular class already exists at this time slot",
    );
    expect(await prisma.recurringClass.count()).toBe(1);
  });

  it("return 400 for validation errors", async () => {
    const authCookie = await createAdminAuthCookie();
    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({ instructorId: 1, weekday: 1 })
      .expect(400);

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: 1,
        weekday: 7,
        startTime: "10:00",
        customerId: 1,
        childrenIds: [1],
        subscriptionId: 1,
        startDate: "2025-01-01",
      })
      .expect(400);

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: 1,
        weekday: 1,
        startTime: "10:00:00",
        customerId: 1,
        childrenIds: [1],
        subscriptionId: 1,
        startDate: "2025-01-01",
      })
      .expect(400);

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: 1,
        weekday: 1,
        startTime: "10:00",
        customerId: 1,
        childrenIds: [],
        subscriptionId: 1,
        startDate: "2025-01-01",
      })
      .expect(400);
  });

  it("cancel created classes that conflict with existing classes", async () => {
    const authCookie = await createAdminAuthCookie();
    const { customer, subscription, children, instructor } = await setupCore({
      slotWeekday: 1,
      slotStartTime: "10:00",
      slotEffectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
    });

    const firstOccurrence = nextWeekdayOccurrenceUTC("2025-01-15", 1, "10:00");

    const otherCustomer = await createCustomer();
    await createClass(otherCustomer.id, instructor.id, firstOccurrence);

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: children.map((c) => c.id),
        subscriptionId: subscription.id,
        startDate: "2025-01-15",
        timezone: "Asia/Tokyo",
      })
      .expect(201);

    const recurringClass = await prisma.recurringClass.findFirst({
      where: { subscriptionId: subscription.id },
      orderBy: { id: "desc" },
    });

    const conflicted = await prisma.class.findFirst({
      where: {
        recurringClassId: recurringClass!.id,
        dateTime: firstOccurrence,
      },
    });

    expect(conflicted?.status).toBe("canceledByInstructor");
    expect(conflicted?.canceledAt).toBeTruthy();
  });

  it("cancel created classes that fall on instructor absences", async () => {
    const authCookie = await createAdminAuthCookie();
    const { customer, subscription, children, instructor } = await setupCore({
      slotWeekday: 1,
      slotStartTime: "10:00",
      slotEffectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
    });

    const firstOccurrence = nextWeekdayOccurrenceUTC("2025-01-15", 1, "10:00");
    await createInstructorAbsence(instructor.id, firstOccurrence);

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: children.map((c) => c.id),
        subscriptionId: subscription.id,
        startDate: "2025-01-15",
        timezone: "Asia/Tokyo",
      })
      .expect(201);

    const recurringClass = await prisma.recurringClass.findFirst({
      where: { subscriptionId: subscription.id },
      orderBy: { id: "desc" },
    });

    const absentClass = await prisma.class.findFirst({
      where: {
        recurringClassId: recurringClass!.id,
        dateTime: firstOccurrence,
      },
    });

    expect(absentClass?.status).toBe("canceledByInstructor");
    expect(absentClass?.canceledAt).toBeTruthy();
  });

  it("does not create classes on no-class business schedule dates", async () => {
    const authCookie = await createAdminAuthCookie();
    const { customer, subscription, children, instructor } = await setupCore({
      slotWeekday: 1,
      slotStartTime: "10:00",
      slotEffectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
    });
    const firstOccurrence = nextWeekdayOccurrenceUTC("2025-01-15", 1, "10:00");
    const noClassEvent = await createEvent({
      name: "お休み / No Class",
      color: "#111111",
    });
    await createSchedule(
      noClassEvent.id,
      new Date(`${firstOccurrence.toISOString().slice(0, 10)}T00:00:00.000Z`),
    );

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: children.map((c) => c.id),
        subscriptionId: subscription.id,
        startDate: "2025-01-15",
        timezone: "Asia/Tokyo",
      })
      .expect(201);

    const recurringClass = await prisma.recurringClass.findFirst({
      where: { subscriptionId: subscription.id },
      orderBy: { id: "desc" },
    });
    const classOnNoClassDate = await prisma.class.findFirst({
      where: {
        recurringClassId: recurringClass!.id,
        dateTime: firstOccurrence,
      },
    });

    expect(classOnNoClassDate).toBeNull();
  });

  it("creates admin-canceled classes on rebookable no-class dates", async () => {
    const authCookie = await createAdminAuthCookie();
    const { customer, subscription, children, instructor } = await setupCore({
      slotWeekday: 1,
      slotStartTime: "10:00",
      slotEffectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
    });
    const firstOccurrence = nextWeekdayOccurrenceUTC("2025-01-15", 1, "10:00");
    const rebookableEvent = await createEvent({
      name: "お休み振替対象日 / No Class (Rebookable)",
      color: "#222222",
    });
    await createSchedule(
      rebookableEvent.id,
      new Date(`${firstOccurrence.toISOString().slice(0, 10)}T00:00:00.000Z`),
    );

    await request(server)
      .post("/recurring-classes")
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: children.map((c) => c.id),
        subscriptionId: subscription.id,
        startDate: "2025-01-15",
        timezone: "Asia/Tokyo",
      })
      .expect(201);

    const recurringClass = await prisma.recurringClass.findFirst({
      where: { subscriptionId: subscription.id },
      orderBy: { id: "desc" },
    });
    const adminCanceledClass = await prisma.class.findFirst({
      where: {
        recurringClassId: recurringClass!.id,
        dateTime: firstOccurrence,
      },
    });

    expect(adminCanceledClass?.status).toBe("canceledByAdmin");
    expect(adminCanceledClass?.canceledAt).toBeTruthy();
    expect(adminCanceledClass?.rebookableUntil?.toISOString()).toBe(
      new Date(
        firstOccurrence.getTime() + 180 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    );
  });
});

describe("GET /recurring-classes", () => {
  it("succeed listing classes for subscription (customer auth)", async () => {
    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id);
    const instructor = await createInstructor();
    const child = await createChild(customer.id);

    const recurringClass = await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2025-01-20T01:00:00.000Z"),
        endAt: null,
      },
    });
    await prisma.recurringClassAttendance.create({
      data: { recurringClassId: recurringClass.id, childrenId: child.id },
    });

    const response = await request(server)
      .get(`/recurring-classes?subscriptionId=${subscription.id}`)
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body.recurringClasses).toHaveLength(1);
    expect(response.body.recurringClasses[0].id).toBe(recurringClass.id);
    expect(response.body.recurringClasses[0].instructorId).toBe(instructor.id);
  });

  it("return 400 when subscriptionId is missing", async () => {
    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");

    await request(server)
      .get("/recurring-classes")
      .set("Cookie", authCookie)
      .expect(400);
  });

  it("filter by status=active/history", async () => {
    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id);
    const instructor = await createInstructor();
    const child = await createChild(customer.id);

    const active = await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2025-01-20T01:00:00.000Z"),
        endAt: null,
      },
    });
    const history = await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2024-01-20T01:00:00.000Z"),
        endAt: new Date("2025-01-01T00:00:00.000Z"),
      },
    });
    await prisma.recurringClassAttendance.createMany({
      data: [
        { recurringClassId: active.id, childrenId: child.id },
        { recurringClassId: history.id, childrenId: child.id },
      ],
    });

    const activeRes = await request(server)
      .get(`/recurring-classes?subscriptionId=${subscription.id}&status=active`)
      .set("Cookie", authCookie)
      .expect(200);
    expect(activeRes.body.recurringClasses.map((c: any) => c.id)).toEqual([
      active.id,
    ]);

    const historyRes = await request(server)
      .get(
        `/recurring-classes?subscriptionId=${subscription.id}&status=history`,
      )
      .set("Cookie", authCookie)
      .expect(200);
    expect(historyRes.body.recurringClasses.map((c: any) => c.id)).toEqual([
      history.id,
    ]);
  });

  it("return 400 for invalid status parameter", async () => {
    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");

    await request(server)
      .get(`/recurring-classes?subscriptionId=1&status=invalid`)
      .set("Cookie", authCookie)
      .expect(400);
  });
});

describe("GET /recurring-classes/:id", () => {
  it("succeed returning recurring class by id", async () => {
    const customer = await createCustomer();
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id);
    const instructor = await createInstructor();

    const recurringClass = await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2025-01-20T01:00:00.000Z"),
        endAt: null,
      },
    });

    const response = await request(server)
      .get(`/recurring-classes/${recurringClass.id}`)
      .set("Cookie", await createAdminAuthCookie())
      .expect(200);

    expect(response.body.id).toBe(recurringClass.id);
    expect(response.body.subscriptionId).toBe(subscription.id);
    expect(response.body.instructorId).toBe(instructor.id);
  });

  it("return 400 for invalid id", async () => {
    await request(server)
      .get(`/recurring-classes/invalid`)
      .expect(400)
      .set("Cookie", await createAdminAuthCookie());
  });

  it("return 404 for missing recurring class", async () => {
    await request(server)
      .get(`/recurring-classes/999999`)
      .expect(404)
      .set("Cookie", await createAdminAuthCookie());
  });
});

describe("GET /recurring-classes/by-instructorId", () => {
  it("succeed returning valid recurring classes for instructor", async () => {
    const customer = await createCustomer();
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id);
    const instructor = await createInstructor();

    const recurringClass = await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2025-01-20T01:00:00.000Z"),
        endAt: null,
      },
    });

    const response = await request(server)
      .get(`/recurring-classes/by-instructorId?instructorId=${instructor.id}`)
      .set("Cookie", await createAdminAuthCookie())
      .expect(200);

    expect(response.body.recurringClasses.map((c: any) => c.id)).toContain(
      recurringClass.id,
    );
  });

  it("return 400 when instructorId is missing", async () => {
    await request(server)
      .get(`/recurring-classes/by-instructorId`)
      .expect(400)
      .set("Cookie", await createAdminAuthCookie());
  });

  it("return 400 for invalid instructorId", async () => {
    await request(server)
      .get(`/recurring-classes/by-instructorId?instructorId=invalid`)
      .set("Cookie", await createAdminAuthCookie())
      .expect(400);
  });
});

describe("PUT /recurring-classes/:id", () => {
  it("replaces the same slot without a gap or overlap and preserves past attendance", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));

    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id, {
      startAt: new Date("2025-01-01T00:00:00.000Z"),
      endAt: null,
    });
    const child = await createChild(customer.id);
    const instructor = await createInstructor();
    const schedule = await createInstructorSchedule(instructor.id, {
      effectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
      effectiveTo: null,
      timezone: "Asia/Tokyo",
    });
    await createInstructorSlot(schedule.id, 4, time`10:00`);
    const oldRecurringClass = await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2026-01-01T01:00:00.000Z"),
        recurringClassAttendance: { create: { childrenId: child.id } },
      },
    });
    const pastClass = await createClass(
      customer.id,
      instructor.id,
      new Date("2026-01-01T01:00:00.000Z"),
      {
        recurringClassId: oldRecurringClass.id,
        subscriptionId: subscription.id,
      },
    );
    await prisma.classAttendance.create({
      data: { classId: pastClass.id, childrenId: child.id },
    });
    await createClass(
      customer.id,
      instructor.id,
      new Date("2026-01-08T01:00:00.000Z"),
      {
        recurringClassId: oldRecurringClass.id,
        subscriptionId: subscription.id,
      },
    );

    await createClass(
      customer.id,
      instructor.id,
      new Date("2026-05-14T01:00:00.000Z"),
      {
        recurringClassId: oldRecurringClass.id,
        subscriptionId: subscription.id,
      },
    );

    const response = await request(server)
      .put(`/recurring-classes/${oldRecurringClass.id}`)
      .set("Cookie", authCookie)
      .send({
        instructorId: instructor.id,
        weekday: 4,
        startTime: "10:00",
        customerId: customer.id,
        childrenIds: [child.id],
        startDate: "2026-01-08",
        timezone: "Asia/Tokyo",
      })
      .expect(200);

    const history = await prisma.classChangeHistory.findFirstOrThrow();
    expect(history).toMatchObject({
      actorRole: "CUSTOMER",
      actorId: customer.id,
      type: "REGULAR_CLASS_CHANGED",
      children: [{ id: child.id, name: child.name }],
      details: {
        before: {
          recurringClassId: oldRecurringClass.id,
          instructorId: instructor.id,
          endAt: null,
          dateTime: "2026-01-01T01:00:00.000Z",
        },
        after: {
          recurringClassId: response.body.newRecurringClass.id,
          instructorId: instructor.id,
          dateTime: "2026-01-08T01:00:00.000Z",
        },
        effectiveAt: "2026-01-08T01:00:00.000Z",
      },
    });
    expect(await prisma.classChangeOutbox.count()).toBe(1);
    expect(response.body.oldRecurringClass.endAt).toBe(
      "2026-01-08T01:00:00.000Z",
    );
    expect(response.body.newRecurringClass.startAt).toBe(
      "2026-01-08T01:00:00.000Z",
    );
    expect(
      await prisma.classAttendance.count({
        where: { classId: pastClass.id, childrenId: child.id },
      }),
    ).toBe(1);
    const boundaryClasses = await prisma.class.findMany({
      where: { dateTime: new Date("2026-01-08T01:00:00.000Z") },
    });
    expect(boundaryClasses).toHaveLength(1);
    expect(boundaryClasses[0].recurringClassId).toBe(
      response.body.newRecurringClass.id,
    );
    const farFuture = await prisma.class.findMany({
      where: {
        recurringClassId: response.body.newRecurringClass.id,
        dateTime: new Date("2026-05-14T01:00:00.000Z"),
      },
      include: { classAttendance: true },
    });
    expect(farFuture).toHaveLength(1);
    expect(
      farFuture[0].classAttendance.map((attendance) => attendance.childrenId),
    ).toEqual([child.id]);
  });

  it.each([
    ["2026-01-01T14:59:59.999Z", 200],
    ["2026-01-01T15:00:00.000Z", 400],
  ])(
    "enforces the exact seven-day update boundary in JST at %s",
    async (systemTime, expectedStatus) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(systemTime));

      const customer = await createCustomer();
      const authCookie = await generateAuthCookie(customer.id, "customer");
      const plan = await createPlan();
      const subscription = await createSubscription(plan.id, customer.id, {
        startAt: new Date("2025-01-01T00:00:00.000Z"),
        endAt: null,
      });
      const child = await createChild(customer.id);
      const oldInstructor = await createInstructor();
      const oldRecurringClass = await prisma.recurringClass.create({
        data: {
          instructorId: oldInstructor.id,
          subscriptionId: subscription.id,
          startAt: new Date("2025-12-25T01:00:00.000Z"),
        },
      });
      const newInstructor = await createInstructor();
      const boundedSchedule = await createInstructorSchedule(newInstructor.id, {
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
        effectiveTo: new Date("2026-02-01T00:00:00.000Z"),
        timezone: "Asia/Tokyo",
      });
      await createInstructorSlot(boundedSchedule.id, 4, time`00:30`);

      const response = await request(server)
        .put(`/recurring-classes/${oldRecurringClass.id}`)
        .set("Cookie", authCookie)
        .send({
          instructorId: newInstructor.id,
          weekday: 4,
          startTime: "00:30",
          customerId: customer.id,
          childrenIds: [child.id],
          startDate: "2026-01-08",
          timezone: "Asia/Tokyo",
        });

      expect(response.status).toBe(expectedStatus);
      if (expectedStatus === 200) {
        expect(response.body.newRecurringClass.startAt).toBe(
          "2026-01-07T15:30:00.000Z",
        );
      } else {
        expect(response.body.message).toBe(
          "Start date must be at least one week from today",
        );
      }
    },
  );

  it("succeed updating recurring class (customer auth)", async () => {
    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id, {
      endAt: null,
    });
    const child = await createChild(customer.id);

    const oldInstructor = await createInstructor();
    const oldRecurringClass = await prisma.recurringClass.create({
      data: {
        instructorId: oldInstructor.id,
        subscriptionId: subscription.id,
        startAt: new Date("2025-01-20T01:00:00.000Z"),
        endAt: null,
      },
    });

    const startDate = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    startDate.setUTCHours(0, 0, 0, 0);
    const startDateStr = startDate.toISOString().slice(0, 10);
    const weekday = startDate.getUTCDay();
    const startTime = "14:00";
    const firstOccurrence = nextWeekdayOccurrenceUTC(
      startDateStr,
      weekday,
      startTime,
    );

    const oldClassToBeDeleted = await prisma.class.create({
      data: {
        instructorId: oldInstructor.id,
        customerId: customer.id,
        recurringClassId: oldRecurringClass.id,
        subscriptionId: subscription.id,
        dateTime: new Date(firstOccurrence.getTime() + 7 * 24 * 60 * 60 * 1000),
        status: "booked",
        rebookableUntil: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
        updatedAt: new Date(),
        classCode: "old-1",
      },
    });

    const newInstructor = await createInstructor();
    const newSchedule = await createInstructorSchedule(newInstructor.id, {
      effectiveFrom: new Date(startDateStr + "T00:00:00.000Z"),
      effectiveTo: null,
      timezone: "Asia/Tokyo",
    });
    await createInstructorSlot(newSchedule.id, weekday, time`${startTime}`);

    const response = await request(server)
      .put(`/recurring-classes/${oldRecurringClass.id}`)
      .set("Cookie", authCookie)
      .send({
        instructorId: newInstructor.id,
        weekday,
        startTime,
        customerId: customer.id,
        childrenIds: [child.id],
        startDate: startDateStr,
        timezone: "Asia/Tokyo",
      })
      .expect(200);

    const history = await prisma.classChangeHistory.findFirstOrThrow();
    expect(history.children).toEqual([{ id: child.id, name: child.name }]);
    expect(history.details).toMatchObject({
      before: { children: [], recurringClassId: oldRecurringClass.id },
      after: {
        children: [{ id: child.id, name: child.name }],
        recurringClassId: response.body.newRecurringClass.id,
      },
    });
    expect(await prisma.classChangeOutbox.count()).toBe(1);
    expect(response.body.oldRecurringClass.id).toBe(oldRecurringClass.id);
    expect(response.body.newRecurringClass.instructorId).toBe(newInstructor.id);
    expect(response.body.newRecurringClass.previousRecurringClassId).toBe(
      oldRecurringClass.id,
    );

    const reloadedOld = await prisma.recurringClass.findUnique({
      where: { id: oldRecurringClass.id },
    });
    expect(reloadedOld?.endAt?.toISOString()).toBe(
      firstOccurrence.toISOString(),
    );

    const stillExists = await prisma.class.findUnique({
      where: { id: oldClassToBeDeleted.id },
    });
    expect(stillExists).toBeNull();
  });

  it("return 400 for invalid id", async () => {
    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");

    await request(server)
      .put(`/recurring-classes/invalid`)
      .set("Cookie", authCookie)
      .send({
        instructorId: 1,
        weekday: 1,
        startTime: "10:00",
        customerId: 1,
        childrenIds: [1],
        startDate: "2025-01-01",
      })
      .expect(400);
  });
});

describe("regular class calendar preview", () => {
  async function fixture() {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-09T03:00:00Z"));
    const core = await setupCore({
      slotWeekday: 4,
      slotStartTime: "16:00",
      slotEffectiveFrom: new Date("2026-01-01"),
    });
    const cookie = await generateAuthCookie(core.customer.id, "customer");
    const series = await prisma.recurringClass.create({
      data: {
        subscriptionId: core.subscription.id,
        instructorId: core.instructor.id,
        startAt: new Date("2026-09-07T07:00:00Z"),
      },
    });
    for (const date of ["2026-09-14", "2026-09-21", "2026-09-28"]) {
      await createClass(
        core.customer.id,
        core.instructor.id,
        new Date(`${date}T07:00:00Z`),
        { recurringClassId: series.id, subscriptionId: core.subscription.id },
      );
    }
    const data = {
      customerId: core.customer.id,
      instructorId: core.instructor.id,
      childrenIds: core.children.map((c) => c.id),
      weekday: 4,
      startTime: "16:00",
      startDate: "2026-09-16",
      timezone: "Asia/Tokyo",
    };
    const url = `/recurring-classes/${series.id}`;
    const preview = () =>
      request(server).post(`${url}/preview`).set("Cookie", cookie).send(data);
    return { ...core, cookie, series, data, url, preview };
  }

  it.each(["adapter", "prisma"])(
    "retries a %s serialization failure with exactly one version, history and outbox",
    async (kind) => {
      const f = await fixture();
      const preview = (await f.preview().expect(200)).body;
      const original = historyService.recordClassChange;
      const record = vi.spyOn(historyService, "recordClassChange");
      record.mockImplementationOnce(async (...args) => {
        await original(...args);
        throw kind === "prisma"
          ? new Prisma.PrismaClientKnownRequestError("write conflict", {
              code: "P2034",
              clientVersion: "7.2.0",
            })
          : Object.assign(new Error("TransactionWriteConflict"), {
              name: "DriverAdapterError",
              cause: { kind: "TransactionWriteConflict" },
            });
      });
      const response = await request(server)
        .put(f.url)
        .set("Cookie", f.cookie)
        .send({ ...f.data, previewToken: preview.previewToken })
        .expect(200);
      expect(record).toHaveBeenCalledTimes(2);
      expect(await prisma.recurringClass.count()).toBe(2);
      expect(await prisma.classChangeHistory.count()).toBe(1);
      expect(await prisma.classChangeOutbox.count()).toBe(1);
      expect(
        (await prisma.classChangeHistory.findFirstOrThrow()).details,
      ).toMatchObject({
        after: { recurringClassId: response.body.newRecurringClass.id },
      });
    },
  );

  it("returns a reviewable conflict after three failed attempts without persisting any mutation", async () => {
    const f = await fixture();
    const preview = (await f.preview().expect(200)).body;
    const before = await prisma.class.findMany({ orderBy: { id: "asc" } });
    const original = historyService.recordClassChange;
    const record = vi
      .spyOn(historyService, "recordClassChange")
      .mockImplementation(async (...args) => {
        await original(...args);
        throw Object.assign(new Error("TransactionWriteConflict"), {
          name: "DriverAdapterError",
          cause: { kind: "TransactionWriteConflict" },
        });
      });
    const response = await request(server)
      .put(f.url)
      .set("Cookie", f.cookie)
      .send({ ...f.data, previewToken: preview.previewToken })
      .expect(409);
    expect(response.body.message).toBe(
      "Schedule changed. Review the preview again.",
    );
    expect(record).toHaveBeenCalledTimes(3);
    expect(await prisma.class.findMany({ orderBy: { id: "asc" } })).toEqual(
      before,
    );
    expect(await prisma.recurringClass.count()).toBe(1);
    expect(
      (
        await prisma.recurringClass.findUniqueOrThrow({
          where: { id: f.series.id },
        })
      ).endAt,
    ).toBeNull();
    expect(await prisma.classChangeHistory.count()).toBe(0);
    expect(await prisma.classChangeOutbox.count()).toBe(0);
  });

  it("preserves the previous JST day's makeup when changing to an early morning schedule", async () => {
    const f = await fixture();
    await createInstructorSlot(f.schedule.id, 4, time`08:00`);
    const makeup = await createClass(
      f.customer.id,
      f.instructor.id,
      new Date("2026-09-16T07:00:00Z"),
      {
        recurringClassId: f.series.id,
        subscriptionId: f.subscription.id,
        status: "rebooked",
      },
    );
    const attendance = await prisma.classAttendance.create({
      data: { classId: makeup.id, childrenId: f.children[0].id },
    });
    const sameDay = await createClass(
      f.customer.id,
      f.instructor.id,
      new Date("2026-09-16T16:00:00Z"),
      {
        recurringClassId: f.series.id,
        subscriptionId: f.subscription.id,
        status: "rebooked",
      },
    );
    const data = { ...f.data, startTime: "08:00" };
    const preview = (
      await request(server)
        .post(`${f.url}/preview`)
        .set("Cookie", f.cookie)
        .send(data)
        .expect(200)
    ).body;
    expect(preview.effectiveAt).toBe("2026-09-16T23:00:00.000Z");
    expect(
      preview.calendar.after.some(
        (event: { id: string }) => event.id === String(makeup.id),
      ),
    ).toBe(true);
    expect(
      preview.calendar.after.some(
        (event: { id: string }) => event.id === String(sameDay.id),
      ),
    ).toBe(false);
    await request(server)
      .put(f.url)
      .set("Cookie", f.cookie)
      .send({ ...data, previewToken: preview.previewToken })
      .expect(200);
    expect(await prisma.class.findUnique({ where: { id: makeup.id } })).toEqual(
      makeup,
    );
    expect(
      await prisma.classAttendance.findUnique({
        where: {
          classId_childrenId: {
            classId: attendance.classId,
            childrenId: attendance.childrenId,
          },
        },
      }),
    ).toEqual(attendance);
    expect(
      await prisma.class.findUnique({ where: { id: sameDay.id } }),
    ).toBeNull();
    expect(
      (
        await prisma.recurringClass.findUniqueOrThrow({
          where: { id: f.series.id },
        })
      ).endAt?.toISOString(),
    ).toBe(preview.effectiveAt);
  });

  it("previews the exact persisted schedule including retained classes, makeups, conflicts and absences without mutation", async () => {
    const f = await fixture();
    await createClass(
      f.customer.id,
      f.instructor.id,
      new Date("2026-10-03T07:00:00Z"),
      { recurringClassId: f.series.id, status: "rebooked" },
    );
    await createInstructorAbsence(
      f.instructor.id,
      new Date("2026-09-24T07:00:00Z"),
    );
    await createClass(
      (await createCustomer()).id,
      f.instructor.id,
      new Date("2026-10-01T07:00:00Z"),
    );
    const preview = (await f.preview().expect(200)).body;
    expect(preview.effectiveAt).toBe("2026-09-17T07:00:00.000Z");
    expect(preview.calendar.before).toHaveLength(4);
    expect(
      preview.calendar.before.every(
        (event: { instructorId: number; instructorIcon: string }) =>
          event.instructorId === f.instructor.id &&
          event.instructorIcon === f.instructor.icon,
      ),
    ).toBe(true);
    expect(
      preview.calendar.after.find(
        (event: { dateTime: string }) =>
          event.dateTime === "2026-09-17T07:00:00.000Z",
      ),
    ).toMatchObject({
      instructorId: f.instructor.id,
      instructorIcon: f.instructor.icon,
      childrenIds: f.children.map((child) => child.id).sort((a, b) => a - b),
    });
    expect(preview.calendar.after).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dateTime: "2026-09-14T07:00:00.000Z",
          status: "booked",
        }),
        expect.objectContaining({
          dateTime: "2026-09-17T07:00:00.000Z",
          status: "booked",
        }),
        expect.objectContaining({
          dateTime: "2026-09-24T07:00:00.000Z",
          status: "canceledByInstructor",
        }),
        expect.objectContaining({
          dateTime: "2026-10-01T07:00:00.000Z",
          status: "canceledByInstructor",
        }),
      ]),
    );
    expect(await prisma.class.count()).toBe(5);
    expect(
      (
        await prisma.recurringClass.findUniqueOrThrow({
          where: { id: f.series.id },
        })
      ).endAt,
    ).toBeNull();
    await request(server)
      .put(f.url)
      .set("Cookie", f.cookie)
      .send({ ...f.data, previewToken: preview.previewToken })
      .expect(200);
    const actual = await prisma.class.findMany({
      where: { customerId: f.customer.id },
      orderBy: { dateTime: "asc" },
    });
    expect(actual.map((c) => [c.dateTime!.toISOString(), c.status])).toEqual(
      preview.calendar.after
        .map((c: { dateTime: string; status: string }) => [
          c.dateTime,
          c.status,
        ])
        .sort((a: string[], b: string[]) => a[0].localeCompare(b[0])),
    );
  });

  it("keeps the existing generated horizon when changing weekdays, with preview matching saved classes", async () => {
    const f = await fixture();
    await createClass(
      f.customer.id,
      f.instructor.id,
      new Date("2027-02-01T07:00:00.000Z"),
      {
        recurringClassId: f.series.id,
        subscriptionId: f.subscription.id,
      },
    );
    const preview = (await f.preview().expect(200)).body;
    expect(preview.calendar.after).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          dateTime: "2027-02-04T07:00:00.000Z",
          status: "booked",
        }),
      ]),
    );
    expect(await prisma.class.count()).toBe(4);
    await request(server)
      .put(f.url)
      .set("Cookie", f.cookie)
      .send({ ...f.data, previewToken: preview.previewToken })
      .expect(200);
    const actual = await prisma.class.findMany({
      where: { customerId: f.customer.id },
      orderBy: { dateTime: "asc" },
    });
    expect(actual.map((c) => [c.dateTime!.toISOString(), c.status])).toEqual(
      preview.calendar.after
        .map((c: { dateTime: string; status: string }) => [
          c.dateTime,
          c.status,
        ])
        .sort((a: string[], b: string[]) => a[0].localeCompare(b[0])),
    );
  });

  it("rejects editing a replaced version even before its scheduled end", async () => {
    const f = await fixture();
    await prisma.recurringClass.update({
      where: { id: f.series.id },
      data: { endAt: new Date("2026-10-22T07:00:00Z") },
    });
    const before = await prisma.class.findMany({ orderBy: { id: "asc" } });
    for (const method of ["post", "put"] as const) {
      await request(server)
        [method](method === "post" ? `${f.url}/preview` : f.url)
        .set("Cookie", f.cookie)
        .send(f.data)
        .expect(404);
    }
    expect(await prisma.class.findMany({ orderBy: { id: "asc" } })).toEqual(
      before,
    );
    expect(await prisma.recurringClass.count()).toBe(1);
  });

  it("rejects moving a future regular class version before its start date", async () => {
    const f = await fixture();
    await prisma.recurringClass.update({
      where: { id: f.series.id },
      data: { startAt: new Date("2026-10-22T07:00:00Z") },
    });
    const predecessor = await prisma.recurringClass.create({
      data: {
        subscriptionId: f.subscription.id,
        instructorId: f.instructor.id,
        startAt: new Date("2026-09-07T07:00:00Z"),
        endAt: new Date("2026-10-22T07:00:00Z"),
      },
    });
    await prisma.class.updateMany({
      where: { recurringClassId: f.series.id },
      data: { recurringClassId: predecessor.id },
    });
    await createClass(
      f.customer.id,
      f.instructor.id,
      new Date("2026-10-22T07:00:00Z"),
      { subscriptionId: f.subscription.id, recurringClassId: f.series.id },
    );
    const beforeClasses = await prisma.class.findMany({
      orderBy: { id: "asc" },
    });
    const beforeSeries = await prisma.recurringClass.findMany({
      orderBy: { id: "asc" },
    });
    for (const method of ["post", "put"] as const) {
      const url = method === "post" ? `${f.url}/preview` : f.url;
      const response = await request(server)
        [method](url)
        .set("Cookie", f.cookie)
        .send({ ...f.data, startDate: "2026-10-15" })
        .expect(400);
      expect(response.body.message).toBe(
        "Regular class change cannot precede its start date",
      );
    }
    expect(await prisma.class.findMany({ orderBy: { id: "asc" } })).toEqual(
      beforeClasses,
    );
    expect(
      await prisma.recurringClass.findMany({ orderBy: { id: "asc" } }),
    ).toEqual(beforeSeries);
  });

  it("rejects preview and apply before a future subscription starts without changing bookings", async () => {
    const f = await fixture();
    await prisma.subscription.update({
      where: { id: f.subscription.id },
      data: { startAt: new Date("2026-11-01T00:00:00+09:00") },
    });
    await prisma.recurringClass.update({
      where: { id: f.series.id },
      data: { startAt: new Date("2026-11-02T07:00:00Z") },
    });
    await prisma.class.deleteMany({ where: { customerId: f.customer.id } });
    await createClass(
      f.customer.id,
      f.instructor.id,
      new Date("2026-11-02T07:00:00Z"),
      { subscriptionId: f.subscription.id, recurringClassId: f.series.id },
    );
    const before = await prisma.class.findMany({ orderBy: { id: "asc" } });
    for (const method of ["post", "put"] as const) {
      const url = method === "post" ? `${f.url}/preview` : f.url;
      const response = await request(server)
        [method](url)
        .set("Cookie", f.cookie)
        .send(f.data)
        .expect(400);
      expect(response.body.message).toBe(
        "Regular class cannot start before subscription",
      );
    }
    expect(await prisma.class.findMany({ orderBy: { id: "asc" } })).toEqual(
      before,
    );
    expect(await prisma.recurringClass.count()).toBe(1);
    expect(
      (
        await prisma.recurringClass.findUniqueOrThrow({
          where: { id: f.series.id },
        })
      ).endAt,
    ).toBeNull();
  });

  it("rejects preview and apply after subscription cancellation without changing bookings", async () => {
    const f = await fixture();
    await prisma.subscription.update({
      where: { id: f.subscription.id },
      data: { endAt: new Date("2026-10-20") },
    });
    const before = await prisma.class.findMany({ orderBy: { id: "asc" } });
    const data = { ...f.data, startDate: "2026-11-01" };
    for (const method of ["post", "put"] as const) {
      const url = method === "post" ? `${f.url}/preview` : f.url;
      const response = await request(server)
        [method](url)
        .set("Cookie", f.cookie)
        .send(data)
        .expect(400);
      expect(response.body.message).toBe(
        "Subscription no longer accepts regular classes",
      );
    }
    expect(await prisma.class.findMany({ orderBy: { id: "asc" } })).toEqual(
      before,
    );
    expect(await prisma.recurringClass.count()).toBe(1);
    expect(
      (
        await prisma.recurringClass.findUniqueOrThrow({
          where: { id: f.series.id },
        })
      ).endAt,
    ).toBeNull();
  });

  it("rejects a stale preview and another customer's access", async () => {
    const f = await fixture();
    const preview = (await f.preview().expect(200)).body;
    await createInstructorAbsence(
      f.instructor.id,
      new Date("2026-09-17T07:00:00Z"),
    );
    await request(server)
      .put(f.url)
      .set("Cookie", f.cookie)
      .send({ ...f.data, previewToken: preview.previewToken })
      .expect(409);
    expect(
      (
        await prisma.recurringClass.findUniqueOrThrow({
          where: { id: f.series.id },
        })
      ).endAt,
    ).toBeNull();
    const foreignCookie = await generateAuthCookie(
      (await createCustomer()).id,
      "customer",
    );
    await request(server)
      .post(`${f.url}/preview`)
      .set("Cookie", foreignCookie)
      .send(f.data)
      .expect(403);
    await request(server).post(`${f.url}/preview`).send(f.data).expect(401);
  });
});
