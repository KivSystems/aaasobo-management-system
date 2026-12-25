"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { getTodayInJapanISODate } from "@/lib/utils/dateUtils";
import type {
  SpreadsheetClassChange,
  SpreadsheetClassOption,
  SpreadsheetInstructor,
} from "@shared/schemas/spreadsheetClassChanges";
import styles from "./SpreadsheetClassChanges.module.scss";

const actions = {
  cancel: "カスタマーによるキャンセル",
  absence: "インストラクターの欠席",
  rebook: "振替予約",
};
const isBooked = (row: SpreadsheetClassOption) =>
  ["booked", "rebooked"].includes(row.status);
const time = (date: string) =>
  new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(date));

async function api<T>(
  suffix: string,
  input?: SpreadsheetClassChange,
): Promise<T> {
  const result = await fetch("/api/proxy", {
    method: input ? "POST" : "GET",
    headers: {
      "backend-endpoint": "/admins/spreadsheet-class-changes" + suffix,
      "Content-Type": "application/json",
    },
    body: input ? JSON.stringify(input) : undefined,
  });
  const value = await result.json().catch(() => null);
  if (!result.ok) throw new Error(value?.message || "処理できませんでした。");
  return value;
}

export default function SpreadsheetClassChanges() {
  const [day, setDay] = useState(getTodayInJapanISODate);
  const [action, setAction] = useState<keyof typeof actions>("cancel");
  const [rows, setRows] = useState<SpreadsheetClassOption[]>([]);
  const [instructors, setInstructors] = useState<SpreadsheetInstructor[]>([]);
  const [search, setSearch] = useState("");
  const [classId, setClassId] = useState(0);
  const [instructorId, setInstructorId] = useState(0);
  const [slot, setSlot] = useState("");
  const [children, setChildren] = useState<number[]>([]);
  const [pending, setPending] = useState<SpreadsheetClassChange>();
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    setReady(false);
    api<{
      classes: SpreadsheetClassOption[];
      instructors: SpreadsheetInstructor[];
    }>("?date=" + day)
      .then((data) => {
        if (!current) return;
        setRows(data.classes);
        setInstructors(data.instructors);
        setReady(true);
      })
      .catch((issue: Error) => {
        if (current) setError(issue.message);
      });
    return () => {
      current = false;
    };
  }, [day, refresh]);

  const selected = rows.find((row) => row.id === classId);
  const candidates = rows.filter(
    (row) =>
      (action === "cancel"
        ? isBooked(row)
        : row.rebookableUntil && new Date(row.rebookableUntil) > new Date()) &&
      (
        row.customer.name +
        " " +
        (row.instructor?.nickname ?? "") +
        " " +
        row.customerChildren.map((child) => child.name).join(" ")
      )
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );

  function review(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    const requestId = crypto.randomUUID();
    if (action === "absence") {
      const dateTime = new Date(day + "T" + slot + ":00+09:00").toISOString();
      const affected = rows.find(
        (row) =>
          row.instructor?.id === instructorId &&
          isBooked(row) &&
          row.dateTime === dateTime,
      );
      setPending({
        requestId,
        type: action,
        instructorId,
        dateTime,
        classId: affected?.id ?? null,
        version: affected?.updatedAt ?? null,
      });
    } else if (selected) {
      const source = {
        requestId,
        classId: selected.id,
        version: selected.updatedAt,
      };
      if (action === "cancel") setPending({ ...source, type: action });
      else
        setPending({
          ...source,
          type: action,
          instructorId,
          dateTime: new Date(slot + ":00+09:00").toISOString(),
          childIds: children,
        });
    }
  }

  async function apply() {
    if (!pending || saving) return;
    setSaving(true);
    setError("");
    try {
      await api("", pending);
      setNotice("変更を反映しました。");
      setPending(undefined);
      setClassId(0);
      setChildren([]);
      setRefresh((value) => value + 1);
    } catch (issue) {
      setError(
        issue instanceof Error ? issue.message : "変更を反映できませんでした。",
      );
    } finally {
      setSaving(false);
    }
  }

  const previewClass =
    pending && rows.find((row) => row.id === pending.classId);
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>シートの変更を反映</h1>
          <p>日時はすべて日本時間です。</p>
        </div>
        <Link href="/admins/class-change-history">クラス変更履歴</Link>
      </header>
      {notice && (
        <p role="status" className={styles.success}>
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {pending ? (
        <section className={styles.card}>
          <h2>変更内容を確認</h2>
          <dl className={styles.summary}>
            <dt>操作</dt>
            <dd>{actions[pending.type]}</dd>
            <dt>対象クラス</dt>
            <dd>
              {previewClass
                ? time(previewClass.dateTime) +
                  " " +
                  previewClass.customer.name +
                  " / " +
                  (previewClass.instructor?.nickname ?? "")
                : "予約なし"}
            </dd>
            {pending.type !== "cancel" && (
              <>
                <dt>{pending.type === "absence" ? "欠席する枠" : "振替先"}</dt>
                <dd>
                  {new Intl.DateTimeFormat("ja-JP", {
                    timeZone: "Asia/Tokyo",
                    dateStyle: "long",
                    timeStyle: "short",
                  }).format(new Date(pending.dateTime))}{" "}
                  /{" "}
                  {
                    instructors.find(
                      (person) => person.id === pending.instructorId,
                    )?.nickname
                  }
                </dd>
              </>
            )}
            {pending.type === "rebook" && (
              <>
                <dt>出席するお子様</dt>
                <dd>
                  {previewClass?.customerChildren
                    .filter((child) => pending.childIds.includes(child.id))
                    .map((child) => child.name)
                    .join("、")}
                </dd>
              </>
            )}
          </dl>
          <div className={styles.buttons}>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setPending(undefined);
                setError("");
                setRefresh((value) => value + 1);
              }}
            >
              戻る
            </button>
            <button type="button" disabled={saving} onClick={apply}>
              {saving ? "反映中…" : "変更を反映"}
            </button>
          </div>
        </section>
      ) : (
        <form className={styles.card} onSubmit={review}>
          <div className={styles.fields}>
            <label>
              変更の種類
              <select
                value={action}
                onChange={(event) => {
                  setAction(event.target.value as keyof typeof actions);
                  setClassId(0);
                  setSlot("");
                  setChildren([]);
                  setError("");
                }}
              >
                {Object.entries(actions).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {action === "absence" ? "欠席日" : "元のクラスの日付"}
              <input
                type="date"
                value={day}
                required
                onChange={(event) => {
                  setReady(false);
                  setDay(event.target.value);
                  setClassId(0);
                }}
              />
            </label>
          </div>
          {action !== "absence" && (
            <>
              <label>
                クラスを絞り込む
                <input
                  type="search"
                  placeholder="お客様・お子様・講師の名前"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setClassId(0);
                  }}
                />
              </label>
              <label>
                対象クラス
                <select
                  value={classId || ""}
                  required
                  onChange={(event) => {
                    const id = Number(event.target.value);
                    setClassId(id);
                    setChildren(
                      rows
                        .find((row) => row.id === id)
                        ?.classAttendance.map(
                          ({ children: child }) => child.id,
                        ) ?? [],
                    );
                  }}
                >
                  <option value="">
                    {ready ? "クラスを選択" : "読み込み中…"}
                  </option>
                  {candidates.map((row) => (
                    <option key={row.id} value={row.id}>
                      {time(row.dateTime)} · {row.customer.name} ·{" "}
                      {row.instructor?.nickname ?? "講師未設定"}
                      {isBooked(row) ? "" : "（キャンセル済み）"}
                    </option>
                  ))}
                </select>
              </label>
              {ready && !candidates.length && <p>対象のクラスがありません。</p>}
            </>
          )}
          {action !== "cancel" && (
            <div className={styles.fields}>
              <label>
                インストラクター
                <select
                  value={instructorId || ""}
                  required
                  onChange={(event) =>
                    setInstructorId(Number(event.target.value))
                  }
                >
                  <option value="">インストラクターを選択</option>
                  {instructors.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.nickname}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {action === "absence" ? "欠席の時間" : "振替先の日時"}
                <input
                  type={action === "absence" ? "time" : "datetime-local"}
                  value={slot}
                  onChange={(event) => setSlot(event.target.value)}
                  required
                />
              </label>
            </div>
          )}
          {action === "rebook" && selected && (
            <fieldset>
              <legend>出席するお子様</legend>
              {selected.customerChildren.map((child) => (
                <label className={styles.child} key={child.id}>
                  <input
                    type="checkbox"
                    checked={children.includes(child.id)}
                    onChange={(event) =>
                      setChildren(
                        event.target.checked
                          ? [...children, child.id]
                          : children.filter((id) => id !== child.id),
                      )
                    }
                  />
                  {child.name}
                </label>
              ))}
            </fieldset>
          )}
          <div className={styles.buttons}>
            <button
              type="submit"
              disabled={!ready || (action === "rebook" && !children.length)}
            >
              変更を確認
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
