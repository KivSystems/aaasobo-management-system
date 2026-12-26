import { randomUUID } from "node:crypto";
import request from "supertest";
import { describe, it, expect } from "vitest";
import { server } from "../../../server";
import { prisma } from "../../setup";
import {
  createAdminAuthCookie,
  createChild,
  createCustomer,
  createInstructor,
  createInstructorSchedule,
  createInstructorSlot,
  generateAuthCookie,
} from "../../testUtils";

const endpoint = "/admins/spreadsheet-class-changes";

async function fixture() {
  const customer = await createCustomer();
  const child = await createChild(customer.id);
  const instructor = await createInstructor();
  const date = new Date(Date.now() + 7 * 86400000);
  const source = await prisma.class.create({
    data: {
      customerId: customer.id,
      instructorId: instructor.id,
      dateTime: date,
      status: "booked",
      updatedAt: new Date(),
      rebookableUntil: new Date(Date.now() + 30 * 86400000),
      classCode: randomUUID(),
      classAttendance: { create: { childrenId: child.id } },
    },
  });
  return { source, child, instructor, date, customer };
}

describe("spreadsheet class changes", () => {
  it("requires authentication", async () => {
    await request(server).post(endpoint).send({}).expect(401);
  });

  it("applies a cancellation once and rejects an out-of-date preview", async () => {
    const cookie = await createAdminAuthCookie();
    const { source, child } = await fixture();
    const input = {
      type: "cancel",
      requestId: randomUUID(),
      classId: source.id,
      version: source.updatedAt.toISOString(),
    };
    const post = (body: unknown) =>
      request(server)
        .post(endpoint)
        .set("Cookie", cookie)
        .send(body as object);
    const first = await post(input).expect(200);
    const retry = await post(input).expect(200);
    expect(retry.body).toEqual(first.body);
    await post({ ...input, requestId: randomUUID() }).expect(409);
    expect(await prisma.spreadsheetClassChange.count()).toBe(1);
    expect(await prisma.classChangeHistory.count()).toBe(0);
    const updated = await prisma.class.findUniqueOrThrow({
      where: { id: source.id },
    });
    expect(updated.status).toBe("canceledByCustomer");
    expect(updated.rebookableUntil).toEqual(source.rebookableUntil);
    expect(updated.canceledChildIds).toEqual([child.id]);
  });

  it("keeps the source booking when a combined cancellation and makeup cannot be saved", async () => {
    const cookie = await createAdminAuthCookie();
    const { source, child, instructor, date } = await fixture();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        type: "cancelAndRebook",
        requestId: randomUUID(),
        classId: source.id,
        version: source.updatedAt.toISOString(),
        childIds: [child.id],
        instructorId: instructor.id,
        dateTime: new Date(date.getTime() + 86400000).toISOString(),
      })
      .expect(409);
    const unchanged = await prisma.class.findUniqueOrThrow({
      where: { id: source.id },
      include: { classAttendance: true },
    });
    expect(unchanged.status).toBe("booked");
    expect(unchanged.classAttendance).toHaveLength(1);
    expect(await prisma.spreadsheetClassChange.count()).toBe(0);
  });
  it("searches from a child name, lists saved attendees for the canceled class and restores draft class details", async () => {
    const cookie = await createAdminAuthCookie();
    const { source, child, customer } = await fixture();
    const found = await request(server)
      .get(endpoint)
      .set("Cookie", cookie)
      .query({ q: child.name })
      .expect(200);
    expect(found.body.customers).toEqual([
      expect.objectContaining({ id: customer.id }),
    ]);
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        type: "cancel",
        requestId: randomUUID(),
        classId: source.id,
        version: source.updatedAt.toISOString(),
      })
      .expect(200);
    for (const scope of [{ customerId: customer.id }, { classes: source.id }]) {
      const options = await request(server)
        .get(endpoint)
        .query(scope)
        .set("Cookie", cookie)
        .expect(200);
      expect(options.body.classes).toEqual([
        expect.objectContaining({
          id: source.id,
          attendeeIds: [child.id],
          status: "canceledByCustomer",
        }),
      ]);
    }
    const customerCookie = await generateAuthCookie(customer.id, "customer");
    await request(server)
      .get(endpoint)
      .query({ customerId: customer.id })
      .set("Cookie", customerCookie)
      .expect(403);
  });

  it("rebooks a canceled class and reports successful and conflicting batch rows independently", async () => {
    const cookie = await createAdminAuthCookie();
    const first = await fixture();
    const second = await fixture();
    const third = await fixture();
    const destination = new Date(Date.now() + 8 * 86400000);
    destination.setUTCHours(7, 0, 0, 0);
    const schedule = await createInstructorSchedule(first.instructor.id, {
      effectiveFrom: new Date("2025-01-01"),
      effectiveTo: null,
      timezone: "Asia/Tokyo",
    });
    await createInstructorSlot(
      schedule.id,
      destination.getUTCDay(),
      new Date("1970-01-01T16:00:00Z"),
    );
    const source = await prisma.class.update({
      where: { id: first.source.id },
      data: { status: "canceledByCustomer", canceledAt: new Date() },
    });
    const from = (row: typeof source) => ({
      requestId: randomUUID(),
      classId: row.id,
      version: row.updatedAt.toISOString(),
    });
    const rebook = {
      ...from(source),
      type: "rebook",
      dateTime: destination.toISOString(),
      instructorId: first.instructor.id,
      childIds: [first.child.id],
    };
    const invalid = {
      ...rebook,
      ...from(second.source),
      childIds: [second.child.id],
    };
    const cancel = { ...from(third.source), type: "cancel" };
    const send = () =>
      request(server)
        .post(endpoint + "/batch")
        .set("Cookie", cookie)
        .send([rebook, invalid, cancel])
        .expect(200);
    for (let retry = 0; retry < 2; retry++) {
      const { body } = await send();
      expect(
        body.results.map((row: { applied: boolean }) => row.applied),
      ).toEqual([true, false, true]);
    }
    expect(await prisma.spreadsheetClassChange.count()).toBe(2);
    expect(
      await prisma.class.count({
        where: {
          dateTime: destination,
          customerId: first.customer.id,
          status: "rebooked",
        },
      }),
    ).toBe(1);
    expect(
      (
        await prisma.class.findUniqueOrThrow({
          where: { id: second.source.id },
        })
      ).status,
    ).toBe("booked");
  });
});
