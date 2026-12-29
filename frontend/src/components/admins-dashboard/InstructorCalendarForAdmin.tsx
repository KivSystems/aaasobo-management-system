"use client";

import { useCallback, useEffect, useState } from "react";
import styles from "./InstructorCalendarForAdmin.module.scss";
import { initialSetup } from "@/lib/utils/initialSetup";
import InstructorCalendarClient from "../instructors-dashboard/class-schedule/instructorCalendar/InstructorCalendarClient";
import InstructorSearch from "@/components/admins-dashboard/InstructorSearch";

function InstructorCalendarForAdmin() {
  const [instructor, setInstructor] = useState<{
    id: number;
    name: string;
  } | null>(null);

  useEffect(() => {
    initialSetup("admin");
  }, []);

  const handleSendInstructor = useCallback((id: number, name: string) => {
    localStorage.setItem("activeInstructor", String(id));
    setInstructor((current) =>
      current?.id === id && current.name === name ? current : { id, name },
    );
  }, []);

  return (
    <div className={styles.calendarContainer}>
      <InstructorSearch
        handleSendInstructor={handleSendInstructor}
        activeInstructorId={instructor?.id ?? null}
      />
      {instructor === null ? (
        <p className={styles.emptyState}>
          インストラクターを選択するとカレンダーが表示されます。
        </p>
      ) : (
        <>
          <span className={styles.instructorName}>
            インストラクター：{instructor.name}
          </span>
          <InstructorCalendarClient
            key={instructor.id}
            instructorId={instructor.id}
          />
        </>
      )}
    </div>
  );
}

export default InstructorCalendarForAdmin;
