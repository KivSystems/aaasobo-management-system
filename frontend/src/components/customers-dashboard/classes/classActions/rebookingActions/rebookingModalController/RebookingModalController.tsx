"use client";

import Modal from "@/components/elements/modal/Modal";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import ActionButton from "@/components/elements/buttons/actionButton/ActionButton";
import { useLanguage } from "@/contexts/LanguageContext";
import { CHILD_PROFILE_REQUIRED_MESSAGE } from "@/lib/messages/customerDashboard";
import { errorAlert } from "@/lib/utils/alertUtils";
import { useRouter } from "next/navigation";
import MonthlyBookingPanel from "./MonthlyBookingPanel";
import MakeupCreditsPanel from "./MakeupCreditsPanel";
import { MonthlyClassSelectionOption } from "@shared/schemas/monthlyClassSelection";
import type { BookingSummaryResponse } from "@shared/schemas/customers";
import { getRebookableClasses, getChildProfiles } from "@/lib/api/customersApi";
import { getInstructorProfiles } from "@/lib/api/instructorsApi";
import RebookingForm from "../rebookingForm/RebookingForm";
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
  userSessionType,
  terminationAt,
  customerId,
  adminId,
  bookingSummary,
}: {
  userSessionType?: UserType;
  terminationAt: string | null;
  customerId: number;
  adminId?: number;
  bookingSummary: BookingSummaryResponse;
}) {
  const { language } = useLanguage();
  const router = useRouter();
  const [isRebookingModalOpen, setIsRebookingModalOpen] = useState(false);
  const {
    rebookableCount: rebookableClassesNumber,
    hasMonthlySelection: initialHasMonthly,
    hasChildProfile,
  } = bookingSummary;
  const canManageMakeupCredits = userSessionType === "admin";
  const hasMakeupTab = rebookableClassesNumber > 0 || canManageMakeupCredits;
  const [monthlyTab, setMonthlyTab] = useState(false);
  const [data, setData] = useState<{
    rebookableClasses: RebookableClass[];
    childProfiles: Child[];
    instructorProfiles: InstructorRebookingProfile[];
    monthlySelections: MonthlyClassSelectionOption[];
  }>();
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => {
    setError(false);
    setRefresh((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!isRebookingModalOpen) return;
    let active = true;
    const monthly = initialHasMonthly
      ? fetch("/api/proxy", {
          headers: {
            "backend-endpoint": `/recurring-classes/monthly-selections?customerId=${customerId}`,
          },
          cache: "no-store",
        }).then(async (response) => {
          if (!response.ok) throw new Error("Could not load monthly dates");
          return MonthlyClassSelectionOption.array().parse(
            await response.json(),
          );
        })
      : Promise.resolve([]);
    Promise.all([
      getRebookableClasses(customerId),
      getChildProfiles(customerId),
      getInstructorProfiles(),
      monthly,
    ])
      .then(
        ([
          rebookableClasses,
          childProfiles,
          instructorProfiles,
          monthlySelections,
        ]) => {
          if (active)
            setData({
              rebookableClasses,
              childProfiles,
              instructorProfiles,
              monthlySelections,
            });
        },
      )
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [customerId, isRebookingModalOpen, initialHasMonthly, refresh]);
  const hasMonthlySelection = data
    ? data.monthlySelections.length > 0
    : initialHasMonthly;
  const modalContent = data && (
    <RebookingForm
      customerId={customerId}
      rebookableClasses={data.rebookableClasses}
      childProfiles={data.childProfiles}
      instructorProfiles={data.instructorProfiles}
      userSessionType={userSessionType}
      adminId={adminId}
    />
  );

  const handleBookingSuccess = useCallback(() => {
    setIsRebookingModalOpen(false);
    router.refresh();
  }, [router]);

  const handleRebookingClick = () => {
    if (!hasChildProfile && !initialHasMonthly && !canManageMakeupCredits)
      return errorAlert(CHILD_PROFILE_REQUIRED_MESSAGE[language]);
    setData(undefined);
    setError(false);
    setMonthlyTab(false);
    setIsRebookingModalOpen(true);
  };

  const buttonText = language === "ja" ? "クラスを予約" : "Book Class";
  const labelledButton =
    rebookableClassesNumber === 0
      ? buttonText
      : `${buttonText} (${rebookableClassesNumber})`;

  return (
    <>
      {userSessionType === "admin" || !terminationAt ? (
        <ActionButton
          btnText={labelledButton}
          className="rebookClass"
          onClick={handleRebookingClick}
          disabled={!hasMakeupTab && !initialHasMonthly}
        />
      ) : null}
      <BookingSuccessContext.Provider value={handleBookingSuccess}>
        <Modal
          isOpen={isRebookingModalOpen}
          onClose={() => setIsRebookingModalOpen(false)}
          className={
            hasMonthlySelection && monthlyTab ? "monthlyBooking" : "rebooking"
          }
        >
          {error ? (
            <div role="alert">
              {language === "ja"
                ? "予約情報を取得できませんでした。"
                : "Could not load booking information."}{" "}
              <button type="button" onClick={reload}>
                {language === "ja" ? "再試行" : "Retry"}
              </button>
            </div>
          ) : !data ? (
            <p role="status">
              {language === "ja" ? "読み込み中..." : "Loading..."}
            </p>
          ) : (
            <>
              {hasMonthlySelection && (
                <div
                  className={
                    monthlyTab
                      ? styles.tabs
                      : `${styles.tabs} ${styles.rebookingTabs}`
                  }
                >
                  <button
                    type="button"
                    aria-pressed={!monthlyTab}
                    onClick={() => setMonthlyTab(false)}
                  >
                    {language === "ja" ? "振替予約" : "Makeup booking"}
                  </button>
                  <button
                    type="button"
                    aria-pressed={monthlyTab}
                    onClick={() => setMonthlyTab(true)}
                  >
                    {language === "ja"
                      ? "月2回の受講日"
                      : "Twice-monthly dates"}
                  </button>
                </div>
              )}
              {hasMonthlySelection && monthlyTab ? (
                <MonthlyBookingPanel
                  options={data.monthlySelections}
                  onRefresh={reload}
                  customerId={customerId}
                  canConfirm={userSessionType === "admin"}
                />
              ) : canManageMakeupCredits ? (
                <MakeupCreditsPanel customerId={customerId} onRefresh={reload}>
                  {modalContent}
                </MakeupCreditsPanel>
              ) : (
                modalContent
              )}
            </>
          )}
        </Modal>
      </BookingSuccessContext.Provider>
    </>
  );
}
