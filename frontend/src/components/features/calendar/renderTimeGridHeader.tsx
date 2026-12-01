import type { DayHeaderContentArg } from "@fullcalendar/core";

export function renderTimeGridHeader(arg: DayHeaderContentArg) {
  if (!arg.view.type.startsWith("timeGrid")) return arg.text;

  const calendar = arg.view.calendar;
  const weekday = calendar.formatDate(arg.date, { weekday: "short" });
  const date = calendar.formatDate(arg.date, {
    month: "numeric",
    day: "numeric",
  });

  return (
    <>
      <span className="calendar-day-heading-wide">{arg.text}</span>
      <span className="calendar-day-heading-narrow">
        <span>{weekday}</span>
        <span>{date}</span>
      </span>
    </>
  );
}
