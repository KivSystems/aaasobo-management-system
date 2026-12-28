"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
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
  const [editor, setEditor] = useState<{
    originalId?: number;
    schedule: ProgramSchedule;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScheduleRow | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const panelOpen = Boolean(editor || deleteTarget);
  useEffect(() => {
    if (panelOpen)
      document
        .getElementById("program-slot-editor")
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
    setEditor({
      schedule: {
        instructorId: data.instructors[0]?.id || 0,
        program: "ALA",
        weekday: 1,
        startTime: "17:00",
      },
    });
  }

  function openEdit(row: ScheduleRow) {
    setError("");
    setNotice("");
    setEditor({
      originalId: row.id,
      schedule: {
        instructorId: row.instructorId,
        program: row.program,
        weekday: row.weekday,
        startTime: row.startTime,
      },
    });
  }

  function updateSchedule(update: Partial<ProgramSchedule>) {
    setEditor((current) =>
      current
        ? { ...current, schedule: { ...current.schedule, ...update } }
        : current,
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
      setEditor(null);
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
    if (!editor) return;
    void save(
      { originalId: editor.originalId, replacement: editor.schedule },
      editor.originalId
        ? "開催スケジュールを変更しました。"
        : "開催スケジュールを登録しました。",
    );
  }

  return (
    <div className={styles.container}>
      <div className={styles.heading}>
        <div>
          <h1>ALA・クラブアーソボ</h1>
          <p>毎週の開催スケジュールを登録します。時刻は日本時間です。</p>
        </div>
        <button
          className={styles.primary}
          onClick={openCreate}
          disabled={pending || panelOpen || !data.instructors.length}
        >
          ＋ スケジュール登録
        </button>
      </div>
      <p className={styles.hint}>
        登録した曜日・時刻は、毎週講師カレンダーに表示され、通常・振替予約の候補から除外されます。
      </p>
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

      {editor && (
        <section
          className={styles.editor}
          id="program-slot-editor"
          aria-label="開催スケジュールの入力"
        >
          <h2>
            {editor.originalId
              ? "開催スケジュールを変更"
              : "開催スケジュールを登録"}
          </h2>
          <form onSubmit={submit}>
            <div className={styles.fields}>
              <label>
                担当講師
                <select
                  aria-label="担当講師"
                  required
                  value={editor.schedule.instructorId || ""}
                  onChange={(e) =>
                    updateSchedule({ instructorId: Number(e.target.value) })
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
                  value={editor.schedule.program}
                  onChange={(e) =>
                    updateSchedule({
                      program: e.target.value as ProgramSchedule["program"],
                    })
                  }
                >
                  <option value="ALA">ALA</option>
                  <option value="CLUB">クラブアーソボ</option>
                </select>
              </label>
              <label>
                曜日
                <select
                  aria-label="曜日"
                  value={editor.schedule.weekday}
                  onChange={(e) =>
                    updateSchedule({ weekday: Number(e.target.value) })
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
                  value={editor.schedule.startTime}
                  onChange={(e) =>
                    updateSchedule({ startTime: e.target.value })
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
              毎週{DAYS[editor.schedule.weekday]}曜日{" "}
              {editor.schedule.startTime}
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
                  setEditor(null);
                  setError("");
                }}
              >
                キャンセル
              </button>
              <button
                type="submit"
                className={styles.primary}
                disabled={pending || !editor.schedule.instructorId}
              >
                {pending
                  ? "保存中…"
                  : editor.originalId
                    ? "変更を保存"
                    : "登録する"}
              </button>
            </div>
          </form>
        </section>
      )}

      {deleteTarget && (
        <section
          className={styles.editor}
          id="program-slot-editor"
          aria-label="開催スケジュールの削除確認"
        >
          <h2>開催スケジュールを削除しますか？</h2>
          <p>
            {deleteTarget.instructorName}・
            {PROGRAM_LABELS[deleteTarget.program]}（毎週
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
                  { originalId: deleteTarget.id },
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
              <th>担当講師</th>
              <th>操作</th>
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
                <td>{row.instructorName}</td>
                <td>
                  <div className={styles.actions}>
                    <button
                      className={styles.secondary}
                      disabled={pending || panelOpen}
                      onClick={() => openEdit(row)}
                    >
                      編集
                    </button>
                    <button
                      className={styles.textButton}
                      disabled={pending || panelOpen}
                      onClick={() => {
                        setError("");
                        setNotice("");
                        setDeleteTarget(row);
                      }}
                    >
                      削除
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!schedules.length && (
              <tr>
                <td colSpan={5} className={styles.empty}>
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
