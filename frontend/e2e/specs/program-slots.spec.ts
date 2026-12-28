import { expect, test } from "@playwright/test";
import { ADMIN_STATE } from "../global-setup";

test.use({ storageState: ADMIN_STATE, viewport: { width: 1280, height: 900 } });

test("admin registers and deletes a weekly ALA or Club schedule", async ({
  page,
  browser,
}, testInfo) => {
  await page.goto("/admins/dashboard");
  await page.getByRole("link", { name: "ALA・クラブアーソボ" }).click();
  await expect(
    page.getByRole("heading", { name: "ALA・クラブアーソボ", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("毎週の開催スケジュールを登録します。時刻は日本時間です。"),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      "登録した曜日・時刻は、毎週講師カレンダーに表示され、通常・振替予約の候補から除外されます。",
    ),
  ).toHaveCount(0);
  await expect(
    page.getByRole("columnheader", { name: "開始時刻（JST）" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "＋ スケジュール登録" }).click();
  const registration = page.getByRole("region", {
    name: "開催スケジュールの入力",
  });
  await registration.getByLabel("曜日", { exact: true }).selectOption("2");
  await registration.getByLabel("開始時刻（JST）").selectOption("15:00");
  await registration.getByLabel("種類").selectOption("ALA");
  await expect(
    registration.getByRole("button", { name: "登録", exact: true }),
  ).toBeDisabled();
  await registration.getByLabel("クラス名").fill("Story Time");
  await expect(
    registration.getByText("既存予約との重複がある場合は登録できません。", {
      exact: false,
    }),
  ).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("program-registration.png"),
    fullPage: false,
  });
  await registration.getByRole("button", { name: "登録", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText(
    "開催スケジュールを登録しました。",
  );
  await page.reload();
  const row = page
    .getByRole("row")
    .filter({ hasText: "火曜日" })
    .filter({ hasText: "15:00" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("ALA");
  await expect(row).toContainText("Story Time");
  if (!process.env.CI)
    await page.screenshot({
      path: testInfo.outputPath("program-list.png"),
      fullPage: false,
    });
  await expect(
    row.getByRole("button", { name: "編集", exact: true }),
  ).toHaveCount(0);
  // Confirm an imported class name in a real instructor session (not admin).
  const instructor = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1440, height: 1000 },
    timezoneId: "Asia/Tokyo",
    locale: "en-US",
  });
  try {
    const calendar = await instructor.newPage();
    await calendar.goto("/instructors/login");
    await calendar.locator("#email").fill("in0001@example.com");
    await calendar.locator("#password").fill("Temp-in0001");
    await calendar.getByRole("button", { name: "Login" }).click();
    await expect(calendar).toHaveURL(/\/instructors\/(?!login)/);
    await calendar.goto("/instructors/class-schedule");
    await expect(calendar.locator(".fc-next-button")).toBeVisible();
    // The fixtures begin near today; next week has both weekly rules.
    await calendar.locator(".fc-next-button").click();
    const club = calendar.getByText("CA Arts and Crafts", { exact: false });
    const ala = calendar.getByText("ALA English Reading", { exact: false });
    await expect(club).toBeVisible();
    await expect(ala).toBeVisible();
    await expect(
      calendar.locator(".fc-event").filter({ hasText: "CA Arts and Crafts" }),
    ).toHaveCSS("background-color", "rgb(240, 228, 243)");
    await expect(
      calendar.locator(".fc-event").filter({ hasText: "ALA English Reading" }),
    ).toHaveCSS("background-color", "rgb(222, 243, 242)");
    await club.scrollIntoViewIfNeeded();
    await calendar.screenshot({
      path: testInfo.outputPath("program-instructor-calendar.png"),
      fullPage: false,
    });
  } finally {
    await instructor.close();
  }
  const adminCalendar = await browser.newContext({
    storageState: ADMIN_STATE,
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1440, height: 1000 },
    timezoneId: "Asia/Tokyo",
  });
  try {
    const calendar = await adminCalendar.newPage();
    await calendar.goto("/admins/instructor-list");
    await calendar.getByRole("link", { name: "Rosemary", exact: true }).click();
    await calendar
      .getByRole("button", { name: "クラスカレンダー", exact: true })
      .click();
    await expect(calendar.locator(".fc-next-button")).toBeVisible();
    await calendar.locator(".fc-next-button").click();
    const club = calendar
      .locator(".fc-event")
      .filter({ hasText: "CA Arts and Crafts" });
    const ala = calendar
      .locator(".fc-event")
      .filter({ hasText: "ALA English Reading" });
    await expect(club).toHaveCSS("background-color", "rgb(240, 228, 243)");
    await expect(ala).toHaveCSS("background-color", "rgb(222, 243, 242)");
    await club.scrollIntoViewIfNeeded();
    await calendar.screenshot({
      path: testInfo.outputPath("program-admin-calendar.png"),
      fullPage: false,
    });
  } finally {
    await adminCalendar.close();
  }
  await row.getByRole("button", { name: /を削除$/ }).click();
  const confirmation = page.getByRole("region", {
    name: "開催スケジュールの削除確認",
  });
  await confirmation.getByRole("button", { name: "キャンセル" }).click();
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: /を削除$/ }).click();
  await confirmation.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "開催スケジュールを削除しました。",
  );
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
});
