"use client";

import React from "react";
import styles from "./Calendar.module.scss";
import { renderTimeGridHeader } from "./renderTimeGridHeader";
import jaLocale from "@fullcalendar/core/locales/ja";
import { useLanguage } from "@/contexts/LanguageContext";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import momentTimezonePlugin from "@fullcalendar/moment-timezone";
import interactionPlugin from "@fullcalendar/interaction";
import { CalendarOptions, EventSourceInput } from "@fullcalendar/core";

type Event = {
  id: string;
  start: string;
  end: string;
  color?: string;
};

type CalendarProp = {
  events: Event[] | EventSourceInput;
  headerRight?: React.ReactNode;
} & CalendarOptions;

function Calendar({ events, headerRight, ...options }: CalendarProp) {
  const { language } = useLanguage();
  return (
    <div className={styles.calendar}>
      {headerRight && <div className={styles.headerAction}>{headerRight}</div>}
      <FullCalendar
        plugins={[timeGridPlugin, momentTimezonePlugin, interactionPlugin]}
        initialView="timeGridWeek"
        headerToolbar={{
          left: "prev,next today",
          center: "title",
          right: "",
        }}
        locale={language === "ja" ? jaLocale : "en"}
        dayHeaderContent={renderTimeGridHeader}
        events={events}
        slotMinTime="08:00:00"
        slotMaxTime="22:00:00"
        allDaySlot={false}
        timeZone="Asia/Tokyo"
        {...options}
      />
    </div>
  );
}

export default Calendar;
