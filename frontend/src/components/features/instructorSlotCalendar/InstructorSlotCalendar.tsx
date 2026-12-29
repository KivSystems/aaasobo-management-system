"use client";

import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import type {
  CalendarOptions,
  EventClickArg,
  EventContentArg,
  EventSourceFuncArg,
} from "@fullcalendar/core";
import Calendar from "@/components/features/calendar/Calendar";
import CalendarLegend from "@/components/features/calendarLegend/CalendarLegend";
import { getInstructorCalendarSlots } from "@/lib/api/instructorsApi";
import { useLanguage } from "@/contexts/LanguageContext";
import type {
  InstructorCalendarSlot,
  InstructorCalendarSlotType,
} from "@shared/schemas/instructors";
import styles from "./InstructorSlotCalendar.module.scss";

type SlotCalendarEvent = {
  id: string;
  start: string;
  end: string;
  title: string;
  color: string;
  backgroundColor?: string;
  borderColor?: string;
  textColor: string;
  allDay?: boolean;
  display?:
    | "auto"
    | "block"
    | "list-item"
    | "background"
    | "inverse-background"
    | "none";
  extendedProps: {
    slotType: InstructorCalendarSlotType;
    program?: InstructorCalendarSlot["program"];
    classId?: number;
  };
};

type InstructorSlotCalendarProps = {
  instructorId: number;
  getClassDetailUrl: (classId: number) => string;
  headerRight?: ReactNode;
  refreshKey?: number;
  includeCanceled?: boolean;
  calendarOptions?: Partial<CalendarOptions>;
};

type TimedSlotType = Exclude<InstructorCalendarSlotType, "businessEvent">;

const SLOT_LABELS: Record<InstructorCalendarSlotType, string> = {
  businessEvent: "Event",
  open: "Open",
  booked: "Booked",
  rebooked: "Booked",
  completed: "Done",
  absence: "Absent",
  program: "Program",
  canceledByInstructor: "Canceled",
  canceledByAdmin: "Canceled",
};

const SLOT_LABELS_JA: Record<InstructorCalendarSlotType, string> = {
  businessEvent: "イベント",
  open: "予約可能",
  booked: "予約済み",
  rebooked: "予約済み",
  completed: "完了",
  absence: "欠勤",
  program: "開催枠",
  canceledByInstructor: "キャンセル済み",
  canceledByAdmin: "キャンセル済み",
};

const SLOT_SYMBOLS: Record<InstructorCalendarSlotType, string> = {
  businessEvent: "◆",
  open: "○",
  booked: "●",
  rebooked: "●",
  completed: "✓",
  absence: "−",
  program: "◆",
  canceledByInstructor: "×",
  canceledByAdmin: "×",
};

const CLICKABLE_SLOT_TYPES: InstructorCalendarSlotType[] = [
  "booked",
  "rebooked",
  "completed",
  "canceledByInstructor",
  "canceledByAdmin",
];

const formatJSTDate = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

const buildSlotEvent = (slot: InstructorCalendarSlot): SlotCalendarEvent => ({
  id: `${slot.slotType}-${slot.classId ?? slot.start}`,
  start: slot.start,
  end: slot.end,
  title: slot.slotType === "businessEvent" ? "" : slot.title,
  color: slot.slotType === "businessEvent" ? slot.color : "#FFFFFF",
  backgroundColor: slot.slotType === "businessEvent" ? slot.color : "#FFFFFF",
  borderColor: slot.slotType === "businessEvent" ? slot.color : "#FFFFFF",
  textColor: "#111827",
  allDay: slot.allDay,
  display: slot.slotType === "businessEvent" ? "background" : "auto",
  extendedProps: {
    slotType: slot.slotType,
    program: slot.program,
    classId: slot.classId,
  },
});

export default function InstructorSlotCalendar({
  instructorId,
  getClassDetailUrl,
  headerRight,
  refreshKey = 0,
  includeCanceled = false,
  calendarOptions,
}: InstructorSlotCalendarProps) {
  const router = useRouter();
  const { language } = useLanguage();
  const [businessEventLegend, setBusinessEventLegend] = useState<
    { event: string; color: string }[]
  >([]);

  const [loadError, setLoadError] = useState(false);

  const fetchCalendarEvents = useCallback(
    async (info: EventSourceFuncArg) => {
      const startStr = formatJSTDate(info.start);
      const endDate = new Date(info.end);
      endDate.setDate(endDate.getDate() + 1);
      const endStr = formatJSTDate(endDate);

      try {
        const response = await getInstructorCalendarSlots(
          instructorId,
          startStr,
          endStr,
          includeCanceled,
        );

        setLoadError(false);
        const seenEvents = new Set<string>();
        setBusinessEventLegend(
          response.data
            .filter((slot) => slot.slotType === "businessEvent")
            .flatMap((slot) => {
              const key = `${slot.title}-${slot.color}`;
              if (seenEvents.has(key)) {
                return [];
              }
              seenEvents.add(key);
              return [{ event: slot.title, color: slot.color }];
            }),
        );

        return response.data.map(buildSlotEvent);
      } catch (error) {
        console.error("Failed to fetch instructor calendar slots:", error);
        setLoadError(true);
        setBusinessEventLegend([]);
        return [];
      }
    },
    [instructorId, includeCanceled],
  );

  const handleEventClick = useCallback(
    (clickInfo: EventClickArg) => {
      const { slotType, classId } = clickInfo.event.extendedProps as {
        slotType: InstructorCalendarSlotType;
        classId?: number;
      };

      if (classId && CLICKABLE_SLOT_TYPES.includes(slotType)) {
        router.push(getClassDetailUrl(classId));
      }
    },
    [getClassDetailUrl, router],
  );

  const renderEventContent = useCallback(
    (eventInfo: EventContentArg) => {
      const slotType = eventInfo.event.extendedProps
        .slotType as InstructorCalendarSlotType;

      if (slotType === "businessEvent") {
        return null;
      }

      const isClickable = CLICKABLE_SLOT_TYPES.includes(slotType);
      const titleText =
        eventInfo.event.title &&
        !["open", "absence"].includes(slotType) &&
        eventInfo.event.title !== SLOT_LABELS[slotType] &&
        eventInfo.event.title !== "Class"
          ? eventInfo.event.title
          : "";
      const labels = language === "ja" ? SLOT_LABELS_JA : SLOT_LABELS;
      const compactLabel =
        slotType !== "program" && titleText
          ? `${labels[slotType]} - ${titleText}`
          : titleText || labels[slotType];

      return (
        <div
          className={`${styles.eventBlock} ${isClickable ? styles.clickable : ""}`}
        >
          <div className={styles.eventHeader}>
            <span className={styles.statusBadge}>
              <span className={styles.statusSymbol}>
                {SLOT_SYMBOLS[slotType]}
              </span>
              {compactLabel}
            </span>
          </div>
        </div>
      );
    },
    [language],
  );

  return (
    <>
      {loadError && (
        <p role="alert">
          {language === "ja"
            ? "クラスを読み込めませんでした。もう一度お試しください。"
            : "Could not load classes. Please try again."}
        </p>
      )}
      <Calendar
        key={refreshKey}
        height="auto"
        contentHeight="auto"
        events={fetchCalendarEvents}
        eventClick={handleEventClick}
        eventContent={renderEventContent}
        eventClassNames={(arg) => {
          const slotType = arg.event.extendedProps
            .slotType as InstructorCalendarSlotType;

          if (slotType === "businessEvent") {
            return [styles.businessEvent];
          }

          const classMap: Record<TimedSlotType, string> = {
            open: styles.slotOpen,
            booked: styles.slotBooked,
            rebooked: styles.slotBooked,
            completed: styles.slotCompleted,
            canceledByInstructor: styles.slotCanceled,
            canceledByAdmin: styles.slotCanceled,
            absence: styles.slotAbsent,
            program: styles.slotProgram,
          };

          if (slotType === "program") {
            return [
              styles.calendarEvent,
              styles.slotProgram,
              arg.event.extendedProps.program === "CLUB"
                ? styles.slotClub
                : styles.slotAla,
            ];
          }
          return [styles.calendarEvent, classMap[slotType as TimedSlotType]];
        }}
        selectable={false}
        headerRight={headerRight}
        {...calendarOptions}
      />
      {businessEventLegend.length > 0 && (
        <CalendarLegend
          colorsForEvents={businessEventLegend}
          language={language}
        />
      )}
    </>
  );
}
