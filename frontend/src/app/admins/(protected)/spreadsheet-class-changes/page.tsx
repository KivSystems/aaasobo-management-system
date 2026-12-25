import { authenticateUserSession } from "@/lib/auth/sessionUtils";
import SpreadsheetClassChanges from "@/components/admins-dashboard/spreadsheet-class-changes/SpreadsheetClassChanges";

export default async function Page() {
  await authenticateUserSession("admin");
  return <SpreadsheetClassChanges />;
}
