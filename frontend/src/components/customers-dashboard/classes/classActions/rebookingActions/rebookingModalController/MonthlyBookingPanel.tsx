"use client";

import { useState } from "react";
import type { MonthlyClassSelectionOption } from "@shared/schemas/monthlyClassSelection";
import ActionButton from "@/components/elements/buttons/actionButton/ActionButton";
import { useLanguage } from "@/contexts/LanguageContext";
import { useRouter } from "next/navigation";
import { confirmMonthlyClassSelection } from "@/app/actions/monthlyClassSelection";
import styles from "./MonthlyBookingPanel.module.scss";

export default function MonthlyBookingPanel({
  options,
  customerId,
  canConfirm,
}: {
  options: MonthlyClassSelectionOption[];
  customerId: number;
  canConfirm: boolean;
}) {
  const { language } = useLanguage();
  const router = useRouter();
  const ja = language === "ja";
  const [selectedKey, setSelectedKey] = useState("");
  const [dates, setDates] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<"saved" | "changed" | "error" | null>(
    null,
  );
  const key = (option: MonthlyClassSelectionOption) =>
    `${option.month}:${option.recurringClassId}`;
  const option =
    options.find((item) => key(item) === selectedKey) ??
    options.find(
      (item) => !item.confirmed && item.month === options.at(-1)?.month,
    ) ??
    options.find((item) => item.month === options.at(-1)?.month) ??
    options[0];

  const locale = ja ? "ja-JP" : "en-US";
  const formatter = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
    timeZoneName: "short",
  });
  const monthFormatter = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    timeZone: "Asia/Tokyo",
  });
  const target = Math.min(option.candidates.length, option.requiredCount);
  const shortage = option.shortageDates.length;

  async function confirm() {
    setSaving(true);
    setNotice(null);
    try {
      const result = await confirmMonthlyClassSelection({
        customerId,
        subscriptionId: option.subscriptionId,
        recurringClassId: option.recurringClassId,
        month: option.month,
        selectedDates: dates,
      });
      setNotice(result);
      if (result !== "error") {
        setDates([]);
        setSelectedKey(key(option));
        router.refresh();
      }
    } catch {
      setNotice("error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className={styles.panel}
      aria-label={ja ? "月2回クラス" : "Twice-monthly classes"}
    >
      <h2>{ja ? "月2回クラスの受講日" : "Twice-monthly class dates"}</h2>
      <label className={styles.month}>
        {ja ? "対象月・レギュラークラス" : "Month and regular class"}
        <select
          value={key(option)}
          disabled={saving}
          onChange={(event) => {
            setSelectedKey(event.target.value);
            setDates([]);
            setNotice(null);
          }}
        >
          {options.map((item) => (
            <option key={key(item)} value={key(item)}>
              {[
                monthFormatter.format(
                  new Date(`${item.month}-01T00:00:00+09:00`),
                ),
                ...item.instructorNames,
                item.childrenNames.join("・"),
              ]
                .filter(Boolean)
                .join(" / ")}
            </option>
          ))}
        </select>
      </label>

      {option.confirmed ? (
        <>
          <h3>{ja ? "確定した受講日" : "Confirmed dates"}</h3>
          <ul className={styles.dateList}>
            {option.selectedDates.map((date) => (
              <li key={date}>{formatter.format(new Date(date))}</li>
            ))}
          </ul>
          {shortage > 0 && (
            <p>
              {ja
                ? `確定時に振替 ${shortage} 回分を登録しました。`
                : `Makeup classes recorded at confirmation: ${shortage}.`}
            </p>
          )}
        </>
      ) : canConfirm ? (
        <>
          <fieldset className={styles.dates}>
            <legend>
              {target
                ? ja
                  ? `受講日を ${target} 日選択`
                  : `Select ${target} class date(s)`
                : ja
                  ? "受講できる候補日はありません"
                  : "No class dates are available"}
            </legend>
            {option.candidates.map((date) => (
              <label key={date} className={styles.date}>
                <input
                  type="checkbox"
                  checked={dates.includes(date)}
                  disabled={
                    saving || (!dates.includes(date) && dates.length >= target)
                  }
                  onChange={({ target }) =>
                    setDates((current) =>
                      target.checked
                        ? [...current, date]
                        : current.filter((value) => value !== date),
                    )
                  }
                />
                <span>{formatter.format(new Date(date))}</span>
              </label>
            ))}
          </fieldset>
          {shortage > 0 && (
            <div className={styles.shortage}>
              <h3>
                {ja
                  ? `候補不足・振替 ${shortage} 回`
                  : `Makeup classes: ${shortage}`}
              </h3>
              <p className={styles.note}>
                {ja
                  ? "次の日付のクラスをキャンセル扱いにし、各日付から180日間、振替予約に使えます。"
                  : "These dates will be recorded as canceled classes and can be rebooked for 180 days from the scheduled dates."}
              </p>
              <ul>
                {option.shortageDates.map((date) => (
                  <li key={date}>{formatter.format(new Date(date))}</li>
                ))}
              </ul>
            </div>
          )}
          <p className={styles.note}>
            {ja
              ? "確定すると選ばなかった枠は開放されます。確定後の日程変更は通常の振替予約から行ってください。"
              : "Unselected slots are released on confirmation. Use makeup booking for later changes."}
          </p>
          <div className={styles.footer}>
            <span>
              {dates.length} / {target}
            </span>
            <ActionButton
              btnText={ja ? "受講日を確定" : "Confirm dates"}
              className="saveBtn"
              onClick={confirm}
              disabled={saving || dates.length !== target}
            />
          </div>
        </>
      ) : (
        <p className={styles.note}>
          {ja
            ? "スタッフが受講日を確定すると、クラス予定表に表示されます。"
            : "Your class dates will appear on the calendar once staff confirm them."}
        </p>
      )}

      {notice === "saved" && (
        <p className={styles.feedback} role="status">
          {ja ? "受講日を確定しました。" : "Dates confirmed."}
        </p>
      )}
      {(notice === "changed" || notice === "error") && (
        <p className={styles.feedback} role="alert">
          {notice === "changed"
            ? ja
              ? "予約状況が変わりました。最新の候補日を確認してください。"
              : "Availability changed. Please review the latest dates."
            : ja
              ? "受講日を確定できませんでした。もう一度お試しください。"
              : "Could not confirm the dates. Please try again."}
        </p>
      )}
    </section>
  );
}
