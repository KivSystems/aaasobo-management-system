import {
  NO_CLASS_EVENT_NAME,
  NO_CLASS_EVENT_COLOR,
  useWeeklyClosure,
} from "../../../shared/utils/businessCalendar";
import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma/prismaClient";
import { MONTHS_TO_DELETE_BUSINESS_CALENDAR } from "../utils/commonUtils";

// Fetch all schedules
export const getAllSchedules = async () => {
  try {
    return await prisma.schedule.findMany({
      orderBy: {
        date: "asc",
      },
      include: {
        event: true,
      },
    });
  } catch (error) {
    console.error("Database Error:", error);
    throw new Error("Failed to fetch schedules.");
  }
};

// Register selected schedules
export const registerSchedules = async (
  dataList: { date: string; eventId: number }[],
  tx?: Prisma.TransactionClient,
) => {
  // If no transaction client is provided, the default Prisma client will be used
  if (!tx) {
    tx = prisma;
  }

  try {
    return await tx.schedule.createMany({
      data: dataList,
      skipDuplicates: true,
    });
  } catch (error) {
    console.error("Database Error:", error);
    throw new Error("Failed to register schedules.");
  }
};

// Update selected schedules
export const updateSchedules = async (
  startDate: string,
  endDate: string,
  eventId: number,
  tx: Prisma.TransactionClient,
) => {
  try {
    return await tx.schedule.updateMany({
      where: {
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
      data: {
        eventId: eventId,
      },
    });
  } catch (error) {
    console.error("Database Error:", error);
    throw new Error("Failed to update schedules.");
  }
};

// Delete classes older than 1 year (13 months)
export const deleteOldBusinessCalendar = async () => {
  const thresholdDate = new Date();
  thresholdDate.setMonth(
    thresholdDate.getMonth() - MONTHS_TO_DELETE_BUSINESS_CALENDAR,
  );

  return await prisma.schedule.deleteMany({
    where: {
      date: {
        lt: thresholdDate,
      },
    },
  });
};

export const getSchedulesByEventNameAndDate = async (
  eventName: string,
  start: Date,
  end: Date,
  tx: Prisma.TransactionClient = prisma,
) => {
  try {
    if (eventName === NO_CLASS_EVENT_NAME) {
      const schedules = await getEffectiveBusinessSchedules(
        start.toISOString().slice(0, 10),
        end.toISOString().slice(0, 10),
        tx,
      );
      return schedules.filter((schedule) => schedule.event.name === eventName);
    }
    return await tx.schedule.findMany({
      where: {
        event: {
          name: eventName,
        },
        date: {
          gte: start,
          lt: end,
        },
      },
      orderBy: {
        date: "asc",
      },
      include: {
        event: true,
      },
    });
  } catch (error) {
    console.error("Database Error:", error);
    throw new Error("Failed to fetch schedules.");
  }
};

// Retrieve effective events for a JST date-only range without storing Sundays.
export async function getEffectiveBusinessSchedules(
  startDate: string,
  endDate: string,
  tx: Prisma.TransactionClient = prisma,
) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  const [stored, noClass] = await Promise.all([
    tx.schedule.findMany({
      where: { date: { gte: start, lt: end } },
      include: { event: true },
      orderBy: { date: "asc" },
    }),
    tx.event.findUnique({ where: { name: NO_CLASS_EVENT_NAME } }),
  ]);
  const byDate = new Map(
    stored.map(({ date, event }) => [
      date.toISOString().slice(0, 10),
      { date, event: { name: event.name, color: event.color } },
    ]),
  );
  for (
    let date = new Date(start);
    date < end;
    date.setUTCDate(date.getUTCDate() + 1)
  ) {
    const key = date.toISOString().slice(0, 10);
    if (useWeeklyClosure(key, byDate.get(key)?.event.name)) {
      byDate.set(key, {
        date: new Date(date),
        event: {
          name: NO_CLASS_EVENT_NAME,
          color: noClass?.color ?? NO_CLASS_EVENT_COLOR,
        },
      });
    }
  }
  return [...byDate.values()].sort(
    (a, b) => a.date.getTime() - b.date.getTime(),
  );
}
