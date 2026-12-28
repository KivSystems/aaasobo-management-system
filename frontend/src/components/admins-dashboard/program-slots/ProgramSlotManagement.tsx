"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  MAX_PROGRAM_SLOTS,
  type ProgramSlot,
  type ProgramSchedule,
  type ProgramSlotChangeRequest,
  type ProgramSlotsResponse,
} from "@shared/schemas/programSlots";
import { changeProgramSlots, getProgramSlots } from "@/lib/api/programSlotsApi";
import styles from "./ProgramSlotManagement.module.scss";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAYS = ["日", "月", "火", "水", "木", "金", "土"];
const PROGRAM_LABELS = { ALA: "ALA", CLUB: "クラブアーソボ" };
const TIMES = Array.from(
  { length: 48 },
  (_, index) =>
    `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`,
);
type Slot = ProgramSlotsResponse["slots"][number];

function jst(value: string | Date) {
  return new Date(new Date(value).getTime() + 9 * 60 * 60 * 1000);
}
const dateKey = (value: string | Date) => jst(value).toISOString().slice(0, 10);
const timeKey = (value: string | Date) =>
  jst(value).toISOString().slice(11, 16);
const weekday = (value: string) => DAYS[new Date(value).getUTCDay()];
const countOccurrences = (firstDate: string, lastDate: string) =>
  (Date.parse(lastDate) - Date.parse(firstDate)) / WEEK_MS + 1;

function groupWeeklySlots(slots: Slot[]) {
  const byPattern = new Map<string, Slot[]>();
  for (const slot of slots) {
    const key = [
      slot.instructorId,
      slot.program,
      jst(slot.dateTime).getUTCDay(),
      timeKey(slot.dateTime),
    ].join("/");
    const group = byPattern.get(key) ?? [];
    group.push(slot);
    byPattern.set(key, group);
  }

  const groups: Slot[][] = [];
  for (const pattern of byPattern.values()) {
    pattern.sort((a, b) => a.dateTime.localeCompare(b.dateTime));
    let run: Slot[] = [];
    for (const slot of pattern) {
      const previous = run.at(-1);
      // Gaps are meaningful (e.g. holidays). Never invent an occurrence while editing.
      if (
        previous &&
        (Date.parse(slot.dateTime) - Date.parse(previous.dateTime) !==
          WEEK_MS ||
          run.length >= MAX_PROGRAM_SLOTS)
      ) {
        groups.push(run);
        run = [];
      }
      run.push(slot);
    }
    if (run.length) groups.push(run);
  }
  return groups.sort((a, b) => a[0].dateTime.localeCompare(b[0].dateTime));
}

const originalsOf = (slots: Slot[]): ProgramSlot[] =>
  slots.map(({ instructorId, program, dateTime }) => ({
    instructorId,
    program,
    dateTime,
  }));

export default function ProgramSlotManagement({
  initialData,
}: {
  initialData: ProgramSlotsResponse;
}) {
  const [data, setData] = useState(initialData);
  const [instructorFilter, setInstructorFilter] = useState("");
  const [programFilter, setProgramFilter] = useState("");
  const [editor, setEditor] = useState<{
    originals: Slot[];
    schedule: ProgramSchedule;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Slot[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const today = dateKey(new Date());
  const tomorrow = dateKey(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const panelOpen = Boolean(editor || deleteTarget);
  useEffect(() => {
    if (panelOpen)
      document
        .getElementById("program-slot-editor")
        ?.scrollIntoView({ block: "nearest" });
  }, [panelOpen]);

  const groups = useMemo(
    () =>
      groupWeeklySlots(
        data.slots.filter(
          (slot) =>
            (!instructorFilter ||
              String(slot.instructorId) === instructorFilter) &&
            (!programFilter || slot.program === programFilter),
        ),
      ),
    [data.slots, instructorFilter, programFilter],
  );

  const editCount = editor
    ? countOccurrences(editor.schedule.firstDate, editor.schedule.lastDate)
    : 0;
  const validRange =
    Number.isInteger(editCount) &&
    editCount > 0 &&
    editCount <= MAX_PROGRAM_SLOTS;

  function openCreate() {
    setError("");
    setNotice("");
    setEditor({
      originals: [],
      schedule: {
        instructorId: Number(instructorFilter) || data.instructors[0]?.id || 0,
        program: programFilter === "CLUB" ? "CLUB" : "ALA",
        firstDate: tomorrow,
        lastDate: tomorrow,
        startTime: "17:00",
      },
    });
  }

  function openEdit(slots: Slot[]) {
    setError("");
    setNotice("");
    setEditor({
      originals: slots,
      schedule: {
        instructorId: slots[0].instructorId,
        program: slots[0].program,
        firstDate: dateKey(slots[0].dateTime),
        lastDate: dateKey(slots.at(-1)!.dateTime),
        startTime: timeKey(slots[0].dateTime),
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
          "保存しましたが一覧を更新できませんでした。「再読み込み」で更新してください。",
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
    if (!editor || !validRange) return;
    void save(
      {
        originals: originalsOf(editor.originals),
        replacement: editor.schedule,
      },
      editor.originals.length
        ? "開催枠を変更しました。"
        : `${editCount}件の開催枠を登録しました。`,
    );
  }

  function askDelete(slots: Slot[]) {
    setEditor(null);
    setError("");
    setNotice("");
    setDeleteTarget(slots);
  }

  return (
    <div className={styles.container}>
      <div className={styles.heading}>
        <div>
          <h1>ALA・クラブアーソボ開催枠</h1>
          <p>
            講師カレンダーに表示する開催枠を登録・変更します。時刻は日本時間です。
          </p>
        </div>
        <button
          className={styles.primary}
          onClick={openCreate}
          disabled={pending || panelOpen || !data.instructors.length}
        >
          ＋ 開催枠を登録
        </button>
      </div>
      <p className={styles.hint}>
        毎週開催する場合は開始日から終了日までを指定すると、指定曜日に一括登録できます。登録した開催枠は通常・振替予約の候補から除外されます。
      </p>
      <div className={styles.filters}>
        <label>
          講師
          <select
            aria-label="講師"
            value={instructorFilter}
            onChange={(event) => setInstructorFilter(event.target.value)}
          >
            <option value="">すべての講師</option>
            {data.instructors.map((instructor) => (
              <option key={instructor.id} value={instructor.id}>
                {instructor.nickname}
              </option>
            ))}
          </select>
        </label>
        <label>
          種類
          <select
            aria-label="種類"
            value={programFilter}
            onChange={(event) => setProgramFilter(event.target.value)}
          >
            <option value="">すべて</option>
            <option value="ALA">ALA</option>
            <option value="CLUB">クラブアーソボ</option>
          </select>
        </label>
        <button
          className={styles.secondary}
          onClick={refresh}
          disabled={pending}
        >
          再読み込み
        </button>
      </div>
      {!editor && !deleteTarget && error && (
        <p role="alert" className={styles.error}>
          {error}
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
          aria-label="開催枠の入力"
        >
          <h2>
            {editor.originals.length
              ? `${editor.originals.length}件の開催枠を変更`
              : "開催枠を登録"}
          </h2>
          <form onSubmit={submit}>
            <div className={styles.fields}>
              <label>
                担当講師
                <select
                  required
                  aria-label="担当講師"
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
                開始日（初回）
                <input
                  type="date"
                  min={today}
                  required
                  aria-label="開始日（初回）"
                  value={editor.schedule.firstDate}
                  onChange={(e) => {
                    const firstDate = e.target.value;
                    const oldCount =
                      Number.isInteger(editCount) && editCount > 0
                        ? editCount
                        : 1;
                    const date = new Date(
                      Date.parse(firstDate) + (oldCount - 1) * WEEK_MS,
                    );
                    updateSchedule({
                      firstDate,
                      lastDate: Number.isNaN(date.getTime())
                        ? ""
                        : date.toISOString().slice(0, 10),
                    });
                  }}
                />
              </label>
              <label>
                終了日（最終回）
                <input
                  type="date"
                  min={editor.schedule.firstDate}
                  required
                  aria-label="終了日（最終回）"
                  value={editor.schedule.lastDate}
                  onChange={(e) => updateSchedule({ lastDate: e.target.value })}
                />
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
              {validRange
                ? `${editCount}回・毎週${weekday(editor.schedule.firstDate)}曜日（各25分）。1回の開催は開始日と終了日を同じ日に設定してください。`
                : "開始日と終了日を同じ曜日に設定してください（1〜104回）。"}
            </p>
            {validRange && (
              <p className={styles.hint}>
                終了日以降の枠は自動登録されません。既存予約との重複があれば変更全体を中止します。
              </p>
            )}
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  setEditor(null);
                  setError("");
                }}
                disabled={pending}
              >
                キャンセル
              </button>
              <button
                type="submit"
                className={styles.primary}
                disabled={
                  pending || !validRange || !editor.schedule.instructorId
                }
              >
                {pending
                  ? "保存中…"
                  : editor.originals.length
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
          aria-label="開催枠の削除確認"
        >
          <h2>開催枠を削除しますか？</h2>
          <p>
            {deleteTarget[0].instructorName}・
            {PROGRAM_LABELS[deleteTarget[0].program]}（
            {dateKey(deleteTarget[0].dateTime)}〜
            {dateKey(deleteTarget.at(-1)!.dateTime)}、
            {timeKey(deleteTarget[0].dateTime)}、{deleteTarget.length}回）
          </p>
          <p className={styles.hint}>
            削除した枠は、通常の空き枠であれば再び予約可能になります。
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
                  { originals: originalsOf(deleteTarget) },
                  `${deleteTarget.length}件の開催枠を削除しました。`,
                )
              }
            >
              {pending ? "削除中…" : "削除する"}
            </button>
          </div>
        </section>
      )}

      <div className={styles.listHeader}>
        <h2>今後の開催枠</h2>
        <span>{groups.reduce((sum, group) => sum + group.length, 0)}回</span>
      </div>
      <p className={styles.hint}>
        同じ講師・種類・曜日・時間の連続開催枠をまとめて表示しています。個別開催日の変更・削除もできます。
      </p>
      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>種類</th>
              <th>担当講師</th>
              <th>開催日時（JST）</th>
              <th>回数</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => {
              const first = group[0];
              const last = group.at(-1)!;
              return (
                <tr key={`${first.instructorId}-${first.dateTime}`}>
                  <td>
                    <span
                      className={
                        first.program === "ALA" ? styles.ala : styles.club
                      }
                    >
                      {PROGRAM_LABELS[first.program]}
                    </span>
                  </td>
                  <td>{first.instructorName}</td>
                  <td>
                    {dateKey(first.dateTime)}
                    {group.length > 1 ? ` 〜 ${dateKey(last.dateTime)}` : ""}
                    <span className={styles.weekday}>
                      {weekday(dateKey(first.dateTime))}曜{" "}
                      {timeKey(first.dateTime)}
                    </span>
                    {group.length > 1 && (
                      <details className={styles.dates}>
                        <summary>個別開催日</summary>
                        {group.map((slot) => (
                          <div key={slot.dateTime} className={styles.dateItem}>
                            <span>{dateKey(slot.dateTime)}</span>
                            <button
                              className={styles.textButton}
                              disabled={pending || !!editor || !!deleteTarget}
                              onClick={() => openEdit([slot])}
                            >
                              編集
                            </button>
                            <button
                              className={styles.textButton}
                              disabled={pending || !!editor || !!deleteTarget}
                              onClick={() => askDelete([slot])}
                            >
                              削除
                            </button>
                          </div>
                        ))}
                      </details>
                    )}
                  </td>
                  <td>{group.length}回</td>
                  <td>
                    <div className={styles.actions}>
                      <button
                        className={styles.secondary}
                        disabled={pending || !!editor || !!deleteTarget}
                        onClick={() => openEdit(group)}
                      >
                        {group.length > 1 ? "まとめて編集" : "編集"}
                      </button>
                      <button
                        className={styles.textButton}
                        disabled={pending || !!editor || !!deleteTarget}
                        onClick={() => askDelete(group)}
                      >
                        {group.length > 1 ? "まとめて削除" : "削除"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {!groups.length && (
              <tr>
                <td colSpan={5} className={styles.empty}>
                  該当する開催枠がありません。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
