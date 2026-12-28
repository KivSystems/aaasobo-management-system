"use client";

import ActionButton from "@/components/elements/buttons/actionButton/ActionButton";
import Modal from "@/components/elements/modal/Modal";
import { getUpcomingClasses } from "@/lib/api/customersApi";
import { useEffect, useState } from "react";
import CancelClassesModal from "./cancelClassesModal/CancelClassesModal";
import { useLanguage } from "@/contexts/LanguageContext";

export default function CancelClassesModalController({
  hasUpcomingClasses,
  customerId,
  userSessionType,
  terminationAt,
}: Omit<CancelClassesModalControllerProps, "upcomingClasses"> & {
  hasUpcomingClasses: boolean;
}) {
  const [isCancelingModalOpen, setIsCancelingModalOpen] = useState(false);
  const { language } = useLanguage();
  const [upcomingClasses, setUpcomingClasses] = useState<UpcomingClass[]>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!isCancelingModalOpen) return;
    let active = true;
    getUpcomingClasses(customerId)
      .then((data) => {
        if (active) setUpcomingClasses(data);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [customerId, isCancelingModalOpen, retry]);

  return (
    <>
      {userSessionType === "admin" || !terminationAt ? (
        <ActionButton
          btnText={language === "ja" ? "予約をキャンセル" : "Cancel Classes"}
          className="cancelClasses"
          onClick={() => {
            setUpcomingClasses(undefined);
            setError(false);
            setIsCancelingModalOpen(true);
          }}
          disabled={!hasUpcomingClasses}
        />
      ) : null}
      <Modal
        isOpen={isCancelingModalOpen}
        onClose={() => setIsCancelingModalOpen(false)}
      >
        {error ? (
          <div role="alert">
            {language === "ja"
              ? "予約を取得できませんでした。"
              : "Could not load classes."}{" "}
            <button
              type="button"
              onClick={() => {
                setUpcomingClasses(undefined);
                setError(false);
                setRetry((n) => n + 1);
              }}
            >
              {language === "ja" ? "再試行" : "Retry"}
            </button>
          </div>
        ) : !upcomingClasses ? (
          <p role="status">
            {language === "ja" ? "読み込み中..." : "Loading..."}
          </p>
        ) : (
          <CancelClassesModal
            upcomingClasses={upcomingClasses}
            customerId={customerId}
            userSessionType={userSessionType}
            isCancelingModalOpen={isCancelingModalOpen}
            setIsCancelingModalOpen={setIsCancelingModalOpen}
          />
        )}
      </Modal>
    </>
  );
}
