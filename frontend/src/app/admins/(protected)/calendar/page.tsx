import InstructorCalendarForAdmin from "@/components/admins-dashboard/InstructorCalendarForAdmin";
import {
  authenticateUserSession,
  getAuthenticatedUserId,
} from "@/lib/auth/sessionUtils";

const Page = async () => {
  await authenticateUserSession("admin");
  await getAuthenticatedUserId("admin");

  return <InstructorCalendarForAdmin />;
};

export default Page;
