"use server";

import { getCookie } from "@/proxy";
import { MonthlyClassSelectionRequest } from "@shared/schemas/monthlyClassSelection";

export async function confirmMonthlyClassSelection(
  request: MonthlyClassSelectionRequest,
): Promise<"saved" | "changed" | "error"> {
  const parsed = MonthlyClassSelectionRequest.safeParse(request);
  if (!parsed.success) return "error";

  const origin =
    process.env.NEXT_PUBLIC_BACKEND_ORIGIN || "http://localhost:4000";
  const response = await fetch(
    `${origin}/recurring-classes/monthly-selections`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: await getCookie(),
      },
      body: JSON.stringify(parsed.data),
    },
  );
  if (response.status === 204) return "saved";
  return response.status === 409 ? "changed" : "error";
}
