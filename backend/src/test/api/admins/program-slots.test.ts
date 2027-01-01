import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { server } from "../../../server";
import { prisma } from "../../setup";
import {
  createAdminAuthCookie,
  createClass,
  createCustomer,
  createInstructor,
  createInstructorAbsence,
  createInstructorSchedule,
  createInstructorSlot,
  createPlan,
  createSubscription,
  createChild,
  createEvent,
  createSchedule,
  generateAuthCookie,
} from "../../testUtils";
import { getProgramOccurrences } from "../../../services/programScheduleOccurrences";
import {
  getAllAvailableSlots,
  getAvailableSlotsByType,
  getInstructorAvailableSlots,
  getInstructorCalendarSlots,
} from "../../../services/instructorScheduleService";
import { NO_CLASS_EVENT_NAME } from "../../../utils/commonUtils";
import type { ProgramSchedule } from "../../../../../shared/schemas/programSlots";

const endpoint = "/admins/program-slots";
const monday = "2027-05-03";
const at = (day: string, time = "17:00") => new Date(`${day}T${time}:00+09:00`);
const rule = (instructorId: number): ProgramSchedule => ({
  instructorId,
  program: "ALA",
  name: "Story Time",
  weekday: 1,
  startTime: "17:00",
});

async function availableInstructor() {
  const instructor = await createInstructor();
  const schedule = await createInstructorSchedule(instructor.id, {
    effectiveFrom: new Date("2026-01-01"),
    effectiveTo: null,
    timezone: "Asia/Tokyo",
  });
  for (const time of ["17:00", "17:30"])
    await createInstructorSlot(
      schedule.id,
      1,
      new Date(`1970-01-01T${time}:00Z`),
    );
  return instructor;
}

async function rebookingRequest(
  cookie: string,
  instructorId: number,
  date: Date,
) {
  const customer = await createCustomer();
  const child = await createChild(customer.id);
  const old = await createClass(customer.id, undefined, undefined, {
    isFreeTrial: true,
    rebookableUntil: new Date("2027-12-31"),
  });
  return () =>
    request(server)
      .post(`/classes/${old.id}/rebook`)
      .set("Cookie", cookie)
      .send({
        customerId: customer.id,
        childrenIds: [child.id],
        instructorId,
        dateTime: date.toISOString(),
      });
}

describe("weekly admin program schedule management", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("rejects Sunday program registration and direct rebooking even with a legacy instructor slot", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const schedule = await createInstructorSchedule(instructor.id, {
      effectiveFrom: new Date("2026-01-01"),
      effectiveTo: null,
      timezone: "Asia/Tokyo",
    });
    await createInstructorSlot(
      schedule.id,
      0,
      new Date("1970-01-01T17:00:00Z"),
    );
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: { ...rule(instructor.id), weekday: 0 } })
      .expect(400);
    expect(await prisma.instructorProgramSchedule.count()).toBe(0);
    expect(
      await getAllAvailableSlots("2027-05-02", "2027-05-03", "Asia/Tokyo"),
    ).toEqual([]);
    expect(
      await getAvailableSlotsByType("2027-05-02", "2027-05-03", "Asia/Tokyo", [
        instructor.englishBackground,
      ]),
    ).toEqual([]);
    const rebook = await rebookingRequest(
      cookie,
      instructor.id,
      at("2027-05-02"),
    );
    await rebook().expect(400, { errorType: "instructor unavailable" });
  });

  it("stores one weekly rule and preserves history when deleted and registered again", async () => {
    let cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: rule(instructor.id) })
      .expect(200, { removed: 0, created: 1 });
    const result = await request(server)
      .get(endpoint)
      .set("Cookie", cookie)
      .expect(200);
    expect(result.body.schedules).toHaveLength(1);
    expect(result.body.schedules[0].name).toBe("Story Time");
    expect(
      (await prisma.instructorProgramSchedule.findFirstOrThrow()).name,
    ).toBe("Story Time");
    const originalId = result.body.schedules[0].id;
    expect(await prisma.instructorProgramSchedule.count()).toBe(1);
    expect(await prisma.instructorProgramSlot.count()).toBe(0);
    expect(
      (
        await getProgramOccurrences(
          prisma,
          at("2028-01-01", "00:00"),
          at("2028-02-01", "00:00"),
          [instructor.id],
        )
      ).map((slot) => slot.dateTime.toISOString()),
    ).toEqual(
      [
        "2028-01-03",
        "2028-01-10",
        "2028-01-17",
        "2028-01-24",
        "2028-01-31",
      ].map((day) => at(day).toISOString()),
    );

    vi.setSystemTime(new Date("2027-01-06T00:00:00Z"));
    cookie = await createAdminAuthCookie();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ scheduleId: originalId })
      .expect(200, { removed: 1, created: 0 });
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        schedule: {
          ...rule(instructor.id),
          program: "CLUB",
          startTime: "17:30",
        },
      })
      .expect(200, { removed: 0, created: 1 });
    const active = await prisma.instructorProgramSchedule.findFirstOrThrow({
      where: { effectiveTo: null },
    });
    expect(await prisma.instructorProgramSchedule.count()).toBe(2);
    expect(
      (
        await getProgramOccurrences(
          prisma,
          at("2027-01-01", "00:00"),
          at("2027-01-12", "00:00"),
          [instructor.id],
        )
      ).map(({ dateTime, program }) => [dateTime.toISOString(), program]),
    ).toEqual([
      [at("2027-01-04").toISOString(), "ALA"],
      [at("2027-01-11", "17:30").toISOString(), "CLUB"],
    ]);
    vi.setSystemTime(new Date("2027-01-13T00:00:00Z"));
    cookie = await createAdminAuthCookie();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ scheduleId: active.id })
      .expect(200, { removed: 1, created: 0 });
    expect(await prisma.instructorProgramSchedule.count()).toBe(2);
    expect(
      await prisma.instructorProgramSchedule.count({
        where: { effectiveTo: null },
      }),
    ).toBe(0);
    expect(
      await getProgramOccurrences(
        prisma,
        at(monday, "00:00"),
        at("2027-05-04", "00:00"),
        [instructor.id],
      ),
    ).toEqual([]);
    expect(
      await getProgramOccurrences(
        prisma,
        at("2027-01-04", "00:00"),
        at("2027-01-05", "00:00"),
        [instructor.id],
      ),
    ).toHaveLength(1);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ scheduleId: active.id })
      .expect(409);
  });

  it.each(["booked", "rebooked", "reservedMonthly", "completed"] as const)(
    "rejects a future %s class on the same weekly slot, even months ahead",
    async (status) => {
      const cookie = await createAdminAuthCookie();
      const instructor = await createInstructor();
      const customer = await createCustomer();
      await createClass(customer.id, instructor.id, at(monday), { status });
      await request(server)
        .post(endpoint)
        .set("Cookie", cookie)
        .send({ schedule: rule(instructor.id) })
        .expect(409);
      expect(await prisma.instructorProgramSchedule.count()).toBe(0);
      expect(await prisma.class.count()).toBe(1);
    },
  );

  it("rejects future recurring classes not yet materialized, ignores elapsed classes", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const customer = await createCustomer();
    await createClass(customer.id, instructor.id, at("2026-12-28"), {
      status: "completed",
    });
    const future = await prisma.recurringClass.create({
      data: { instructorId: instructor.id, startAt: at(monday) },
    });
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: rule(instructor.id) })
      .expect(409);
    await prisma.recurringClass.delete({ where: { id: future.id } });
    await prisma.recurringClass.create({
      data: {
        instructorId: instructor.id,
        startAt: at("2026-01-05"),
        endAt: at("2026-12-31"),
      },
    });
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: rule(instructor.id) })
      .expect(200);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: { ...rule(instructor.id), program: "CLUB" } })
      .expect(409);
    expect(
      await prisma.instructorProgramSchedule.count({
        where: { effectiveTo: null },
      }),
    ).toBe(1);
  });

  it("prevents ordinary recurring enrollment and one-off makeup, and hides far-future availability", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await availableInstructor();
    const customer = await createCustomer();
    const child = await createChild(customer.id);
    const plan = await createPlan();
    const sub = await createSubscription(plan.id, customer.id, {
      startAt: new Date("2026-01-01"),
      endAt: null,
    });
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: rule(instructor.id) })
      .expect(200);
    const startDate = monday;
    const endDate = "2027-05-04";
    expect(
      (
        await getInstructorAvailableSlots(
          instructor.id,
          startDate,
          endDate,
          "Asia/Tokyo",
          true,
        )
      ).map((slot) => slot.dateTime),
    ).toEqual([at(monday, "17:30").toISOString()]);
    expect(
      (await getAllAvailableSlots(startDate, endDate, "Asia/Tokyo")).find(
        (slot) => slot.dateTime === at(monday).toISOString(),
      ),
    ).toBeUndefined();
    expect(
      (
        await getAvailableSlotsByType(startDate, endDate, "Asia/Tokyo", [
          instructor.englishBackground,
        ])
      ).find((slot) => slot.dateTime === at(monday).toISOString()),
    ).toBeUndefined();
    await request(server)
      .post("/recurring-classes")
      .set("Cookie", cookie)
      .send({
        instructorId: instructor.id,
        weekday: 1,
        startTime: "17:00",
        customerId: customer.id,
        childrenIds: [child.id],
        subscriptionId: sub.id,
        startDate,
        timezone: "Asia/Tokyo",
      })
      .expect(400);
    const book = await rebookingRequest(cookie, instructor.id, at(monday));
    expect([400, 409]).toContain((await book()).status);
    expect(await prisma.recurringClass.count()).toBe(0);
    expect(
      await prisma.class.count({ where: { instructorId: instructor.id } }),
    ).toBe(0);
  });

  it("serializes a concurrent makeup booking and weekly program registration", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await availableInstructor();
    const book = await rebookingRequest(cookie, instructor.id, at(monday));
    const [registration, booking] = await Promise.all([
      request(server)
        .post(endpoint)
        .set("Cookie", cookie)
        .send({ schedule: rule(instructor.id) }),
      book(),
    ]);
    const count = await prisma.instructorProgramSchedule.count({
      where: { instructorId: instructor.id, effectiveTo: null },
    });
    const classes = await prisma.class.count({
      where: {
        instructorId: instructor.id,
        status: { in: ["booked", "rebooked"] },
      },
    });
    expect(count + classes).toBe(1);
    if (count) {
      expect(registration.status).toBe(200);
      expect([400, 409]).toContain(booking.status);
    } else {
      expect(booking.status).toBe(201);
      expect(registration.status).toBe(409);
    }
  });

  it("shows weekly programs, suppresses closure/absence occurrences and keeps other weeks", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await availableInstructor();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: rule(instructor.id) })
      .expect(200);
    await createInstructorAbsence(instructor.id, at("2027-05-10"));
    const event = await createEvent({
      name: NO_CLASS_EVENT_NAME,
      color: "#F00FFF",
    });
    await createSchedule(event.id, new Date("2027-05-17"));
    const slots = await getInstructorCalendarSlots(
      instructor.id,
      "2027-05-01",
      "2027-05-25",
      "Asia/Tokyo",
    );
    expect(
      slots
        .filter((slot) => slot.slotType === "program")
        .map((slot) => [slot.start, slot.title]),
    ).toEqual([
      [at("2027-05-03").toISOString(), "ALA Story Time"],
      [at("2027-05-24").toISOString(), "ALA Story Time"],
    ]);
    expect(
      slots
        .filter((slot) => slot.slotType === "absence")
        .map((slot) => slot.start),
    ).toEqual([at("2027-05-10").toISOString()]);
    expect(
      slots
        .filter((slot) => slot.slotType === "open")
        .some((slot) => slot.start === at("2027-05-17").toISOString()),
    ).toBe(false);
    expect(await prisma.instructorProgramSchedule.count()).toBe(1);
  });

  it("includes canceled class details on request without blocking availability", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await availableInstructor();
    const customer = await createCustomer();
    const canceled = await createClass(customer.id, instructor.id, at(monday), {
      status: "canceledByInstructor",
    });
    const canceledAdmin = await createClass(
      customer.id,
      instructor.id,
      at(monday, "17:30"),
      {
        status: "canceledByAdmin",
      },
    );
    const url = `/instructors/${instructor.id}/calendar-slots?start=${monday}&end=2027-05-04&timezone=Asia/Tokyo`;
    const original = await request(server)
      .get(url)
      .set("Cookie", cookie)
      .expect(200);
    expect(
      original.body.data.filter((slot: { slotType: string }) =>
        slot.slotType.startsWith("canceled"),
      ),
    ).toEqual([]);
    const response = await request(server)
      .get(url + "&includeCanceled=true")
      .set("Cookie", cookie)
      .expect(200);
    expect(response.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          slotType: "canceledByInstructor",
          classId: canceled.id,
        }),
        expect.objectContaining({
          slotType: "canceledByAdmin",
          classId: canceledAdmin.id,
        }),
        expect.objectContaining({
          slotType: "open",
          start: at(monday).toISOString(),
        }),
        expect.objectContaining({
          slotType: "open",
          start: at(monday, "17:30").toISOString(),
        }),
      ]),
    );
  });

  it("distinguishes CA and ALA, preserving existing matching prefixes", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await availableInstructor();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        schedule: {
          ...rule(instructor.id),
          program: "CLUB",
          name: "■CA Music",
        },
      })
      .expect(200);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        schedule: {
          ...rule(instructor.id),
          name: "■ ALA A1",
          startTime: "17:30",
        },
      })
      .expect(200);
    expect(
      (
        await prisma.instructorProgramSchedule.findMany({
          orderBy: { startTime: "asc" },
        })
      ).map((rule) => rule.name),
    ).toEqual(["■CA Music", "■ ALA A1"]);
    const slots = await getInstructorCalendarSlots(
      instructor.id,
      monday,
      "2027-05-04",
      "Asia/Tokyo",
    );
    expect(slots.filter((slot) => slot.slotType === "program")).toEqual([
      expect.objectContaining({
        title: "CA Music",
        color: "#804506",
        program: "CLUB",
      }),
      expect.objectContaining({
        title: "ALA A1",
        color: "#583D78",
        program: "ALA",
      }),
    ]);
  });

  it("retains legacy dated blocks without inferring a weekly schedule", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await availableInstructor();
    await prisma.instructorProgramSlot.create({
      data: {
        instructorId: instructor.id,
        dateTime: at(monday),
        program: "CLUB",
      },
    });
    const response = await request(server)
      .get(endpoint)
      .set("Cookie", cookie)
      .expect(200);
    expect(response.body.schedules).toEqual([]);
    expect(response.body.legacySlotCount).toBe(1);
    expect(
      await getProgramOccurrences(
        prisma,
        at("2027-05-01", "00:00"),
        at("2027-05-25", "00:00"),
        [instructor.id],
      ),
    ).toHaveLength(1);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: { ...rule(instructor.id), program: "CLUB" } })
      .expect(200);
    expect(
      await getProgramOccurrences(
        prisma,
        at("2027-05-01", "00:00"),
        at("2027-05-25", "00:00"),
        [instructor.id],
      ),
    ).toHaveLength(4);
  });

  it("validates weekly inputs, stale IDs and admin access", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: { ...rule(instructor.id), weekday: 7 } })
      .expect(400);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ schedule: { ...rule(instructor.id), startTime: "17:15" } })
      .expect(400);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ scheduleId: 999 })
      .expect(409);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ scheduleId: 999, schedule: rule(instructor.id) })
      .expect(400);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ originalId: 999, replacement: rule(instructor.id) })
      .expect(400);
    for (const name of ["  ", "a".repeat(201)]) {
      await request(server)
        .post(endpoint)
        .set("Cookie", cookie)
        .send({ schedule: { ...rule(instructor.id), name } })
        .expect(400);
    }
    const unauthorized = await generateAuthCookie(instructor.id, "instructor");
    expect(
      (await request(server).get(endpoint).set("Cookie", unauthorized)).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      (
        await request(server)
          .post(endpoint)
          .set("Cookie", unauthorized)
          .send({ schedule: rule(instructor.id) })
      ).status,
    ).toBeGreaterThanOrEqual(400);
  });
});
