"use client";

import Modal from "@/components/elements/modal/Modal";
import ProgressiveBookingFlow from "./ProgressiveBookingFlow";

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: number;
  makeupCreditExpiresAt?: number;
  isFreeTrial: boolean;
  isGroup?: boolean;
  language: LanguageType;
  classCode?: string;
  childProfiles: Child[];
  customerId: number;
  adminId?: number;
  plan?: Plan;
  onBookingSuccess: () => void;
}

export default function BookingModal({
  isOpen,
  onClose,
  classId,
  makeupCreditExpiresAt,
  isFreeTrial,
  isGroup,
  language,
  classCode,
  childProfiles,
  customerId,
  adminId,
  plan,
  onBookingSuccess,
}: BookingModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} className="booking">
      <ProgressiveBookingFlow
        classId={classId}
        makeupCreditExpiresAt={makeupCreditExpiresAt}
        isFreeTrial={isFreeTrial}
        isGroup={isGroup}
        language={language}
        onClose={onClose}
        classCode={classCode}
        childProfiles={childProfiles}
        customerId={customerId}
        adminId={adminId}
        plan={plan}
        onBookingSuccess={onBookingSuccess}
      />
    </Modal>
  );
}
