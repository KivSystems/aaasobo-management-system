"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { TrashIcon } from "@heroicons/react/24/outline";
import type {
  ProgramSchedule,
  ProgramSlotChangeRequest,
  ProgramSlotsResponse,
} from "@shared/schemas/programSlots";
import { changeProgramSlots, getProgramSlots } from "@/lib/api/programSlotsApi";
import styles from "./ProgramSlotManagement.module.scss";

const DAYS = ["日", "月", "火", "水", "木", "金", "土"];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
const PROGRAM_LABELS = { ALA: "ALA", CLUB: "クラブアーソボ" };
const TIMES = Array.from(
  { length: 48 },
  (_, index) =>
    `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`,
);
type ScheduleRow = ProgramSlotsResponse["schedules"][number];

export default function ProgramSlotManagement({
  initialData,
}: {
  initialData: ProgramSlotsResponse;
}) {
  const [data, setData] = useState(initialData);
  const [registration, setRegistration] = useState<ProgramSchedule | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<ScheduleRow | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const panelOpen = Boolean(registration || deleteTarget);
  useEffect(() => {
    if (panelOpen)
      document
        .getElementById("program-slot-panel")
        ?.scrollIntoView({ block: "nearest" });
  }, [panelOpen]);

  const schedules = useMemo(
    () =>
      [...data.schedules].sort(
        (a, b) =>
          WEEKDAYS.indexOf(a.weekday) - WEEKDAYS.indexOf(b.weekday) ||
          a.startTime.localeCompare(b.startTime) ||
          a.instructorName.localeCompare(b.instructorName),
      ),
    [data.schedules],
  );

  function openCreate() {
    setError("");
    setNotice("");
    setRegistration({
      instructorId: data.instructors[0]?.id || 0,
      program: "ALA",
      name: "",
      weekday: 1,
      startTime: "17:00",
    });
  }

  function updateRegistration(update: Partial<ProgramSchedule>) {
    setRegistration((current) =>
      current ? { ...current, ...update } : current,
    );
  }

  async function refresh() {
    setError("");
    setPending(true);
    try {
      setData(await getProgramSlots());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "一覧の更新に失敗しました。",
      );
    } finally {
      setPending(false);
    }
  }

  async function save(request: ProgramSlotChangeRequest, successText: string) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await changeProgramSlots(request);
      setRegistration(null);
      setDeleteTarget(null);
      setNotice(successText);
      try {
        setData(await getProgramSlots());
      } catch {
        setError(
          "保存しましたが一覧を更新できませんでした。再読み込みしてください。",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "変更できませんでした。");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!registration) return;
    void save({ schedule: registration }, "開催スケジュールを登録しました。");
  }

  return (
    <div className={styles.container}>
      <div className={styles.heading}>
        <div>
          <h1>ALA・クラブアーソボ</h1>
        </div>
        <button
          className={styles.primary}
          onClick={openCreate}
          disabled={pending || panelOpen || !data.instructors.length}
        >
          ＋ スケジュール登録
        </button>
      </div>
      {data.legacySlotCount > 0 && (
        <p className={styles.hint}>
          旧形式の日別開催枠が{data.legacySlotCount}
          件あります。予約できない枠として保持しています。週次スケジュールへの変換はインポートデータで行ってください。
        </p>
      )}
      {!panelOpen && error && (
        <p role="alert" className={styles.error}>
          {error}{" "}
          <button
            className={styles.textButton}
            onClick={refresh}
            disabled={pending}
          >
            再読み込み
          </button>
        </p>
      )}
      {notice && (
        <p role="status" className={styles.notice}>
          {notice}
        </p>
      )}

      {registration && (
        <section
          className={styles.panel}
          id="program-slot-panel"
          aria-label="開催スケジュールの入力"
        >
          <h2>開催スケジュールを登録</h2>
          <form onSubmit={submit}>
            <div className={styles.fields}>
              <label>
                担当講師
                <select
                  aria-label="担当講師"
                  required
                  value={registration.instructorId || ""}
                  onChange={(e) =>
                    updateRegistration({ instructorId: Number(e.target.value) })
                  }
                >
                  <option value="" disabled>
                    講師を選択
                  </option>
                  {data.instructors.map((instructor) => (
                    <option key={instructor.id} value={instructor.id}>
                      {instructor.nickname}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                開催種類
                <select
                  aria-label="開催種類"
                  value={registration.program}
                  onChange={(e) =>
                    updateRegistration({
                      program: e.target.value as ProgramSchedule["program"],
                    })
                  }
                >
                  <option value="ALA">ALA</option>
                  <option value="CLUB">クラブアーソボ</option>
                </select>
              </label>
              <label>
                クラス名
                <input
                  aria-label="クラス名"
                  required
                  maxLength={200}
                  value={registration.name}
                  onChange={(e) => updateRegistration({ name: e.target.value })}
                />
              </label>
              <label>
                曜日
                <select
                  aria-label="曜日"
                  value={registration.weekday}
                  onChange={(e) =>
                    updateRegistration({ weekday: Number(e.target.value) })
                  }
                >
                  {WEEKDAYS.map((day) => (
                    <option key={day} value={day}>
                      {DAYS[day]}曜日
                    </option>
                  ))}
                </select>
              </label>
              <label>
                開始時刻（JST）
                <select
                  aria-label="開始時刻（JST）"
                  value={registration.startTime}
                  onChange={(e) =>
                    updateRegistration({ startTime: e.target.value })
                  }
                >
                  {TIMES.map((time) => (
                    <option key={time} value={time}>
                      {time}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className={styles.hint}>
              毎週{DAYS[registration.weekday]}曜日 {registration.startTime}
              （25分）。既存予約との重複がある場合は登録できません。
            </p>
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondary}
                disabled={pending}
                onClick={() => {
                  setRegistration(null);
                  setError("");
                }}
              >
                キャンセル
              </button>
              <button
                type="submit"
                className={styles.primary}
                disabled={
                  pending ||
                  !registration.instructorId ||
                  !registration.name.trim()
                }
              >
                {pending ? "登録中…" : "登録する"}
              </button>
            </div>
          </form>
        </section>
      )}

      {deleteTarget && (
        <section
          className={styles.panel}
          id="program-slot-panel"
          aria-label="開催スケジュールの削除確認"
        >
          <h2>開催スケジュールを削除しますか？</h2>
          <p>
            {deleteTarget.instructorName}・{deleteTarget.name}（毎週
            {DAYS[deleteTarget.weekday]}曜日 {deleteTarget.startTime}）
          </p>
          <p className={styles.hint}>
            今後の開催がなくなります。過去の開催記録は残ります。
          </p>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.actions}>
            <button
              className={styles.secondary}
              disabled={pending}
              onClick={() => {
                setDeleteTarget(null);
                setError("");
              }}
            >
              キャンセル
            </button>
            <button
              className={styles.danger}
              disabled={pending}
              onClick={() =>
                void save(
                  { scheduleId: deleteTarget.id },
                  "開催スケジュールを削除しました。",
                )
              }
            >
              {pending ? "削除中…" : "削除する"}
            </button>
          </div>
        </section>
      )}

      <div className={styles.listHeader}>
        <h2>開催スケジュール一覧</h2>
        <span>{schedules.length}件</span>
      </div>
      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>曜日</th>
              <th>開始時刻（JST）</th>
              <th>種類</th>
              <th>クラス名</th>
              <th>担当講師</th>
              <th className={styles.deleteColumn}>削除</th>
            </tr>
          </thead>
          <tbody>
            {schedules.map((row) => (
              <tr key={row.id}>
                <td>{DAYS[row.weekday]}曜日</td>
                <td>{row.startTime}</td>
                <td>
                  <span
                    className={row.program === "ALA" ? styles.ala : styles.club}
                  >
                    {PROGRAM_LABELS[row.program]}
                  </span>
                </td>
                <td>{row.name}</td>
                <td>{row.instructorName}</td>
                <td className={styles.deleteColumn}>
                  <button
                    type="button"
                    className={styles.deleteIcon}
                    aria-label={`${row.instructorName}・${row.name}（${DAYS[row.weekday]}曜日 ${row.startTime}）を削除`}
                    title="削除"
                    disabled={pending || panelOpen}
                    onClick={() => {
                      setError("");
                      setNotice("");
                      setDeleteTarget(row);
                    }}
                  >
                    <TrashIcon aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
            {!schedules.length && (
              <tr>
                <td colSpan={6} className={styles.empty}>
                  開催スケジュールがありません。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
