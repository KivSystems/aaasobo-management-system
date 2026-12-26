"use client";

import Modal from "@/components/elements/modal/Modal";
import { createContext, useCallback, useContext, useState } from "react";
import ActionButton from "@/components/elements/buttons/actionButton/ActionButton";
import { useLanguage } from "@/contexts/LanguageContext";
import { CHILD_PROFILE_REQUIRED_MESSAGE } from "@/lib/messages/customerDashboard";
import { errorAlert } from "@/lib/utils/alertUtils";
import { useRouter } from "next/navigation";
import MonthlyBookingPanel from "./MonthlyBookingPanel";
import type { MonthlyClassSelectionOption } from "@shared/schemas/monthlyClassSelection";
import styles from "./MonthlyBookingPanel.module.scss";

const BookingSuccessContext = createContext<(() => void) | null>(null);

export const useBookingSuccess = () => {
  const onBookingSuccess = useContext(BookingSuccessContext);

  if (!onBookingSuccess) {
    throw new Error(
      "useBookingSuccess must be used within RebookingModalController",
    );
  }

  return onBookingSuccess;
};

export default function RebookingModalController({
  rebookableClasses,
  hasChildProfile,
  userSessionType,
  terminationAt,
  modalContent,
  customerId,
  monthlySelections,
}: RebookingModalControllerProps & {
  customerId: number;
  monthlySelections: MonthlyClassSelectionOption[];
}) {
  const { language } = useLanguage();
  const router = useRouter();
  const [isRebookingModalOpen, setIsRebookingModalOpen] = useState(false);
  const rebookableClassesNumber = rebookableClasses.reduce(
    (count, item) => count + (item.makeupCreditCount ?? 1),
    0,
  );
  const hasMonthlySelection = monthlySelections.length > 0;
  const hasRebooking = rebookableClassesNumber > 0;
  const [monthlyTab, setMonthlyTab] = useState(hasMonthlySelection);

  const handleBookingSuccess = useCallback(() => {
    setIsRebookingModalOpen(false);
    router.refresh();
  }, [router]);

  const handleRebookingClick = () => {
    if (!hasChildProfile && !hasMonthlySelection)
      return errorAlert(CHILD_PROFILE_REQUIRED_MESSAGE[language]);
    setMonthlyTab(hasMonthlySelection);
    setIsRebookingModalOpen(true);
  };

  const buttonText = language === "ja" ? "クラスを予約" : "Book Class";
  const labelledButton =
    hasMonthlySelection && !hasRebooking
      ? buttonText
      : `${buttonText} (${rebookableClassesNumber})`;

  return (
    <>
      {userSessionType === "admin" || !terminationAt ? (
        <ActionButton
          btnText={labelledButton}
          className="rebookClass"
          onClick={handleRebookingClick}
          disabled={!hasRebooking && !hasMonthlySelection}
        />
      ) : null}
      <BookingSuccessContext.Provider value={handleBookingSuccess}>
        <Modal
          isOpen={isRebookingModalOpen}
          onClose={() => setIsRebookingModalOpen(false)}
          className={
            hasMonthlySelection && (monthlyTab || !hasRebooking)
              ? "monthlyBooking"
              : "rebooking"
          }
        >
          {hasMonthlySelection && hasRebooking && (
            <div className={styles.tabs}>
              <button
                type="button"
                aria-pressed={monthlyTab}
                onClick={() => setMonthlyTab(true)}
              >
                {language === "ja" ? "月2回の受講日" : "Twice-monthly dates"}
              </button>
              <button
                type="button"
                aria-pressed={!monthlyTab}
                onClick={() => setMonthlyTab(false)}
              >
                {language === "ja" ? "振替予約" : "Makeup booking"}
              </button>
            </div>
          )}
          {hasMonthlySelection && (monthlyTab || !hasRebooking) ? (
            <MonthlyBookingPanel
              options={monthlySelections}
              customerId={customerId}
              canConfirm={userSessionType === "admin"}
            />
          ) : (
            modalContent
          )}
        </Modal>
      </BookingSuccessContext.Provider>
    </>
  );
}
