import { getAuthenticatedUserId } from "@/lib/auth/sessionUtils";
import SpreadsheetClassChanges from "@/components/admins-dashboard/spreadsheet-class-changes/SpreadsheetClassChanges";

export default async function Page() {
  const user = await getAuthenticatedUserId("admin");
  return <SpreadsheetClassChanges adminId={user} />;
}
