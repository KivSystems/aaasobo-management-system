// Business calendar dates are JST civil dates (YYYY-MM-DD), not UTC instants.
export const NO_CLASS_EVENT_NAME = "お休み / No Class";
export const REBOOKABLE_NO_CLASS_EVENT_NAME =
  "お休み振替対象日 / No Class (Rebookable)";
export const NO_CLASS_EVENT_COLOR = "#FAD7CD";

export function isWeeklyClosedWeekday(weekday: number): boolean {
  return weekday === 0;
}

export function isWeeklyClosedDate(dateKey: string): boolean {
  return isWeeklyClosedWeekday(
    new Date(`${dateKey}T00:00:00.000Z`).getUTCDay(),
  );
}

export function isClosureEvent(name: string | undefined): boolean {
  return (
    name === NO_CLASS_EVENT_NAME || name === REBOOKABLE_NO_CLASS_EVENT_NAME
  );
}

// Explicit closure classifications retain their color; a regular/theme event
// cannot reopen a fixed weekly closure.
export function useWeeklyClosure(
  dateKey: string,
  eventName: string | undefined,
): boolean {
  return isWeeklyClosedDate(dateKey) && !isClosureEvent(eventName);
}
