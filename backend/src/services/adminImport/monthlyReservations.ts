import {
  isWeeklyClosedDate,
  isClosureEvent,
} from "../../../../shared/utils/businessCalendar";
import { getJstMonthRange, toJstDateKey } from "../../utils/dateUtils";

type ClassRow = {
  class_ref: string;
  customer_ref: string;
  instructor_ref: string;
  recurring_class_ref: string;
  subscription_ref: string;
  date_time: string;
  status: string;
  rebookable_until: string;
  class_code: string;
  is_free_trial: string;
};
type AttendanceRow = { class_ref: string; child_ref: string };

type Input = {
  plans: { plan_ref: string; name: string; twice_monthly?: string }[];
  subscriptions: {
    subscription_ref: string;
    plan_ref: string;
    customer_ref: string;
    start_at: string;
    end_at: string;
  }[];
  recurringClasses: {
    recurring_class_ref: string;
    subscription_ref: string;
    instructor_ref: string;
    start_at: string;
    end_at: string;
  }[];
  recurringClassAttendance: {
    recurring_class_ref: string;
    child_ref: string;
  }[];
  instructorSchedules: {
    instructor_ref: string;
    effective_from: string;
    effective_to: string;
    timezone: string;
    weekday: string;
    start_time: string;
  }[];
  instructorAbsences: { instructor_ref: string; absent_at: string }[];
  instructorProgramSchedules?: {
    instructor_ref: string;
    weekday: string;
    start_time: string;
    effective_from: string;
  }[];
  events: { event_ref: string; name: string }[];
  schedules: { date: string; event_ref: string }[];
  classes: ClassRow[];
  classAttendance: AttendanceRow[];
};

export function isTwiceMonthlyPlan(data: {
  twice_monthly?: string;
  name: string;
}) {
  return (
    data.twice_monthly === "true" ||
    (!data.twice_monthly && /月\s*2\s*回/.test(data.name.normalize("NFKC")))
  );
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const slotKey = (instructor: string, time: number) => `${instructor}:${time}`;

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  return groups;
}

// Generate initial unconfirmed monthly slots from normalized records.
// The explicit snapshot time keeps fixture generation repeatable.
export function appendMonthlyReservations(input: Input, now: Date) {
  const monthlyPlans = new Set(
    input.plans.filter(isTwiceMonthlyPlan).map((p) => p.plan_ref),
  );
  const monthlySubs = new Map(
    input.subscriptions
      .filter((s) => monthlyPlans.has(s.plan_ref))
      .map((s) => [s.subscription_ref, s]),
  );
  if (!monthlySubs.size) return;
  const [year, month] = toJstDateKey(now).split("-").map(Number);
  const { end } = getJstMonthRange(year, month);
  const closedEvents = new Set(
    input.events.filter((e) => isClosureEvent(e.name)).map((e) => e.event_ref),
  );
  const closedDates = new Set(
    input.schedules
      .filter((s) => closedEvents.has(s.event_ref))
      .map((s) => s.date),
  );
  const blocked = new Set(
    input.instructorAbsences.map((a) =>
      slotKey(a.instructor_ref, Date.parse(a.absent_at)),
    ),
  );
  for (const row of input.classes) {
    if (
      ["booked", "rebooked", "completed", "reservedMonthly"].includes(
        row.status,
      )
    ) {
      blocked.add(slotKey(row.instructor_ref, Date.parse(row.date_time)));
    }
  }
  const programsByInstructor = groupBy(
    input.instructorProgramSchedules ?? [],
    (rule) => rule.instructor_ref,
  );
  const schedulesByInstructor = groupBy(
    input.instructorSchedules.filter((s) => s.timezone === "Asia/Tokyo"),
    (s) => s.instructor_ref,
  );
  const attendanceByRecurring = groupBy(
    input.recurringClassAttendance,
    (a) => a.recurring_class_ref,
  );
  const existingRefs = new Set(input.classes.map((c) => c.class_ref));
  let seq = input.classes.length + 1;
  for (const recurring of input.recurringClasses) {
    const sub = monthlySubs.get(recurring.subscription_ref);
    if (!sub || !recurring.instructor_ref || !recurring.start_at) continue;
    const start = Date.parse(recurring.start_at);
    const lowerBound = Math.max(now.getTime() + 1, Date.parse(sub.start_at));
    const upperBound = Math.min(
      end.getTime(),
      sub.end_at ? Date.parse(sub.end_at) : Infinity,
      recurring.end_at ? Date.parse(recurring.end_at) : Infinity,
    );
    const first =
      start + Math.max(0, Math.ceil((lowerBound - start) / WEEK_MS)) * WEEK_MS;
    for (let time = first; time < upperBound; time += WEEK_MS) {
      const date = new Date(time);
      const dateKey = toJstDateKey(date);
      const local = new Date(time + 9 * 60 * 60 * 1000);
      const key = slotKey(recurring.instructor_ref, time);
      if (
        isWeeklyClosedDate(dateKey) ||
        closedDates.has(dateKey) ||
        blocked.has(key)
      )
        continue;
      if (
        (programsByInstructor.get(recurring.instructor_ref) ?? []).some(
          (rule) =>
            rule.effective_from <= dateKey &&
            Number(rule.weekday) === local.getUTCDay() &&
            rule.start_time === local.toISOString().slice(11, 16),
        )
      )
        continue;
      const active = (
        schedulesByInstructor.get(recurring.instructor_ref) ?? []
      ).filter(
        (s) =>
          s.effective_from <= dateKey &&
          (!s.effective_to || dateKey < s.effective_to),
      );
      const effectiveFrom = active.map((s) => s.effective_from).sort()[0];
      if (
        !active.some(
          (s) =>
            s.effective_from === effectiveFrom &&
            Number(s.weekday) === local.getUTCDay() &&
            s.start_time === local.toISOString().slice(11, 16),
        )
      )
        continue;
      let classRef: string;
      do {
        classRef = `CL${String(seq++).padStart(4, "0")}`;
      } while (existingRefs.has(classRef));
      existingRefs.add(classRef);
      blocked.add(key);
      input.classes.push({
        class_ref: classRef,
        customer_ref: sub.customer_ref,
        instructor_ref: recurring.instructor_ref,
        recurring_class_ref: recurring.recurring_class_ref,
        subscription_ref: sub.subscription_ref,
        date_time: date.toISOString(),
        status: "reservedMonthly",
        rebookable_until: "",
        class_code: `${recurring.recurring_class_ref}-${time}`,
        is_free_trial: "false",
      });
      for (const { child_ref } of attendanceByRecurring.get(
        recurring.recurring_class_ref,
      ) ?? []) {
        input.classAttendance.push({ class_ref: classRef, child_ref });
      }
    }
  }
}
