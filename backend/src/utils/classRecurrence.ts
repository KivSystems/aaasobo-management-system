import { JAPAN_TIME_DIFF } from "./dateUtils";

const weekMs = 7 * 24 * 60 * 60 * 1000;
const jstOffsetMs = JAPAN_TIME_DIFF * 60 * 60 * 1000;

function occursInMonthWeeks(date: Date, monthWeeks: readonly number[]) {
  const local = new Date(date.getTime() + jstOffsetMs);
  return (
    monthWeeks.length === 0 ||
    monthWeeks.includes(Math.ceil(local.getUTCDate() / 7))
  );
}

export function nextClassOccurrence(
  firstWeekday: Date,
  monthWeeks: readonly number[],
) {
  let instant = firstWeekday.getTime();
  while (!occursInMonthWeeks(new Date(instant), monthWeeks)) instant += weekMs;
  return new Date(instant);
}

export function classOccurrenceDates(
  start: Date,
  end: Date,
  monthWeeks: readonly number[],
) {
  const dates: Date[] = [];
  for (
    let instant = start.getTime();
    instant < end.getTime();
    instant += weekMs
  ) {
    const date = new Date(instant);
    if (occursInMonthWeeks(date, monthWeeks)) dates.push(date);
  }
  return dates;
}

export function parseMonthWeeks(value = ""): number[] {
  return /^[1-4]\s*-\s*[1-4]$/.test(value) && value[0] !== value.at(-1)
    ? value
        .split("-")
        .map(Number)
        .sort((a, b) => a - b)
    : [];
}
