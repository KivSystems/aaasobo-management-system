"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { getAdminInstructorAvailableSlots } from "@/lib/api/instructorsApi";
import { getTodayInJapanISODate } from "@/lib/utils/dateUtils";
import type {
  SpreadsheetClassChange,
  SpreadsheetClassOption,
  SpreadsheetCustomer,
  SpreadsheetInstructor,
  SpreadsheetChangeResult,
} from "@shared/schemas/spreadsheetClassChanges";
import {
  BATCH_SIZE,
  CHANGE_LABELS,
  type Draft,
  formatClassTime,
  MAX_DRAFTS,
  readDrafts,
} from "./draft";
import styles from "./SpreadsheetClassChanges.module.scss";

type Action = SpreadsheetClassChange["type"];
type Directory = {
  classes: SpreadsheetClassOption[];
  customers: SpreadsheetCustomer[];
  instructors: SpreadsheetInstructor[];
};
const emptyDirectory: Directory = {
  classes: [],
  customers: [],
  instructors: [],
};
const isBooked = (classItem: SpreadsheetClassOption) =>
  ["booked", "rebooked"].includes(classItem.status);
const activeCredit = (classItem: SpreadsheetClassOption) =>
  ["canceledByCustomer", "canceledByInstructor", "canceledByAdmin"].includes(
    classItem.status,
  ) &&
  !!classItem.rebookableUntil &&
  new Date(classItem.rebookableUntil) > new Date();

function mergeById<T extends { id: number }>(previous: T[], current: T[]) {
  return [
    ...new Map(
      [...previous, ...current].map((entry) => [entry.id, entry]),
    ).values(),
  ];
}

async function api<T>(
  suffix: string,
  input?: SpreadsheetClassChange[],
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/proxy", {
    method: input ? "POST" : "GET",
    headers: {
      "backend-endpoint": "/admins/spreadsheet-class-changes" + suffix,
      "content-type": "application/json",
      "no-cache": "no-cache",
    },
    body: input ? JSON.stringify(input) : undefined,
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(
      data?.message || "処理できませんでした。もう一度お試しください。",
    );
  return data;
}

function ClassTime({ at, instructor }: { at: string; instructor?: string }) {
  const { day, weekday, time } = formatClassTime(at);
  return (
    <span className={styles.classTime}>
      <span className={styles.day}>{day}</span>
      <span className={styles.weekday}>{weekday}</span>
      <span className={styles.clock}>{time}</span>
      <span className={styles.teacher}>{instructor ?? "講師未設定"}</span>
    </span>
  );
}

export default function SpreadsheetClassChanges({
  adminId,
}: {
  adminId: number;
}) {
  const key = "aaasobo:class-change-drafts:v1:" + adminId;
  const [directory, setDirectory] = useState<Directory>(emptyDirectory);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [restored, setRestored] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<SpreadsheetCustomer[]>([]);
  const [searching, setSearching] = useState(false);
  const [customerId, setCustomerId] = useState<number>();
  const [classOptions, setClassOptions] = useState<SpreadsheetClassOption[]>(
    [],
  );
  const [loadingClasses, setLoadingClasses] = useState(false);
  const [action, setAction] = useState<Action>("cancel");
  const [classId, setClassId] = useState<number>();
  const [childIds, setChildIds] = useState<number[]>([]);
  const [day, setDay] = useState(getTodayInJapanISODate);
  const [instructorId, setInstructorId] = useState<number>();
  const [destination, setDestination] = useState("");
  const [slots, setSlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  function saveDrafts(next: Draft[]) {
    setDrafts(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  useEffect(() => {
    let alive = true;
    let controller: AbortController | undefined;
    Promise.resolve().then(() => {
      if (!alive) return;
      try {
        const rows = readDrafts(key);
        setDrafts(rows);
        if (rows.length) {
          controller = new AbortController();
          const ids = [...new Set(rows.map(({ change }) => change.classId))];
          api<Directory>(
            "?classes=" + ids.join(","),
            undefined,
            controller.signal,
          )
            .then((data) => {
              if (!alive) return;
              setDirectory((previous) => ({
                classes: mergeById(previous.classes, data.classes),
                customers: mergeById(previous.customers, data.customers),
                instructors: mergeById(previous.instructors, data.instructors),
              }));
            })
            .catch(() => {
              if (alive) setError("下書きのクラス情報を取得できませんでした。");
            });
        }
      } catch {
        setStorageError(true);
      }
      setRestored(true);
    });
    return () => {
      alive = false;
      controller?.abort();
    };
  }, [key]);

  useEffect(() => {
    if (customerId) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setSearching(true);
      try {
        const data = await api<{ customers: SpreadsheetCustomer[] }>(
          "?q=" + encodeURIComponent(query.trim()),
          undefined,
          controller.signal,
        );
        if (!controller.signal.aborted) setMatches(data.customers);
      } catch {
        if (!controller.signal.aborted)
          setError("お客様を検索できませんでした。");
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 180);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [query, customerId]);

  useEffect(() => {
    if (!customerId) return;
    const controller = new AbortController();
    Promise.resolve().then(async () => {
      if (controller.signal.aborted) return;
      setLoadingClasses(true);
      try {
        const data = await api<Directory>(
          "?customerId=" + customerId,
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setClassOptions(data.classes);
        setDirectory((previous) => ({
          classes: mergeById(previous.classes, data.classes),
          customers: mergeById(previous.customers, data.customers),
          instructors: mergeById(previous.instructors, data.instructors),
        }));
      } catch {
        if (!controller.signal.aborted)
          setError("クラスを取得できませんでした。");
      } finally {
        if (!controller.signal.aborted) setLoadingClasses(false);
      }
    });
    return () => controller.abort();
  }, [customerId, refresh]);

  const customer = directory.customers.find(({ id }) => id === customerId);
  const candidates = classOptions.filter(
    (entry) =>
      entry.customerId === customerId &&
      (action === "rebook" ? activeCredit(entry) : isBooked(entry)),
  );
  const source = candidates.find(({ id }) => id === classId);

  useEffect(() => {
    if (action === "cancel" || !source || !instructorId || !day) return;
    let current = true;
    Promise.resolve().then(async () => {
      if (!current) return;
      setLoadingSlots(true);
      try {
        const end = new Date(day + "T00:00:00Z");
        end.setUTCDate(end.getUTCDate() + 1);
        const result = await getAdminInstructorAvailableSlots(
          instructorId,
          day,
          end.toISOString().slice(0, 10),
          true,
        );
        if (!current) return;
        const deadline = source.rebookableUntil
          ? new Date(source.rebookableUntil)
          : null;
        setSlots(
          result.data
            .map(({ dateTime }) => dateTime)
            .filter((dateTime) => {
              const date = new Date(dateTime);
              return (
                date > new Date() &&
                deadline &&
                date <= deadline &&
                !(
                  source.instructor?.id === instructorId &&
                  dateTime === source.dateTime
                )
              );
            }),
        );
      } catch {
        if (current) {
          setSlots([]);
          setError("振替先の空き枠を取得できませんでした。");
        }
      } finally {
        if (current) setLoadingSlots(false);
      }
    });
    return () => {
      current = false;
    };
  }, [action, source, instructorId, day, refresh]);

  function clearSource() {
    setClassId(undefined);
    setChildIds([]);
    setDestination("");
    setSlots([]);
  }

  function chooseCustomer(person: SpreadsheetCustomer) {
    setMatches([]);
    setSearching(false);
    setDirectory((previous) => ({
      ...previous,
      customers: mergeById(previous.customers, [person]),
    }));
    setCustomerId(person.id);
    setError("");
    clearSource();
  }

  function chooseSource(entry: SpreadsheetClassOption) {
    setClassId(entry.id);
    setChildIds(entry.attendeeIds);
    setDestination("");
    setSlots([]);
    setError("");
  }

  function queue(event: FormEvent) {
    event.preventDefault();
    if (!customer || !source || !restored) return;
    setError("");
    setNotice("");
    if (!editing && drafts.length >= MAX_DRAFTS) {
      setError("登録予定は100件まで追加できます。");
      return;
    }
    if (
      drafts.some(
        ({ change }) =>
          change.requestId !== editing && change.classId === source.id,
      )
    ) {
      setError("このクラスはすでに登録予定にあります。");
      return;
    }
    const input = {
      classId: source.id,
      version: source.updatedAt,
      requestId: crypto.randomUUID(),
    };
    let change: SpreadsheetClassChange;
    if (action === "cancel") change = { ...input, type: action };
    else {
      if (!instructorId || !slots.includes(destination) || !childIds.length)
        return;
      if (
        drafts.some(
          ({ change: other }) =>
            other.requestId !== editing &&
            other.type !== "cancel" &&
            other.dateTime === destination &&
            (other.instructorId === instructorId ||
              other.childIds.some((id) => childIds.includes(id))),
        )
      ) {
        setError("この振替先はすでに登録予定にあります。");
        return;
      }
      change = {
        ...input,
        type: action,
        instructorId,
        dateTime: destination,
        childIds,
      };
    }
    const draft: Draft = {
      change,
      customerId: customer.id,
      sourceAt: source.dateTime,
      sourceInstructorId: source.instructor?.id ?? null,
    };
    saveDrafts(
      editing
        ? drafts.map((entry) =>
            entry.change.requestId === editing ? draft : entry,
          )
        : [...drafts, draft],
    );
    setEditing(undefined);
    clearSource();
  }

  function editDraft(draft: Draft) {
    const { change } = draft;
    setReviewing(false);
    setEditing(change.requestId);
    setError("");
    setNotice("");
    setRefresh((value) => value + 1);
    setCustomerId(draft.customerId);
    setAction(change.type);
    setClassId(change.classId);
    setSlots([]);
    if (change.type !== "cancel") {
      setInstructorId(change.instructorId);
      setDay(
        new Date(new Date(change.dateTime).getTime() + 9 * 3600000)
          .toISOString()
          .slice(0, 10),
      );
      setDestination(change.dateTime);
      setChildIds(change.childIds);
    }
  }

  function removeDraft(draft: Draft) {
    saveDrafts(
      drafts.filter(
        ({ change }) => change.requestId !== draft.change.requestId,
      ),
    );
    if (editing === draft.change.requestId) {
      setEditing(undefined);
      clearSource();
    }
    if (drafts.length === 1) setReviewing(false);
  }

  async function apply() {
    if (saving || !drafts.length) return;
    setSaving(true);
    setError("");
    setNotice("");
    let remaining = drafts;
    let applied = 0;
    try {
      for (let offset = 0; offset < drafts.length; offset += BATCH_SIZE) {
        const batch = drafts.slice(offset, offset + BATCH_SIZE);
        const result = await api<{ results: SpreadsheetChangeResult[] }>(
          "/batch",
          batch.map(({ change }) => change),
        );
        const byId = new Map(result.results.map((row) => [row.requestId, row]));
        remaining = remaining.flatMap((draft) => {
          const row = byId.get(draft.change.requestId);
          if (!row) return [draft];
          if (row.applied) {
            applied++;
            return [];
          }
          return [{ ...draft, error: row.message }];
        });
        saveDrafts(remaining);
      }
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "一括登録を再試行してください。",
      );
    } finally {
      if (applied) setNotice(applied + "件の変更を登録しました。");
      if (!remaining.length) setReviewing(false);
      setRefresh((value) => value + 1);
      setSaving(false);
    }
  }

  const teacherName = (id: number | null) =>
    directory.instructors.find((teacher) => teacher.id === id)?.nickname;
  const canQueue =
    !!source &&
    !!customer &&
    restored &&
    !loadingClasses &&
    (action === "cancel" ||
      (slots.includes(destination) && childIds.length > 0 && !loadingSlots));

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>クラス変更一括登録</h1>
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
      {storageError && (
        <p role="alert" className={styles.error}>
          ブラウザーに下書きを保存できません。このページを開いたまま登録してください。
        </p>
      )}
      <div className={reviewing ? styles.reviewLayout : styles.layout}>
        {!reviewing && (
          <form className={styles.card} onSubmit={queue}>
            {customer ? (
              <div className={styles.customer}>
                <div>
                  <strong>お客様・お子様</strong>
                  <p>
                    {customer.name}
                    {customer.children.length > 0 &&
                      " · " +
                        customer.children.map(({ name }) => name).join("、")}
                  </p>
                </div>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    setCustomerId(undefined);
                    setQuery("");
                    setMatches([]);
                    setEditing(undefined);
                    clearSource();
                    setError("");
                  }}
                >
                  変更
                </button>
              </div>
            ) : (
              <div className={styles.findCustomer}>
                <label>
                  お客様・お子様
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="名前で検索"
                  />
                </label>
                <ul className={styles.customerResults}>
                  {matches.map((person) => (
                    <li key={person.id}>
                      <button
                        type="button"
                        onClick={() => chooseCustomer(person)}
                      >
                        <strong>{person.name}</strong>
                        <span>
                          {person.children.map(({ name }) => name).join("、")}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {searching && <p role="status">検索中…</p>}
                {!matches.length && !searching && query && (
                  <p>該当するお客様が見つかりません。</p>
                )}
              </div>
            )}
            <div
              className={styles.actions}
              aria-label="操作の種類"
              role="group"
            >
              {(Object.entries(CHANGE_LABELS) as [Action, string][]).map(
                ([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={action === key}
                    onClick={() => {
                      setAction(key);
                      clearSource();
                      setError("");
                    }}
                  >
                    {label}
                  </button>
                ),
              )}
            </div>
            {customer && (
              <fieldset className={styles.source}>
                <legend>
                  {action === "rebook"
                    ? "振替可能クラス"
                    : "キャンセルするクラス"}
                </legend>
                {loadingClasses && <p role="status">読み込み中…</p>}
                {!loadingClasses && !candidates.length && (
                  <p>対象のクラスがありません。</p>
                )}
                <div className={styles.classList}>
                  {candidates.map((entry) => (
                    <label
                      key={entry.id}
                      className={styles.classRow}
                      data-selected={classId === entry.id}
                    >
                      <input
                        type="radio"
                        name="source"
                        checked={classId === entry.id}
                        onChange={() => chooseSource(entry)}
                      />
                      <span>
                        <ClassTime
                          at={entry.dateTime}
                          instructor={entry.instructor?.nickname}
                        />
                        {action === "rebook" && entry.rebookableUntil && (
                          <small className={styles.deadline}>
                            振替期限{" "}
                            {formatClassTime(entry.rebookableUntil).day}
                          </small>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {source && action !== "cancel" && (
              <fieldset className={styles.destination}>
                <legend>振替先</legend>
                <div className={styles.fields}>
                  <label>
                    日付
                    <input
                      type="date"
                      required
                      min={getTodayInJapanISODate()}
                      value={day}
                      onChange={(event) => {
                        setDay(event.target.value);
                        setDestination("");
                        setSlots([]);
                      }}
                    />
                  </label>
                  <label>
                    講師
                    <select
                      required
                      value={instructorId ?? ""}
                      onChange={(event) => {
                        setInstructorId(
                          Number(event.target.value) || undefined,
                        );
                        setDestination("");
                        setSlots([]);
                      }}
                    >
                      <option value="">講師を選択</option>
                      {directory.instructors.map((teacher) => (
                        <option key={teacher.id} value={teacher.id}>
                          {teacher.nickname}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    時刻
                    <select
                      required
                      disabled={loadingSlots || !instructorId}
                      value={destination}
                      onChange={(event) => setDestination(event.target.value)}
                    >
                      <option value="">
                        {loadingSlots ? "取得中…" : "空き枠を選択"}
                      </option>
                      {slots.map((slot) => (
                        <option key={slot} value={slot}>
                          {formatClassTime(slot).time}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {!loadingSlots && instructorId && day && !slots.length && (
                  <p>この日の空き枠はありません。</p>
                )}
                <fieldset className={styles.children}>
                  <legend>出席するお子様</legend>
                  {customer?.children.map((child) => (
                    <label key={child.id}>
                      <input
                        type="checkbox"
                        checked={childIds.includes(child.id)}
                        onChange={(event) => {
                          setChildIds(
                            event.target.checked
                              ? [...childIds, child.id]
                              : childIds.filter((id) => id !== child.id),
                          );
                        }}
                      />
                      {child.name}
                    </label>
                  ))}
                  {!source.attendeeIds.length && (
                    <small>
                      元のクラスの出席者を確認できないため、選択してください。
                    </small>
                  )}
                </fieldset>
              </fieldset>
            )}
            <button
              className={styles.primary}
              type="submit"
              disabled={!canQueue}
            >
              {editing ? "登録予定を更新" : "登録予定に追加"}
            </button>
          </form>
        )}
        <section className={styles.card} aria-labelledby="draft-heading">
          <h2 id="draft-heading">
            {reviewing ? "変更内容を確認" : "登録予定"}（{drafts.length}件）
          </h2>
          {!!drafts.length ? (
            <ol className={styles.queue}>
              {drafts.map((draft) => {
                const { change } = draft;
                const person = directory.customers.find(
                  ({ id }) => id === draft.customerId,
                );
                const names =
                  change.type !== "cancel"
                    ? person?.children
                        .filter(({ id }) => change.childIds.includes(id))
                        .map(({ name }) => name)
                    : [];
                return (
                  <li
                    key={change.requestId}
                    className={styles.entry}
                    data-kind={change.type}
                  >
                    <div className={styles.entryHeader}>
                      <span className={styles.badge}>
                        {CHANGE_LABELS[change.type]}
                      </span>
                      <div className={styles.entryActions}>
                        <button
                          type="button"
                          className={styles.secondary}
                          disabled={saving}
                          onClick={() => editDraft(draft)}
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          className={styles.remove}
                          disabled={saving}
                          onClick={() => removeDraft(draft)}
                          aria-label="登録予定から削除"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    <strong>
                      {person?.name ?? "お客様 #" + draft.customerId}
                    </strong>
                    <div className={styles.route}>
                      <ClassTime
                        at={draft.sourceAt}
                        instructor={
                          teacherName(draft.sourceInstructorId) ??
                          directory.classes.find(
                            ({ id }) => id === change.classId,
                          )?.instructor?.nickname
                        }
                      />
                      {change.type !== "cancel" && (
                        <>
                          <span className={styles.arrow} aria-label="振替先">
                            →
                          </span>
                          <ClassTime
                            at={change.dateTime}
                            instructor={teacherName(change.instructorId)}
                          />
                        </>
                      )}
                    </div>
                    {!!names?.length && <small>出席 {names.join("、")}</small>}
                    {draft.error && (
                      <p role="alert" className={styles.error}>
                        {draft.error}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className={styles.empty}>
              {restored
                ? "追加した変更がここに表示されます。"
                : "下書きを読み込み中…"}
            </p>
          )}
          <div className={styles.queueFooter}>
            {reviewing && (
              <button
                className={styles.secondary}
                type="button"
                disabled={saving}
                onClick={() => setReviewing(false)}
              >
                戻る
              </button>
            )}
            <button
              className={styles.primary}
              type="button"
              disabled={!drafts.length || saving}
              onClick={() => {
                if (reviewing) void apply();
                else {
                  setReviewing(true);
                  setError("");
                }
              }}
            >
              {saving
                ? "登録中…"
                : reviewing
                  ? "一括登録"
                  : drafts.length + "件の変更を確認"}
            </button>
            {!reviewing && !!drafts.length && !storageError && (
              <small>下書き保存済み</small>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
