import type { BookingSummaryResponse } from "@shared/schemas/customers";
import styles from "./ClassActions.module.scss";
import CancelClassesActions from "./cancelClassesActions/CancelClassesActions";
import RebookingActions from "./rebookingActions/RebookingActions";

export default function ClassActions({
  userSessionType,
  customerId,
  terminationAt,
  adminId,
  bookingSummary,
  hasUpcomingClasses,
}: {
  userSessionType: UserType;
  customerId: number;
  terminationAt: string | null;
  adminId?: number;
  bookingSummary: BookingSummaryResponse;
  hasUpcomingClasses: boolean;
}) {
  return (
    <div className={styles.calendarHeaderContainer}>
      <div className={styles.calendarActions}>
        <div className={styles.calendarActions__container}>
          <CancelClassesActions
            customerId={customerId}
            userSessionType={userSessionType}
            terminationAt={terminationAt}
            hasUpcomingClasses={hasUpcomingClasses}
          />

          <RebookingActions
            customerId={customerId}
            userSessionType={userSessionType}
            terminationAt={terminationAt}
            adminId={adminId}
            bookingSummary={bookingSummary}
          />
        </div>
      </div>
    </div>
  );
}
