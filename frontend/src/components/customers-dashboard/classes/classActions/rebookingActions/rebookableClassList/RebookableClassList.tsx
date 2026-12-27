"use client";

import React, { useState } from "react";
import styles from "./RebookableClassList.module.scss";
import {
  formatShortDate,
  formatTime24Hour,
  nHoursBefore,
} from "@/lib/utils/dateUtils";
import {
  FREE_TRIAL_BOOKING_TOO_LATE_NOTICE,
  REBOOKING_TOO_LATE_NOTICE,
} from "@/lib/messages/customerDashboard";
import ActionButton from "@/components/elements/buttons/actionButton/ActionButton";
import { confirmAndDeclineFreeTrialClass } from "@/lib/utils/confirmAndDeclineFreeTrialClass";
import {
  FREE_TRIAL_BOOKING_HOURS,
  REGULAR_REBOOKING_HOURS,
} from "@/lib/data/data";
import BookingModal from "../../bookingActions/BookingModal";
import { errorAlert } from "@/lib/utils/alertUtils";
import { useBookingSuccess } from "../rebookingModalController/RebookingModalController";
import { useCustomerTimeZone } from "@/contexts/CustomerTimeZoneContext";

export default function RebookableClassList({
  customerId,
  adminId,
  rebookableClasses,
  language,
  userSessionType,
  childProfiles,
}: RebookableClassListProps) {
  const onBookingSuccess = useBookingSuccess();
  const timeZone = useCustomerTimeZone();

  const handleRebook = (classItem: RebookableClass) => {
    const { id, rebookableUntil, isFreeTrial, makeupCreditCount } = classItem;
    const now = new Date().getTime();

    const hoursBefore = isFreeTrial
      ? FREE_TRIAL_BOOKING_HOURS
      : REGULAR_REBOOKING_HOURS;
    const rebookingDeadline = nHoursBefore(
      hoursBefore,
      new Date(rebookableUntil),
    ).getTime();

    if (now > rebookingDeadline) {
      return errorAlert(
        isFreeTrial
          ? FREE_TRIAL_BOOKING_TOO_LATE_NOTICE[language]
          : REBOOKING_TOO_LATE_NOTICE[language],
      );
    }

    setSelectedClassId(id);
    setMakeupCreditExpiresAt(
      makeupCreditCount ? new Date(rebookableUntil).getTime() : undefined,
    );
    setSelectedIsFreeTrial(isFreeTrial);
    setSelectedClass(classItem);
    setModalOpen(true);
  };

  const [modalOpen, setModalOpen] = useState(false);
  const [makeupCreditExpiresAt, setMakeupCreditExpiresAt] = useState<number>();
  const [selectedClassId, setSelectedClassId] = useState<number | null>(null);
  const [selectedIsFreeTrial, setSelectedIsFreeTrial] =
    useState<boolean>(false);
  const [selectedClass, setSelectedClass] = useState<RebookableClass>();

  if (!timeZone) return null;

  return (
    <ul className={styles.modal__list}>
      {rebookableClasses?.map((classItem) => {
        const locale = language === "ja" ? "ja-JP" : "en-US";
        const date = formatShortDate(
          new Date(classItem.rebookableUntil),
          locale,
          timeZone,
        );
        const time = formatTime24Hour(
          new Date(classItem.rebookableUntil),
          timeZone,
        );
        const isFreeTrial = classItem.isFreeTrial;

        const dateTimeText = <span>{`${date} ${time}`}</span>;
        const bookableDateTime =
          language === "ja" ? (
            <>
              {dateTimeText} のクラスまで{isFreeTrial ? "予約可能" : "振替可能"}
            </>
          ) : (
            <>
              {isFreeTrial ? "Bookable" : "Rebookable"} until{" "}
              <span>{`${time}`}</span> class, <span>{`${date}`}</span>
            </>
          );

        const btnText =
          language === "ja"
            ? isFreeTrial
              ? "予約"
              : "振替予約"
            : isFreeTrial
              ? "Book"
              : "Rebook";

        const creditCount = classItem.makeupCreditCount;
        const creditSource = classItem.makeupCreditImported
          ? language === "ja"
            ? "移行分"
            : "Imported"
          : language === "ja"
            ? "管理者調整"
            : "Admin adjustment";

        return (
          <li
            key={`${classItem.makeupCreditCount ? "makeup" : "class"}-${classItem.id}`}
            className={styles.listItem}
          >
            <div className={styles.listItem__dateTime}>
              <>
                {creditCount ? (
                  <div className={styles.listItem__credit}>
                    <small>
                      {creditSource}
                      {creditCount > 1 &&
                        (language === "ja"
                          ? ` · 残り ${creditCount} 回`
                          : ` · ${creditCount} remaining`)}
                    </small>
                  </div>
                ) : null}
                {bookableDateTime}
                {classItem.isGroup && (
                  <p>{language === "ja" ? "グループクラス" : "Group class"}</p>
                )}
                {isFreeTrial && (
                  <span className={styles.listItem__freeTrialBadge}>
                    {language === "ja" ? "無料トライアル" : "Free Trial"}
                  </span>
                )}
                {isFreeTrial && (
                  <p className={styles.listItem__declineClass}>
                    {language === "ja"
                      ? "※ 無料トライアルが不要な方は、"
                      : "※ If you don't need a free trial class, "}
                    <button
                      className={styles.listItem__link}
                      onClick={() =>
                        confirmAndDeclineFreeTrialClass({
                          customerId,
                          userSessionType,
                          language,
                          classCode: classItem.classCode,
                        })
                      }
                    >
                      {language === "ja" ? "こちら" : "click here"}
                    </button>
                    {language === "en" && "."}
                  </p>
                )}
              </>
            </div>
            <div className={styles.listItem__button}>
              <ActionButton
                className="selectRebookingClass"
                btnText={btnText}
                onClick={() => handleRebook(classItem)}
              />
            </div>
          </li>
        );
      })}

      {selectedClassId && (
        <BookingModal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          classId={selectedClassId}
          makeupCreditExpiresAt={makeupCreditExpiresAt}
          key={`${Boolean(makeupCreditExpiresAt)}-${selectedClassId}`}
          isFreeTrial={selectedIsFreeTrial}
          language={language}
          classCode={selectedClass?.classCode}
          isGroup={selectedClass?.isGroup}
          childProfiles={
            selectedClass?.isGroup
              ? childProfiles.filter((child) =>
                  selectedClass.groupChildIds?.includes(child.id),
                )
              : childProfiles
          }
          customerId={customerId}
          adminId={adminId}
          plan={selectedClass?.groupPlan ?? selectedClass?.subscription?.plan}
          onBookingSuccess={onBookingSuccess}
        />
      )}
    </ul>
  );
}
