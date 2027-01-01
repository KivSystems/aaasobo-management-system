import { describe, expect, it } from "vitest";
import {
  isWeeklyClosedDate,
  NO_CLASS_EVENT_NAME,
  REBOOKABLE_NO_CLASS_EVENT_NAME,
  useWeeklyClosure,
} from "../../../../shared/utils/businessCalendar";
import { isWeeklyClosedInstant } from "../../utils/dateUtils";

describe("fixed weekly closure (JST)", () => {
  it.each([
    ["2027-01-03", true],
    ["2027-01-04", false],
    ["2028-12-31", true],
    ["2030-01-06", true],
  ])("%s closure rule", (dateKey, expected) => {
    expect(isWeeklyClosedDate(dateKey)).toBe(expected);
  });

  it.each([
    ["2027-01-02T14:59:59Z", false],
    ["2027-01-02T15:00:00Z", true],
    ["2027-01-03T14:59:59Z", true],
    ["2027-01-03T15:00:00Z", false],
  ])("checks actual JST day at %s", (instant, expected) => {
    expect(isWeeklyClosedInstant(new Date(instant))).toBe(expected);
  });

  it("retains explicit closure classifications but not a Sunday regular-day override", () => {
    expect(useWeeklyClosure("2027-01-03", undefined)).toBe(true);
    expect(useWeeklyClosure("2027-01-03", "Regular Class Day")).toBe(true);
    expect(useWeeklyClosure("2027-01-03", NO_CLASS_EVENT_NAME)).toBe(false);
    expect(useWeeklyClosure("2027-01-03", REBOOKABLE_NO_CLASS_EVENT_NAME)).toBe(
      false,
    );
    expect(useWeeklyClosure("2027-01-04", undefined)).toBe(false);
  });
});
