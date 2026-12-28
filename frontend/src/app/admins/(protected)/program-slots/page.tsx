import { authenticateUserSession } from "@/lib/auth/sessionUtils";
import { getCookie } from "@/proxy";
import { getProgramSlots } from "@/lib/api/programSlotsApi";
import ProgramSlotManagement from "@/components/admins-dashboard/program-slots/ProgramSlotManagement";

export default async function Page() {
  await authenticateUserSession("admin");
  return (
    <ProgramSlotManagement
      initialData={await getProgramSlots(await getCookie())}
    />
  );
}
