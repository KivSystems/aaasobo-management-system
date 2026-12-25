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
  return { source, child, instructor, date };
}

describe("spreadsheet class changes", () => {
  it("requires authentication", async () => {
    await request(server).post(endpoint).send({}).expect(401);
  });

  it("applies a cancellation once and rejects an out-of-date preview", async () => {
    const cookie = await createAdminAuthCookie();
    const { source } = await fixture();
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
  });

  it("keeps the source booking when a combined cancellation and makeup cannot be saved", async () => {
    const cookie = await createAdminAuthCookie();
    const { source, child, instructor, date } = await fixture();
    await request(server)
      .post(endpoint)
      .set("Cookie", cookie)
      .send({
        type: "rebook",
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
});
