import { describe, expect, it } from "vitest";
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
  generateAuthCookie,
} from "../../testUtils";
import type { ProgramSchedule } from "../../../../../shared/schemas/programSlots";

const endpoint = "/admins/program-slots";
const DAY_MS = 24 * 60 * 60 * 1000;
const futureDate = (days: number) =>
  new Date(Date.now() + days * DAY_MS + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
const at = (day: string, time = "17:00") => new Date(`${day}T${time}:00+09:00`);

function schedule(instructorId: number): ProgramSchedule {
  return {
    instructorId,
    program: "ALA",
    firstDate: futureDate(7),
    lastDate: futureDate(21),
    startTime: "17:00",
  };
}

async function getSlots(cookie: string) {
  const response = await request(server)
    .get(endpoint)
    .set("Cookie", cookie)
    .expect(200);
  return response.body.slots;
}

describe("admin program slot management", () => {
  it("registers weekly slots, lists imported slots, edits a series and deletes a single occurrence", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const other = await createInstructor();
    const replacement = schedule(instructor.id);
    const importedSlot = await prisma.instructorProgramSlot.create({
      data: {
        instructorId: instructor.id,
        program: "CLUB",
        dateTime: at(futureDate(9), "18:30"),
      },
    });

    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        replacement,
      })
      .expect(200, { removed: 0, created: 3 });
    const rows = await getSlots(cookie);
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(
      expect.objectContaining({
        instructorId: instructor.id,
        program: "CLUB",
        dateTime: importedSlot.dateTime.toISOString(),
      }),
    );
    const originals = rows.filter(
      (row: { program: string }) => row.program === "ALA",
    );
    expect(originals.map((s: { dateTime: string }) => s.dateTime)).toEqual(
      [futureDate(7), futureDate(14), futureDate(21)].map((date) =>
        at(date).toISOString(),
      ),
    );
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        originals,
        replacement: {
          ...replacement,
          instructorId: other.id,
          program: "CLUB",
          startTime: "19:00",
        },
      })
      .expect(200, { removed: 3, created: 3 });
    const after = await getSlots(cookie);
    expect(
      after.filter(
        (s: { instructorId: number }) => s.instructorId === other.id,
      ),
    ).toHaveLength(3);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        originals: [
          after.find(
            (s: { instructorId: number }) => s.instructorId === other.id,
          ),
        ],
      })
      .expect(200, { removed: 1, created: 0 });
    expect(await getSlots(cookie)).toHaveLength(3);
    expect(
      await prisma.instructorProgramSlot.findUnique({
        where: {
          instructorId_dateTime: {
            instructorId: instructor.id,
            dateTime: importedSlot.dateTime,
          },
        },
      }),
    ).not.toBeNull();
    // Imported and manually registered slots are intentionally indistinguishable.
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        originals: [
          { ...importedSlot, dateTime: importedSlot.dateTime.toISOString() },
        ],
        replacement: {
          instructorId: instructor.id,
          program: "ALA",
          firstDate: futureDate(9),
          lastDate: futureDate(9),
          startTime: "18:30",
        },
      })
      .expect(200, { removed: 1, created: 1 });
    expect(
      await prisma.instructorProgramSlot.findUnique({
        where: {
          instructorId_dateTime: {
            instructorId: instructor.id,
            dateTime: importedSlot.dateTime,
          },
        },
      }),
    ).toMatchObject({ program: "ALA" });
  });

  it("atomically rejects a conflicting occurrence without erasing existing slots", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const customer = await createCustomer();
    const original = await prisma.instructorProgramSlot.create({
      data: {
        instructorId: instructor.id,
        program: "ALA",
        dateTime: at(futureDate(7), "18:00"),
      },
    });
    await createClass(customer.id, instructor.id, at(futureDate(14)), {
      status: "reservedMonthly",
    });
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        originals: [{ ...original, dateTime: original.dateTime.toISOString() }],
        replacement: schedule(instructor.id),
      })
      .expect(409);
    expect(await prisma.instructorProgramSlot.findMany()).toEqual([original]);
  });

  it("rejects absence, overlapping program, and a future regular class not yet generated", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const replacement = schedule(instructor.id);
    const date = at(futureDate(14));
    await createInstructorAbsence(instructor.id, date);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ replacement })
      .expect(409);
    await prisma.instructorAbsence.deleteMany();
    await prisma.instructorProgramSlot.create({
      data: { instructorId: instructor.id, program: "CLUB", dateTime: date },
    });
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ replacement })
      .expect(409);
    await prisma.instructorProgramSlot.deleteMany();
    await prisma.recurringClass.create({
      data: { instructorId: instructor.id, startAt: date },
    });
    const response = await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({ replacement })
      .expect(409);
    expect(response.body.message).toContain("レギュラークラス");
    expect(await prisma.instructorProgramSlot.count()).toBe(0);
  });

  it("blocks recurring registration starting before a later program beyond the normal generated horizon", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const customer = await createCustomer();
    const plan = await createPlan();
    const subscription = await createSubscription(plan.id, customer.id, {
      startAt: new Date("2025-01-01"),
      endAt: null,
    });
    const child = await createChild(customer.id);
    const firstDate = futureDate(7);
    const future = at(futureDate(7 + 7 * 25));
    const first = at(firstDate);
    const weeklySchedule = await createInstructorSchedule(instructor.id, {
      effectiveFrom: new Date("2025-01-01"),
      effectiveTo: null,
      timezone: "Asia/Tokyo",
    });
    const weekday = new Date(firstDate).getUTCDay();
    await createInstructorSlot(
      weeklySchedule.id,
      weekday,
      new Date("1970-01-01T17:00:00Z"),
    );
    await prisma.instructorProgramSlot.create({
      data: { instructorId: instructor.id, dateTime: future, program: "CLUB" },
    });
    await request(server)
      .post("/recurring-classes")
      .set("Cookie", cookie)
      .send({
        instructorId: instructor.id,
        weekday,
        startTime: "17:00",
        customerId: customer.id,
        childrenIds: [child.id],
        subscriptionId: subscription.id,
        startDate: firstDate,
        timezone: "Asia/Tokyo",
      })
      .expect(400);
    expect(await prisma.recurringClass.count()).toBe(0);
    expect(await prisma.instructorProgramSlot.findMany()).toHaveLength(1);
    expect(first.getTime()).toBeLessThan(future.getTime());
  });

  it("rejects malformed date ranges, past slots and stale originals", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const replacement = schedule(instructor.id);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        replacement: { ...replacement, lastDate: futureDate(8) },
      })
      .expect(400);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        replacement: {
          ...replacement,
          firstDate: futureDate(-8),
          lastDate: futureDate(-8),
        },
      })
      .expect(400);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        originals: [
          {
            instructorId: instructor.id,
            dateTime: at(futureDate(7)).toISOString(),
            program: "ALA",
          },
        ],
      })
      .expect(409);
  });

  it("only allows authenticated admins to view and change", async () => {
    const instructor = await createInstructor();
    const cookie = await generateAuthCookie(instructor.id, "instructor");
    expect(
      (await request(server).get(endpoint).set("Cookie", cookie)).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      (
        await request(server)
          .post(endpoint)
          .set("Cookie", cookie)
          .send({ replacement: schedule(instructor.id) })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    expect(await prisma.instructorProgramSlot.count()).toBe(0);
  });

  it("serializes concurrent attempts to book the same program slot", async () => {
    const cookie = await createAdminAuthCookie();
    const instructor = await createInstructor();
    const replacement = schedule(instructor.id);
    const statuses = (
      await Promise.all([
        request(server)
          .post(endpoint)
          .set("Cookie", cookie)
          .send({ replacement }),
        request(server)
          .post(endpoint)
          .set("Cookie", cookie)
          .send({ replacement: { ...replacement, program: "CLUB" } }),
      ])
    )
      .map((response) => response.status)
      .sort();
    expect(statuses).toEqual([200, 409]);
    expect(await prisma.instructorProgramSlot.count()).toBe(3);
  });
});
