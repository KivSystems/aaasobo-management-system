import "../mockEmail";
import { describe, it, expect, vi } from "vitest";
import request from "supertest";
const { faker } = require("@faker-js/faker");
import { server } from "../../server";
import { prisma } from "../setup";
import * as mail from "../../lib/email/mail";
import { resend } from "../../lib/email/resendClient";
import {
  createAdminAuthCookie,
  createCustomer,
  createChild,
  createPlan,
  createSubscription,
  createInstructor,
  createClass,
  createVerificationToken,
  createClassAttendance,
  generateTestCustomer,
  generateAuthCookie,
} from "../testUtils";

describe("POST /customers/check-email-conflicts", () => {
  it("succeed for available email", async () => {
    const availableEmail = faker.internet.email().toLowerCase();

    await request(server)
      .post(`/customers/check-email-conflicts`)
      .send({ email: availableEmail })
      .expect(200);
  });

  it("return 409 when email is already in use", async () => {
    const existing = await createCustomer();

    await request(server)
      .post(`/customers/check-email-conflicts`)
      .send({ email: existing.email })
      .expect(409);
  });
});

describe("POST /customers/register", () => {
  it("succeed with valid data", async () => {
    const customerEmail = faker.internet.email().toLowerCase();
    const requestBody = {
      customerData: {
        name: faker.person.fullName(),
        email: customerEmail,
        password: faker.internet.password(),
        prefecture: faker.location.state(),
      },
      childData: {
        name: faker.person.fullName(),
        birthdate: faker.date.past({ years: 10 }).toISOString().split("T")[0],
        personalInfo: faker.lorem.sentence(),
      },
    };

    await request(server)
      .post(`/customers/register`)
      .send(requestBody)
      .expect(201);

    // Verify customer was created
    const customer = await prisma.customer.findUnique({
      where: { email: customerEmail },
    });
    expect(customer).toBeTruthy();
    expect(customer?.name).toBe(requestBody.customerData.name);
    expect(customer?.emailVerified).toBeNull();

    // Verify child was created
    const child = await prisma.child.findFirst({
      where: { customerId: customer!.id },
    });
    expect(child).toBeTruthy();
    expect(child?.name).toBe(requestBody.childData.name);

    // Verify free trial class was created
    const freeTrialClass = await prisma.class.findFirst({
      where: { customerId: customer!.id, isFreeTrial: true },
    });
    expect(freeTrialClass).toBeTruthy();

    // Verify verification token was created
    const verificationToken = await prisma.verificationToken.findFirst({
      where: { email: customerEmail },
    });
    expect(verificationToken).toBeTruthy();
  });

  it("verifies and authenticates a development registration using the emailed token", async () => {
    const actualMail = await vi.importActual<typeof mail>(
      "../../lib/email/mail",
    );
    vi.mocked(mail.sendVerificationEmail).mockImplementationOnce(
      actualMail.sendVerificationEmail,
    );
    const customerData = {
      name: "Development Registration",
      email: faker.internet.email().toLowerCase(),
      password: faker.internet.password(),
      prefecture: "Tokyo",
    };
    await request(server)
      .post("/customers/register")
      .send({
        customerData,
        childData: {
          name: "Test Child",
          birthdate: "2018-01-01",
          personalInfo: "Registration test",
        },
      })
      .expect(201);

    const payload = vi.mocked(resend.emails.send).mock.calls.at(-1)![0];
    expect(payload.to).toBe("delivered@resend.dev");
    const token = payload.html!.match(/new-verification\/([^"<>\s]+)/)?.[1];
    expect(token).toBeTruthy();
    await request(server)
      .patch("/customers/verify-email")
      .send({ token })
      .expect(200);
    await request(server)
      .post("/users/authenticate")
      .send({
        email: customerData.email,
        password: customerData.password,
        userType: "customer",
      })
      .expect(200);
    const customer = await prisma.customer.findUnique({
      where: { email: customerData.email },
    });
    expect(customer?.emailVerified).toBeTruthy();
  });

  it.each([true, false])(
    "rejects duplicate registration with email verified=%s",
    async (verified) => {
      const customer = await createCustomer({
        ...generateTestCustomer(),
        emailVerified: verified ? new Date() : null,
      });
      vi.mocked(mail.sendVerificationEmail).mockClear();
      await request(server)
        .post("/customers/register")
        .send({
          customerData: {
            name: "Duplicate Account",
            email: customer.email,
            password: "NewPassword123!",
            prefecture: "Tokyo",
          },
          childData: {
            name: "Test Child",
            birthdate: "2018-01-01",
            personalInfo: "Registration test",
          },
        })
        .expect(409);
      expect(mail.sendVerificationEmail).not.toHaveBeenCalled();
      expect(
        await prisma.child.count({ where: { customerId: customer.id } }),
      ).toBe(0);
    },
  );

  it("rolls back a new registration if verification email delivery fails", async () => {
    const customerData = generateTestCustomer();
    vi.mocked(mail.sendVerificationEmail).mockResolvedValueOnce({
      success: false,
    });
    await request(server)
      .post("/customers/register")
      .send({
        customerData: {
          name: customerData.name,
          email: customerData.email,
          password: customerData.password,
          prefecture: customerData.prefecture,
        },
        childData: {
          name: "Test Child",
          birthdate: "2018-01-01",
          personalInfo: "Registration test",
        },
      })
      .expect(503);
    expect(
      await prisma.customer.findUnique({
        where: { email: customerData.email },
      }),
    ).toBeNull();
    expect(
      await prisma.verificationToken.count({
        where: { email: customerData.email },
      }),
    ).toBe(0);
  });

  it("fail for missing customerData fields", async () => {
    const requestBody = {
      customerData: {
        name: faker.person.fullName(),
        // Missing email, password, prefecture
      },
      childData: {
        name: faker.person.fullName(),
        birthdate: faker.date.past({ years: 10 }).toISOString().split("T")[0],
        personalInfo: faker.lorem.sentence(),
      },
    };

    await request(server)
      .post(`/customers/register`)
      .send(requestBody)
      .expect(400);
  });
});

describe("PATCH /customers/verify-email", () => {
  it("succeed with valid token", async () => {
    const customerData = generateTestCustomer();
    customerData.emailVerified = null;
    const customer = await createCustomer(customerData);

    const verificationToken = await createVerificationToken(
      customer.email,
      1, // expires in 1 hour
    );

    await request(server)
      .patch(`/customers/verify-email`)
      .send({ token: verificationToken.token })
      .expect(200);

    // Verify email was marked as verified
    const updatedCustomer = await prisma.customer.findUnique({
      where: { id: customer.id },
    });
    expect(updatedCustomer?.emailVerified).toBeTruthy();
  });

  it("fail for missing token", async () => {
    await request(server).patch(`/customers/verify-email`).send({}).expect(400);
  });

  it("fail for invalid token", async () => {
    await request(server)
      .patch(`/customers/verify-email`)
      .send({ token: "invalid-token" })
      .expect(404);
  });
});

// Reordered to match routeConfigs order in customersRouter.ts
describe("PATCH /customers/:id", () => {
  it("succeed with valid update data", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const updateData = {
      name: faker.person.fullName(),
      email: faker.internet.email().toLowerCase(),
      prefecture: faker.location.state(),
    };

    await request(server)
      .patch(`/customers/${customer.id}`)
      .set("Cookie", authCookie)
      .send(updateData)
      .expect(200);

    // Verify customer was updated
    const updatedCustomer = await prisma.customer.findUnique({
      where: { id: customer.id },
    });
    expect(updatedCustomer?.name).toBe(updateData.name);
    expect(updatedCustomer?.email).toBe(updateData.email);
    expect(updatedCustomer?.prefecture).toBe(updateData.prefecture);
    // Email verification should be reset when email changes
    expect(updatedCustomer?.emailVerified).toBeNull();
  });

  it.each(["   ", "\t\n", "　"])(
    "rejects a whitespace-only name %j without changing the customer",
    async (name) => {
      const authCookie = await createAdminAuthCookie();
      const customer = await createCustomer();
      await request(server)
        .patch(`/customers/${customer.id}`)
        .set("Cookie", authCookie)
        .send({ name, email: customer.email, prefecture: customer.prefecture })
        .expect(400);
      const persisted = await prisma.customer.findUniqueOrThrow({
        where: { id: customer.id },
      });
      expect(persisted.name).toBe(customer.name);
    },
  );

  it("trims surrounding whitespace and retains spaces inside a valid name", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    await request(server)
      .patch(`/customers/${customer.id}`)
      .set("Cookie", authCookie)
      .send({
        name: "  Test Customer  ",
        email: customer.email,
        prefecture: customer.prefecture,
      })
      .expect(200);
    const persisted = await prisma.customer.findUniqueOrThrow({
      where: { id: customer.id },
    });
    expect(persisted.name).toBe("Test Customer");
  });

  it("fail for missing required fields", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const updateData = {
      name: faker.person.fullName(),
      // Missing email and prefecture
    };

    await request(server)
      .patch(`/customers/${customer.id}`)
      .set("Cookie", authCookie)
      .send(updateData)
      .expect(400);
  });
});

describe("GET /customers/:id/child-profiles", () => {
  it("succeed for valid customer ID", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    await createChild(customer.id);
    await createChild(customer.id);

    const response = await request(server)
      .get(`/customers/${customer.id}/child-profiles`)
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body).toHaveLength(2);
  });

  it("returns imported child profiles without a birthdate or personal information", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const child = await prisma.child.create({
      data: {
        customerId: customer.id,
        name: faker.person.fullName(),
        birthdate: null,
        personalInfo: null,
      },
    });

    const response = await request(server)
      .get(`/customers/${customer.id}/child-profiles`)
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body).toEqual([
      expect.objectContaining({
        id: child.id,
        birthdate: null,
        personalInfo: null,
      }),
    ]);
  });
});

describe("GET /customers/:id/classes", () => {
  it("succeed for valid customer ID", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const child = await createChild(customer.id);
    const instructor = await createInstructor();

    const classInstance = await createClass(
      customer.id,
      instructor.id,
      new Date(),
    );

    // Create class attendance
    await createClassAttendance(classInstance.id, child.id);

    const response = await request(server)
      .get(`/customers/${customer.id}/classes`)
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body).toHaveLength(1);
  });
});

describe("GET /customers/:id/customer", () => {
  it("succeed for valid customer ID", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();

    const response = await request(server)
      .get(`/customers/${customer.id}/customer`)
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body.id).toBe(customer.id);
    expect(response.body.email).toBe(customer.email);
    expect(response.body.name).toBe(customer.name);
  });

  it("fail for invalid customer ID parameter", async () => {
    const authCookie = await createAdminAuthCookie();
    await request(server)
      .get(`/customers/abc/customer`)
      .set("Cookie", authCookie)
      .expect(400);
  });
});

describe("PATCH /customers/:id/free-trial/decline", () => {
  it("succeed with valid classCode", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const classCode = faker.string.alphanumeric(8).toUpperCase();

    await prisma.class.create({
      data: {
        customerId: customer.id,
        status: "pending",
        isFreeTrial: true,
        classCode,
        updatedAt: new Date(),
      },
    });

    await request(server)
      .patch(`/customers/${customer.id}/free-trial/decline`)
      .set("Cookie", authCookie)
      .send({ classCode })
      .expect(200);

    // Verify class status was updated
    const updatedClass = await prisma.class.findFirst({
      where: { classCode, customerId: customer.id },
    });
    expect(updatedClass?.status).toBe("declined");
  });

  it("fail for missing classCode", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();

    await request(server)
      .patch(`/customers/${customer.id}/free-trial/decline`)
      .set("Cookie", authCookie)
      .send({})
      .expect(404);
  });
});

describe("GET /customers/:id/rebookable-classes", () => {
  it("returns only eligible regular and trial credits in deadline order, with distinct cutoffs and customer scope", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    try {
      const customer = await createCustomer();
      const other = await createCustomer();
      const make = (
        hours: number,
        isFreeTrial: boolean,
        status:
          | "pending"
          | "canceledByCustomer"
          | "canceledByAdmin"
          | "booked"
          | "reservedMonthly",
        customerId = customer.id,
      ) =>
        createClass(customerId, undefined, undefined, {
          status,
          isFreeTrial,
          rebookableUntil: new Date(Date.now() + hours * 3600000),
        });
      const regularLater = await make(10, false, "canceledByCustomer");
      const trial = await make(72, true, "pending");
      const regularBoundary = await make(3, false, "canceledByAdmin");
      await make(2.99, false, "canceledByAdmin");
      await make(71.99, true, "pending");
      await make(96, false, "booked");
      await make(96, false, "reservedMonthly");
      await make(100, false, "canceledByAdmin", other.id);
      const endpoint = `/customers/${customer.id}/rebookable-classes`;
      const response = await request(server)
        .get(endpoint)
        .set("Cookie", await generateAuthCookie(customer.id, "customer"))
        .expect(200);
      expect(
        response.body.map(
          ({ id, isFreeTrial }: { id: number; isFreeTrial: boolean }) => ({
            id,
            isFreeTrial,
          }),
        ),
      ).toEqual([
        { id: regularBoundary.id, isFreeTrial: false },
        { id: regularLater.id, isFreeTrial: false },
        { id: trial.id, isFreeTrial: true },
      ]);
      const adminResponse = await request(server)
        .get(endpoint)
        .set("Cookie", await createAdminAuthCookie())
        .expect(200);
      expect(adminResponse.body).toEqual(response.body);
      const summaryPath = `/customers/${customer.id}/booking-summary`;
      const summary = await request(server)
        .get(summaryPath)
        .set("Cookie", await generateAuthCookie(customer.id, "customer"))
        .expect(200);
      expect(summary.body).toEqual({
        rebookableCount: response.body.length,
        hasMonthlySelection: false,
        hasChildProfile: false,
      });
      await request(server)
        .get(summaryPath)
        .set("Cookie", await generateAuthCookie(other.id, "customer"))
        .expect(403);
      await request(server).get(summaryPath).expect(401);

      await request(server)
        .get(endpoint)
        .set("Cookie", await generateAuthCookie(other.id, "customer"))
        .expect(403);
      await request(server).get(endpoint).expect(401);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("PATCH /customers/:id/seen-welcome", () => {
  it("succeed to mark welcome as seen", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();

    await request(server)
      .patch(`/customers/${customer.id}/seen-welcome`)
      .set("Cookie", authCookie)
      .expect(200);

    // Verify hasSeenWelcome was set to true
    const updatedCustomer = await prisma.customer.findUnique({
      where: { id: customer.id },
    });
    expect(updatedCustomer?.hasSeenWelcome).toBe(true);
  });
});

describe("POST /customers/:id/subscription", () => {
  it("succeed with valid data", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const plan = await createPlan();
    const subscriptionData = {
      planId: plan.id,
      startAt: faker.date.future().toISOString(),
      selectType: faker.internet.url(),
    };

    await request(server)
      .post(`/customers/${customer.id}/subscription`)
      .set("Cookie", authCookie)
      .send(subscriptionData)
      .expect(200);

    // Verify subscription was created
    const subscription = await prisma.subscription.findFirst({
      where: { customerId: customer.id, planId: plan.id },
    });
    expect(subscription).toBeTruthy();
    expect(
      await prisma.recurringClass.count({
        where: { subscriptionId: subscription!.id },
      }),
    ).toBe(0);
  });

  it("fail for invalid planId type", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const subscriptionData = {
      planId: "invalid",
      startAt: faker.date.future().toISOString(),
      selectType: faker.internet.url(),
    };

    await request(server)
      .post(`/customers/${customer.id}/subscription`)
      .set("Cookie", authCookie)
      .send(subscriptionData)
      .expect(400);
  });

  it("fail for missing required fields", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();

    await request(server)
      .post(`/customers/${customer.id}/subscription`)
      .set("Cookie", authCookie)
      .send({})
      .expect(400);
  });
});

describe("GET /customers/:id/subscriptions", () => {
  it("succeed for valid customer ID", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const plan = await createPlan();
    await createSubscription(plan.id, customer.id);

    const response = await request(server)
      .get(`/customers/${customer.id}/subscriptions`)
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body.subscriptions).toHaveLength(1);
    expect(response.body.subscriptions[0].planId).toBe(plan.id);
  });

  it("fail for invalid customer ID", async () => {
    const authCookie = await createAdminAuthCookie();
    await request(server)
      .get(`/customers/invalid/subscriptions`)
      .set("Cookie", authCookie)
      .expect(400);
  });
});

describe("GET /customers/:id/upcoming-classes", () => {
  it("succeed for valid customer ID with upcoming classes", async () => {
    const authCookie = await createAdminAuthCookie();
    const customer = await createCustomer();
    const child = await createChild(customer.id);
    const instructor = await createInstructor();

    const futureDate = new Date(Date.now() + 86400000); // 1 day from now
    const upcomingClass = await createClass(
      customer.id,
      instructor.id,
      futureDate,
    );

    const other = await createCustomer();
    await createClass(
      other.id,
      instructor.id,
      new Date(futureDate.getTime() + 3600000),
    );
    await createClass(
      customer.id,
      instructor.id,
      new Date(Date.now() - 86400000),
    );
    await createClass(
      customer.id,
      instructor.id,
      new Date(futureDate.getTime() + 7200000),
      {
        status: "reservedMonthly",
      },
    );
    await createClass(
      customer.id,
      instructor.id,
      new Date(futureDate.getTime() + 10800000),
      {
        status: "canceledByCustomer",
      },
    );
    // Create class attendance
    await createClassAttendance(upcomingClass.id, child.id);

    const response = await request(server)
      .get(`/customers/${customer.id}/upcoming-classes`)
      .set("Cookie", authCookie)
      .expect(200);

    expect(response.body.map((item: { id: number }) => item.id)).toEqual([
      upcomingClass.id,
    ]);
  });
});
