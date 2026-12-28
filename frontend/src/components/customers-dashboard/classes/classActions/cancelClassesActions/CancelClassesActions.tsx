import CancelClassesModalController from "./cancelClassesModalController/CancelClassesModalController";

export default function CancelClassesActions({
  customerId,
  userSessionType,
  terminationAt,
  hasUpcomingClasses,
}: {
  customerId: number;
  userSessionType: UserType;
  terminationAt: string | null;
  hasUpcomingClasses: boolean;
}) {
  return (
    <CancelClassesModalController
      key={customerId}
      customerId={customerId}
      userSessionType={userSessionType}
      terminationAt={terminationAt}
      hasUpcomingClasses={hasUpcomingClasses}
    />
  );
}
