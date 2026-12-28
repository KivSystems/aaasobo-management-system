import { expect, test } from "@playwright/test";
import { ADMIN_STATE } from "../global-setup";

test.use({ storageState: ADMIN_STATE, viewport: { width: 1280, height: 900 } });

test("admin registers and deletes a weekly ALA or Club schedule", async ({
  page,
}, testInfo) => {
  await page.goto("/admins/dashboard");
  await page.getByRole("link", { name: "ALA・クラブアーソボ" }).click();
  await expect(
    page.getByRole("heading", { name: "ALA・クラブアーソボ", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "＋ スケジュール登録" }).click();
  const editor = page.getByRole("region", { name: "開催スケジュールの入力" });
  await editor.getByLabel("曜日", { exact: true }).selectOption("2");
  await editor.getByLabel("開始時刻（JST）").selectOption("15:00");
  await editor.getByLabel("開催種類").selectOption("ALA");
  await expect(
    editor.getByText("毎週火曜日 15:00", { exact: false }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("program-registration.png"),
    fullPage: false,
  });
  await editor.getByRole("button", { name: "登録する" }).click();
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
  if (!process.env.CI)
    await page.screenshot({
      path: testInfo.outputPath("program-list.png"),
      fullPage: false,
    });
  await expect(
    row.getByRole("button", { name: "編集", exact: true }),
  ).toHaveCount(0);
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
