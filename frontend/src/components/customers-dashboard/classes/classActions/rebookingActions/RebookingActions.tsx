import type { BookingSummaryResponse } from "@shared/schemas/customers";
import RebookingModalController from "./rebookingModalController/RebookingModalController";

export default function RebookingActions({
  userSessionType,
  customerId,
  terminationAt,
  adminId,
  bookingSummary,
}: {
  userSessionType?: UserType;
  customerId: number;
  terminationAt: string | null;
  adminId?: number;
  bookingSummary: BookingSummaryResponse;
}) {
  return (
    <RebookingModalController
      key={customerId}
      customerId={customerId}
      userSessionType={userSessionType}
      terminationAt={terminationAt}
      adminId={adminId}
      bookingSummary={bookingSummary}
    />
  );
}
