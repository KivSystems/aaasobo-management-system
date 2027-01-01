import { describe, expect, it } from "vitest";
import {
  isWeeklyClosedDate,
  NO_CLASS_EVENT_NAME,
  REBOOKABLE_NO_CLASS_EVENT_NAME,
  useWeeklyClosure,
} from "../../../../shared/utils/businessCalendar";
import {
  getEffectiveBusinessSchedules,
  getSchedulesByEventNameAndDate,
} from "../../services/scheduleService";
import { prisma } from "../setup";
import { createEvent, createSchedule } from "../testUtils";

describe("default business calendar events (JST)", () => {
  it.each([
    ["2027-01-03", true],
    ["2027-01-04", false],
    ["2028-12-31", true],
    ["2030-01-06", true],
  ])("%s Sunday rule", (dateKey, expected) => {
    expect(isWeeklyClosedDate(dateKey)).toBe(expected);
  });

  it("uses the Sunday default only when no explicit event exists", () => {
    expect(useWeeklyClosure("2027-01-03", undefined)).toBe(true);
    expect(useWeeklyClosure("2027-01-03", "Regular Class Day")).toBe(false);
    expect(useWeeklyClosure("2027-01-03", NO_CLASS_EVENT_NAME)).toBe(false);
    expect(useWeeklyClosure("2027-01-03", REBOOKABLE_NO_CLASS_EVENT_NAME)).toBe(
      false,
    );
    expect(useWeeklyClosure("2027-01-04", undefined)).toBe(false);
  });

  it("resolves explicit events first without materializing Sunday rows", async () => {
    const [regular, holiday, rebookable] = await Promise.all([
      createEvent({ name: "Regular Class Day", color: "#FFFFFF" }),
      createEvent({ name: NO_CLASS_EVENT_NAME, color: "#AABBCC" }),
      createEvent({ name: REBOOKABLE_NO_CLASS_EVENT_NAME, color: "#112233" }),
    ]);
    await createSchedule(regular.id, new Date("2030-01-13"));
    await createSchedule(rebookable.id, new Date("2030-01-20"));
    await createSchedule(holiday.id, new Date("2030-01-21"));
    const effective = await getEffectiveBusinessSchedules(
      "2030-01-06",
      "2030-01-22",
    );
    expect(
      effective.map(({ date, event }) => [
        date.toISOString().slice(0, 10),
        event.name,
        event.color,
      ]),
    ).toEqual([
      ["2030-01-06", holiday.name, holiday.color],
      ["2030-01-13", regular.name, regular.color],
      ["2030-01-20", rebookable.name, rebookable.color],
      ["2030-01-21", holiday.name, holiday.color],
    ]);
    const noClass = await getSchedulesByEventNameAndDate(
      NO_CLASS_EVENT_NAME,
      new Date("2030-01-06"),
      new Date("2030-01-22"),
    );
    expect(noClass.map(({ date }) => date.toISOString().slice(0, 10))).toEqual([
      "2030-01-06",
      "2030-01-21",
    ]);
    expect(await prisma.schedule.count()).toBe(3);
  });
});
