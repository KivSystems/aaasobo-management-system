import { expect, test } from "@playwright/test";
import { ADMIN_STATE } from "../global-setup";

test.use({
  storageState: ADMIN_STATE,
  viewport: { width: 1280, height: 900 },
  timezoneId: "Asia/Tokyo",
});

test("admin class calendar shows named programs and retains the calendar when reselecting the current instructor", async ({
  page,
}) => {
  await page.goto("/admins/calendar");
  await expect(page.getByText("インストラクター：Rosemary")).toBeVisible();
  await expect(page.locator(".fc .fc-next-button")).toBeVisible();
  await page.locator(".fc .fc-next-button").click();

  const club = page
    .locator(".fc-event")
    .filter({ hasText: "CA Arts and Crafts" });
  const ala = page
    .locator(".fc-event")
    .filter({ hasText: "ALA English Reading" });
  await expect(club).toHaveCSS("background-color", "rgb(252, 229, 205)");
  await expect(ala).toHaveCSS("background-color", "rgb(236, 229, 247)");
  const title = await page.locator(".fc-toolbar-title").innerText();

  await page.getByPlaceholder("インストラクターを検索...").fill("Rosemary");
  await page
    .locator("li")
    .filter({ hasText: /^Rosemary$/ })
    .click();
  await page.getByRole("button", { name: "カレンダーを表示" }).click();
  await expect(page.locator(".fc-toolbar-title")).toHaveText(title);
  await expect(club).toBeVisible();
  await expect(ala).toBeVisible();

  await club.click();
  await expect(page).toHaveURL(/\/admins\/calendar$/);
  await page.getByRole("button", { name: "次のインストラクター" }).click();
  await expect(page.getByText("インストラクター：Rosemary")).toHaveCount(0);
  await expect(page.locator(".fc")).toBeVisible();
  await page.getByRole("button", { name: "前のインストラクター" }).click();
  await expect(page.getByText("インストラクター：Rosemary")).toBeVisible();
  await page.locator(".fc .fc-next-button").click();
  await expect(club).toBeVisible();

  await page.locator(".fc-dayGridMonth-button").click();
  await expect(page.locator(".fc-dayGridMonth-view")).toBeVisible();
  await page.locator(".fc-timeGridWeek-button").click();
  await expect(page.locator(".fc-timeGridWeek-view")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("カレンダーの表示を選択").selectOption("timeGridDay");
  await expect(page.locator(".fc-timeGridDay-view")).toBeVisible();
  await page.getByLabel("カレンダーの表示を選択").selectOption("timeGridWeek");
  await expect(page.locator(".fc-timeGridWeek-view")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });

  await page
    .locator(".fc-event")
    .filter({ hasText: "予約済み" })
    .first()
    .click();
  await expect(page).toHaveURL(/\/admins\/calendar\/1\/class-schedule\/\d+/);
});
