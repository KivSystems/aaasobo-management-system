import { getChildProfiles, getRebookableClasses } from "@/lib/api/customersApi";
import RebookingModalController from "./rebookingModalController/RebookingModalController";
import RebookingForm from "./rebookingForm/RebookingForm";
import { getInstructorProfiles } from "@/lib/api/instructorsApi";
import { MonthlyClassSelectionOption } from "@shared/schemas/monthlyClassSelection";
import { getCookie } from "../../../../../proxy";

export default async function RebookingActions({
  userSessionType,
  customerId,
  terminationAt,
  adminId,
}: {
  userSessionType?: UserType;
  customerId: number;
  terminationAt: string | null;
  adminId?: number;
}) {
  // Get the cookies from the request headers
  const cookie = await getCookie();

  const origin =
    process.env.NEXT_PUBLIC_BACKEND_ORIGIN || "http://localhost:4000";
  const monthlyEndpoint = `${origin}/recurring-classes/monthly-selections?customerId=${customerId}`;
  const [
    rebookableClasses,
    instructorProfiles,
    childProfiles,
    monthlySelections,
  ] = await Promise.all([
    getRebookableClasses(customerId, cookie),
    getInstructorProfiles(cookie),
    getChildProfiles(customerId, cookie),
    fetch(monthlyEndpoint, {
      headers: { Cookie: cookie },
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not read monthly class dates");
        return MonthlyClassSelectionOption.array().parse(await response.json());
      })
      .catch((error: unknown) => {
        console.error("Could not load monthly class selections", error);
        return [];
      }),
  ]);

  const hasChildProfile = childProfiles.length > 0;

  return (
    <RebookingModalController
      rebookableClasses={rebookableClasses}
      hasChildProfile={hasChildProfile}
      customerId={customerId}
      monthlySelections={monthlySelections}
      userSessionType={userSessionType}
      terminationAt={terminationAt}
      modalContent={
        <RebookingForm
          customerId={customerId}
          rebookableClasses={rebookableClasses}
          instructorProfiles={instructorProfiles}
          childProfiles={childProfiles}
          userSessionType={userSessionType}
          adminId={adminId}
        />
      }
    />
  );
}
