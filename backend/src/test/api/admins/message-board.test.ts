import { describe, it, expect } from "vitest";
import request from "supertest";
import { server } from "../../../server";
import {
  createAdmin,
  createCustomer,
  createInstructor,
  generateAuthCookie,
} from "../../testUtils";
import { prisma } from "../../setup";
import { MessageTarget } from "../../../types";

describe("GET /admins/message-board", () => {
  it("returns posts in descending createdAt order", async () => {
    const admin = await createAdmin();
    const authCookie = await generateAuthCookie(admin.id, "admin");

    const first = await prisma.messageBoardPost.create({
      data: {
        target: MessageTarget.customer,
        body: "First message",
      },
    });

    const second = await prisma.messageBoardPost.create({
      data: {
        target: MessageTarget.both,
        body: "Second message",
      },
    });

    const response = await request(server)
      .get("/admins/message-board")
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body).toEqual({
      data: [
        {
          id: second.id,
          target: MessageTarget.both,
          body: "Second message",
          createdAt: second.createdAt.toISOString(),
        },
        {
          id: first.id,
          target: MessageTarget.customer,
          body: "First message",
          createdAt: first.createdAt.toISOString(),
        },
      ],
    });
  });

  it("returns only posts addressed to each role and excludes expired posts", async () => {
    const admin = await createAdmin();
    const customer = await createCustomer();
    const instructor = await createInstructor();
    const adminCookie = await generateAuthCookie(admin.id, "admin");
    const customerCookie = await generateAuthCookie(customer.id, "customer");
    const instructorCookie = await generateAuthCookie(
      instructor.id,
      "instructor",
    );

    const customerPost = await prisma.messageBoardPost.create({
      data: { target: MessageTarget.customer, body: "Customer message" },
    });
    const instructorPost = await prisma.messageBoardPost.create({
      data: { target: MessageTarget.instructor, body: "Instructor message" },
    });
    const bothPost = await prisma.messageBoardPost.create({
      data: { target: MessageTarget.both, body: "Shared message" },
    });
    await prisma.messageBoardPost.create({
      data: {
        target: MessageTarget.both,
        body: "Expired message",
        createdAt: new Date(Date.now() - 120 * 24 * 60 * 60 * 1000),
      },
    });

    for (const [cookie, expected] of [
      [adminCookie, [customerPost.id, instructorPost.id, bothPost.id]],
      [customerCookie, [customerPost.id, bothPost.id]],
      [instructorCookie, [instructorPost.id, bothPost.id]],
    ] as const) {
      const response = await request(server)
        .get("/admins/message-board")
        .set("Cookie", cookie)
        .expect(200);
      expect(
        response.body.data.map((post: { id: number }) => post.id).sort(),
      ).toEqual([...expected].sort());
    }
  });

  it("fails for unauthenticated request", async () => {
    await request(server).get("/admins/message-board").expect(401);
  });
});

describe("POST /admins/message-board", () => {
  it("creates a message post for authenticated admin", async () => {
    const admin = await createAdmin();
    const authCookie = await generateAuthCookie(admin.id, "admin");

    const response = await request(server)
      .post("/admins/message-board")
      .set("Cookie", authCookie)
      .send({
        target: MessageTarget.customer,
        body: "  Important message for customers  ",
      })
      .expect(201);

    expect(response.body.message).toBe("Message posted successfully");
    expect(response.body.data.target).toBe(MessageTarget.customer);
    expect(response.body.data.body).toBe("Important message for customers");

    const createdPost = await prisma.messageBoardPost.findUnique({
      where: { id: response.body.data.id },
    });

    expect(createdPost).toBeTruthy();
    expect(createdPost?.body).toBe("Important message for customers");
    expect(createdPost?.target).toBe(MessageTarget.customer);
  });

  it("fails for non-admin users", async () => {
    const customer = await createCustomer();
    const authCookie = await generateAuthCookie(customer.id, "customer");

    await request(server)
      .post("/admins/message-board")
      .set("Cookie", authCookie)
      .send({
        target: MessageTarget.both,
        body: "Cannot post",
      })
      .expect(403);
  });

  it("fails with invalid request body", async () => {
    const admin = await createAdmin();
    const authCookie = await generateAuthCookie(admin.id, "admin");

    await request(server)
      .post("/admins/message-board")
      .set("Cookie", authCookie)
      .send({
        target: "invalid-target",
        body: "Message",
      })
      .expect(400);

    await request(server)
      .post("/admins/message-board")
      .set("Cookie", authCookie)
      .send({
        target: MessageTarget.both,
        body: "   ",
      })
      .expect(400);
  });
});
