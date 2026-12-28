import type {
  ProgramSlotChangeRequest,
  ProgramSlotChangeResponse,
  ProgramSlotsResponse,
} from "@shared/schemas/programSlots";

const endpoint = "/admins/program-slots";
const backendOrigin =
  process.env.NEXT_PUBLIC_BACKEND_ORIGIN || "http://localhost:4000";

export async function getProgramSlots(
  cookie?: string,
): Promise<ProgramSlotsResponse> {
  const response = await fetch(
    cookie ? `${backendOrigin}${endpoint}` : "/api/proxy",
    {
      headers: cookie
        ? { Cookie: cookie }
        : { "backend-endpoint": endpoint, "no-cache": "true" },
      cache: "no-store",
    },
  );
  if (!response.ok) throw new Error("開催枠を取得できませんでした。");
  return response.json();
}

export async function changeProgramSlots(
  request: ProgramSlotChangeRequest,
): Promise<ProgramSlotChangeResponse> {
  const response = await fetch("/api/proxy", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "backend-endpoint": endpoint,
    },
    body: JSON.stringify(request),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(
      response.status === 400 && result.details
        ? "日付・時刻・開催回数を確認してください。"
        : result.message || "開催枠を変更できませんでした。",
    );
  return result;
}
