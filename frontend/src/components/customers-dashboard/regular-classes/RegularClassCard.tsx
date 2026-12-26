"use client";

import { AcademicCapIcon, LinkIcon } from "@heroicons/react/24/solid";
import { formatTime, getEndTime, getWeekday } from "@/lib/utils/dateUtils";
import styles from "./RegularClassCard.module.scss";
import {
  CHILDREN_LABEL,
  STARTED_LABEL,
  ENDED_LABEL,
  NO_CHILDREN_ASSIGNED,
  NO_URL_PROVIDED,
  NO_DATE_SELECTED,
  EDIT_CLASS_ARIA_LABEL,
} from "@/lib/messages/customerDashboard";
import { MouseEvent } from "react";
import { useCustomerTimeZone } from "@/contexts/CustomerTimeZoneContext";

interface RegularClassCardProps {
  recurringClass: RecurringClass;
  onEdit?: (id: number) => void;
  language: LanguageType;
  userSessionType?: UserType;
  customerTerminationAt?: string | null;
  isSelectable?: boolean;
  selected?: boolean;
  onToggle?: () => void;
}

function RegularClassCard({
  recurringClass,
  onEdit,
  language,
  userSessionType,
  customerTerminationAt,
  isSelectable,
  selected,
  onToggle,
}: RegularClassCardProps) {
  const customerTimeZone = useCustomerTimeZone();
  const timeZone =
    userSessionType === "customer" ? customerTimeZone : "Asia/Tokyo";

  if (!timeZone) return null;

  const classDateTime = new Date(recurringClass.dateTime);
  const startTime = formatTime(classDateTime, timeZone);
  const endTime = formatTime(getEndTime(classDateTime), timeZone);
  const day = getWeekday(
    classDateTime,
    timeZone,
    language === "ja" ? "ja-JP" : "en-US",
  );

  const handleEdit = (e: MouseEvent) => {
    e.stopPropagation();
    if (onEdit) {
      onEdit(recurringClass.id);
    }
  };

  const handleToggle = () => {
    if (isSelectable) {
      onToggle?.();
    }
  };

  return (
    <div
      className={`${styles.card} ${selected ? styles.selected : ""} ${isSelectable ? styles.clickable : ""}`}
      onClick={handleToggle}
      aria-pressed={isSelectable ? selected : undefined}
      aria-label={`${language === "ja" ? "レギュラークラス" : "Recurring class"} ${recurringClass.id}`}
    >
      {/* Option 1: Edit button in top-right corner */}
      <div className={styles.cardHeader}>
        <div className={styles.instructorSection}>
          <AcademicCapIcon className={styles.instructorIcon} />
          <div className={styles.headerInfo}>
            <div className={styles.instructorName}>
              {recurringClass.instructor?.nickname ||
                (language === "ja" ? "講師未設定" : "Unknown Instructor")}
            </div>
            <div className={styles.scheduleTime}>
              {day} {startTime}-{endTime}
            </div>
          </div>
        </div>
        {!isSelectable &&
          onEdit &&
          (userSessionType === "admin" || !customerTerminationAt) && (
            <button
              onClick={handleEdit}
              className={styles.editButtonTopRight}
              aria-label={EDIT_CLASS_ARIA_LABEL[language]}
            >
              {language === "ja" ? "編集" : "Edit"}
            </button>
          )}
      </div>

      <div className={styles.divider}></div>

      <div className={styles.details}>
        <div className={styles.detailItem}>
          <span className={styles.text}>
            <strong>{CHILDREN_LABEL[language]}:</strong>{" "}
            {recurringClass.recurringClassAttendance
              .map((attendance) => attendance.children.name)
              .join(", ") || NO_CHILDREN_ASSIGNED[language]}
          </span>
        </div>

        <div className={styles.zoomDetails}>
          {recurringClass.instructor?.classURL ? (
            <a
              href={recurringClass.instructor.classURL}
              target="_blank"
              rel="noopener noreferrer"
              className={`${styles.link} ${styles.zoomLink}`}
              onClick={(e) => e.stopPropagation()}
            >
              <LinkIcon className={styles.linkIcon} aria-hidden="true" />
              {language === "ja" ? "Zoom に参加" : "Join Zoom"}
            </a>
          ) : (
            <span className={styles.text}>{NO_URL_PROVIDED[language]}</span>
          )}
          <div className={styles.zoomCredentials}>
            <span className={styles.text}>
              {language === "ja" ? "ミーティングID" : "Meeting ID"}:{" "}
              {recurringClass.instructor?.meetingId || "—"}
            </span>
            <span className={styles.text}>
              {language === "ja" ? "パスコード" : "Passcode"}:{" "}
              {recurringClass.instructor?.passcode || "—"}
            </span>
          </div>
        </div>

        <div className={styles.detailItem}>
          <span className={styles.text}>
            <strong>{STARTED_LABEL[language]}:</strong>{" "}
            {recurringClass.dateTime
              ? new Date(recurringClass.dateTime).toLocaleDateString(
                  language === "ja" ? "ja-JP" : "en-US",
                  {
                    timeZone,
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  },
                )
              : NO_DATE_SELECTED[language]}
          </span>
        </div>

        {!!recurringClass.monthWeeks?.length && (
          <div className={styles.detailItem}>
            <span className={styles.text}>
              {language === "ja"
                ? "毎月 第" +
                  recurringClass.monthWeeks.join("・") +
                  "週（日本時間）"
                : recurringClass.monthWeeks
                    .map(
                      (week) =>
                        ["First", "Second", "Third", "Fourth"][week - 1],
                    )
                    .join(" and ") + " weeks each month (Japan time)"}
            </span>
          </div>
        )}

        {recurringClass.endAt && (
          <div className={styles.detailItem}>
            <span className={styles.text}>
              <strong>{ENDED_LABEL[language]}:</strong>{" "}
              {new Date(recurringClass.endAt).toLocaleDateString(
                language === "ja" ? "ja-JP" : "en-US",
                {
                  timeZone,
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                },
              )}
            </span>
          </div>
        )}
      </div>

      {/* selection overlay / badge */}
      {isSelectable && (
        <div className={styles.selectionBadge}>
          {language === "ja"
            ? selected
              ? "選択済み"
              : "選択"
            : selected
              ? "Selected"
              : "Select"}
        </div>
      )}
    </div>
  );
}

export default RegularClassCard;
