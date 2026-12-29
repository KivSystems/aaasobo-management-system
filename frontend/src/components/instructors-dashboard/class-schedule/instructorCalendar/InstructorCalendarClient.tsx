"use client";

import { useLanguage } from "@/contexts/LanguageContext";
import { useState } from "react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import momentTimezonePlugin from "@fullcalendar/moment-timezone";
import type { CalendarApi } from "@fullcalendar/core";
import {
  getClassSlotTimesForCalendar,
  getCurrentMonthValidRange,
} from "@/lib/utils/calendarUtils";
import InstructorSlotCalendar from "@/components/features/instructorSlotCalendar/InstructorSlotCalendar";
import styles from "./InstructorCalendarClient.module.scss";

const InstructorCalendarClient = ({
  instructorId,
}: {
  instructorId: number;
}) => {
  const { language } = useLanguage();
  const [calendarApi, setCalendarApi] = useState<CalendarApi | null>(null);
  const [currentTitle, setCurrentTitle] = useState("");
  const [currentView, setCurrentView] = useState("timeGridWeek");
  const [isTodayInRange, setIsTodayInRange] = useState(false);
  const classSlotTimes = getClassSlotTimesForCalendar();

  const handleCalendarNav = (action: "prev" | "next" | "today") => {
    if (!calendarApi) return;
    if (action === "prev") calendarApi.prev();
    if (action === "next") calendarApi.next();
    if (action === "today") calendarApi.today();
  };

  const handleViewChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const nextView = event.target.value;
    setCurrentView(nextView);
    calendarApi?.changeView(nextView);
  };

  return (
    <div className={`${styles.calendarContainer} ${styles.withMobileToolbar}`}>
      <div className={styles.mobileToolbar}>
        <div className={styles.navGroup}>
          <button
            type="button"
            className={`${styles.navButton} fc-button fc-button-primary fc-prev-button`}
            onClick={() => handleCalendarNav("prev")}
            aria-label={language === "ja" ? "前へ" : "Previous"}
          >
            {"<"}
          </button>
          <button
            type="button"
            className={`${styles.navButton} fc-button fc-button-primary fc-next-button`}
            onClick={() => handleCalendarNav("next")}
            aria-label={language === "ja" ? "次へ" : "Next"}
          >
            {">"}
          </button>
          <button
            type="button"
            className={`${styles.todayButton} fc-button fc-button-primary fc-today-button${
              isTodayInRange ? " fc-button-disabled" : ""
            }`}
            onClick={() => handleCalendarNav("today")}
            disabled={isTodayInRange}
          >
            {language === "ja" ? "今日" : "today"}
          </button>
        </div>
        <div className={styles.mobileTitle}>{currentTitle}</div>
        <div className={styles.actionGroup}>
          <select
            className={styles.viewSelect}
            value={currentView}
            onChange={handleViewChange}
            aria-label={
              language === "ja"
                ? "カレンダーの表示を選択"
                : "Select calendar view"
            }
          >
            <option value="dayGridMonth">
              {language === "ja" ? "月" : "Month"}
            </option>
            <option value="timeGridWeek">
              {language === "ja" ? "週" : "Week"}
            </option>
            <option value="timeGridDay">
              {language === "ja" ? "日" : "Day"}
            </option>
          </select>
        </div>
      </div>
      <InstructorSlotCalendar
        instructorId={instructorId}
        includeCanceled
        getClassDetailUrl={(classId) =>
          `/admins/calendar/${instructorId}/class-schedule/${classId}`
        }
        calendarOptions={{
          plugins: [
            dayGridPlugin,
            timeGridPlugin,
            interactionPlugin,
            momentTimezonePlugin,
          ],
          headerToolbar: {
            left: "prev,next today",
            center: "title",
            right: "dayGridMonth,timeGridWeek,timeGridDay",
          },
          validRange: getCurrentMonthValidRange(3),
          timeZone: "local",
          slotMinTime: classSlotTimes?.start ?? "00:00:00",
          slotMaxTime: classSlotTimes?.end ?? "24:00:00",
          dayMaxEvents: true,
          editable: false,
          eventDisplay: "block",
          slotLabelFormat: {
            hour: "numeric",
            minute: "2-digit",
            hour12: false,
          },
          datesSet: (arg) => {
            setCalendarApi(arg.view.calendar);
            setCurrentTitle(arg.view.title);
            setCurrentView(arg.view.type);
            const now = new Date();
            setIsTodayInRange(
              arg.view.currentStart <= now && now < arg.view.currentEnd,
            );
          },
        }}
      />
    </div>
  );
};

export default InstructorCalendarClient;
