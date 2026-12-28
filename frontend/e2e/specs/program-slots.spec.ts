import { expect, test } from "@playwright/test";
import { ADMIN_STATE } from "../global-setup";

test.use({ storageState: ADMIN_STATE, viewport: { width: 1280, height: 900 } });

const dateAfter = (days: number) =>
  new Date(Date.now() + (days * 24 + 9) * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

test("admin registers, edits and removes a weekly ALA or Club series", async ({
  page,
}, testInfo) => {
  await page.goto("/admins/dashboard");
  await page.getByRole("link", { name: "ALA・クラブアーソボ" }).click();
  await expect(
    page.getByRole("heading", { name: "ALA・クラブアーソボ開催枠" }),
  ).toBeVisible();

  await page.getByLabel("講師", { exact: true }).selectOption({ index: 1 });
  const selectedInstructor = await page
    .getByLabel("講師", { exact: true })
    .inputValue();
  await page.getByRole("button", { name: "＋ 開催枠を登録" }).click();
  const editor = page.getByRole("region", { name: "開催枠の入力" });
  const first = dateAfter(14);
  const last = dateAfter(28);
  await editor.getByLabel("開始日（初回）").fill(first);
  await editor.getByLabel("終了日（最終回）").fill(last);
  await editor.getByLabel("開始時刻（JST）").selectOption("15:00");
  await editor.getByLabel("開催種類").selectOption("ALA");
  await expect(editor.getByText("3回・毎週", { exact: false })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("program-registration.png"),
    fullPage: false,
  });
  await editor.getByRole("button", { name: "登録する" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "3件の開催枠を登録しました。",
  );

  await page.reload();
  await page
    .getByLabel("講師", { exact: true })
    .selectOption(selectedInstructor);
  const row = page
    .getByRole("row")
    .filter({ hasText: `${first} 〜 ${last}` })
    .filter({ hasText: "15:00" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("3回");
  if (!process.env.CI)
    await page.screenshot({
      path: testInfo.outputPath("program-list.png"),
      fullPage: false,
    });
  await row.getByRole("button", { name: "まとめて編集" }).click();
  await editor.getByLabel("開催種類").selectOption("CLUB");
  await editor.getByLabel("開始時刻（JST）").selectOption("15:30");
  await editor.getByRole("button", { name: "変更を保存" }).click();
  await expect(page.getByRole("status")).toHaveText("開催枠を変更しました。");

  const edited = page
    .getByRole("row")
    .filter({ hasText: `${first} 〜 ${last}` })
    .filter({ hasText: "15:30" });
  await expect(edited).toContainText("クラブアーソボ");
  await edited.getByText("個別開催日").click();
  await edited
    .getByRole("button", { name: "削除", exact: true })
    .nth(1)
    .click();
  const confirmation = page.getByRole("region", { name: "開催枠の削除確認" });
  await expect(confirmation).toContainText("1回");
  await confirmation.getByRole("button", { name: "削除する" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "1件の開催枠を削除しました。",
  );

  // Removing one occurrence splits the two remaining dates, both still editable.
  for (const date of [first, last]) {
    const single = page
      .getByRole("row")
      .filter({ hasText: date })
      .filter({ hasText: "15:30" });
    await expect(single).toHaveCount(1);
    await single.getByRole("button", { name: "削除", exact: true }).click();
    await confirmation.getByRole("button", { name: "削除する" }).click();
    await expect(page.getByRole("status")).toHaveText(
      "1件の開催枠を削除しました。",
    );
    await expect(single).toHaveCount(0);
  }
  await page.reload();
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: first })
      .filter({ hasText: "15:30" }),
  ).toHaveCount(0);
});
