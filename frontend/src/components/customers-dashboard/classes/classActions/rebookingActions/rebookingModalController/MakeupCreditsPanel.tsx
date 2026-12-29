"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { confirmAlert } from "@/lib/utils/alertUtils";
import styles from "./MakeupCreditsPanel.module.scss";

type CreditKind = "imported" | "granted" | "reduced" | "booked";

type CreditHistory = {
  grants: {
    id: number;
    kind: CreditKind;
    note: string | null;
    expiresAt: string;
  }[];
  history: {
    id: number;
    kind: CreditKind;
    quantity: number;
    expiresAt: string | null;
    createdAt: string;
    adminId: number | null;
    bookingClassId: number | null;
    note: string | null;
  }[];
};

const labels: Record<CreditKind, string> = {
  imported: "初期残数",
  granted: "追加",
  reduced: "削除",
  booked: "振替予約",
};

const displayDate = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const jstDateInput = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const defaultExpiry = () =>
  jstDateInput.format(new Date(Date.now() + 180 * 24 * 60 * 60 * 1000));

export default function MakeupCreditsPanel({
  customerId,
  children,
  onRefresh,
}: {
  customerId: number;
  children: ReactNode;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const [credits, setCredits] = useState<CreditHistory>();
  const [operation, setOperation] = useState<"add" | "remove">("add");
  const [selectedId, setSelectedId] = useState("");
  const grants = credits?.grants ?? [];
  const selected = grants.find((entry) => String(entry.id) === selectedId);
  const [expiryDate, setExpiryDate] = useState(defaultExpiry);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const previousRequest = useRef<{ selection: string; id: string }>(null);
  const headers = {
    "backend-endpoint": `/admins/customer-list/${customerId}/makeup-credits`,
  };

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/proxy", {
          headers: {
            "backend-endpoint": `/admins/customer-list/${customerId}/makeup-credits`,
          },
          signal: abort.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Could not load makeup credits");
        setCredits(await response.json());
      } catch {
        if (!abort.signal.aborted) setError("振替残数を取得できませんでした。");
      }
    }
    void load();
    return () => abort.abort();
  }, [customerId]);

  async function adjust(
    delta: number,
    reason: string,
    grantId?: number,
    expiresOn?: string,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");

    const selection = JSON.stringify([
      customerId,
      delta,
      reason,
      grantId,
      expiresOn,
    ]);
    if (previousRequest.current?.selection !== selection) {
      previousRequest.current = { selection, id: crypto.randomUUID() };
    }

    try {
      const response = await fetch("/api/proxy", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: delta,
          note: reason,
          grantId,
          expiryDate: expiresOn,
          requestId: previousRequest.current.id,
        }),
      });
      if (response.status === 409) {
        setError("変更後の残数を確認してください。");
        return;
      }
      if (!response.ok) throw new Error("Could not save makeup credits");
      setCredits(await response.json());
      setSelectedId("");
      setNote("");
      previousRequest.current = null;
      router.refresh();
      onRefresh();
    } catch {
      setError("振替残数を更新できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!note.trim()) {
      setError("理由を入力してください。");
      return;
    }
    void adjust(1, note.trim(), undefined, expiryDate);
  }

  async function remove(grantId: number) {
    if (!(await confirmAlert("この振替枠を削除しますか？", "ja"))) return;
    await adjust(-1, "管理者による削除", grantId);
  }

  return (
    <>
      {children}
      <section
        className={styles.panel}
        aria-label="振替の追加・削除（管理者専用）"
      >
        <h3>振替の追加・削除（管理者専用）</h3>
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions} role="group" aria-label="振替枠の操作">
          <button
            type="button"
            aria-pressed={operation === "add"}
            disabled={busy}
            onClick={() => {
              setOperation("add");
              setError("");
            }}
          >
            追加
          </button>
          <button
            type="button"
            aria-pressed={operation === "remove"}
            disabled={busy}
            onClick={() => {
              setOperation("remove");
              setError("");
            }}
          >
            削除
          </button>
        </div>
        {operation === "add" ? (
          <form className={styles.form} onSubmit={save}>
            <label className={styles.note}>
              理由
              <input
                required
                maxLength={200}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              有効期限
              <input
                type="date"
                required
                min={jstDateInput.format(new Date())}
                value={expiryDate}
                onChange={(event) => setExpiryDate(event.target.value)}
                disabled={busy}
              />
            </label>
            <button type="submit" disabled={busy}>
              追加
            </button>
          </form>
        ) : (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (selected) void remove(selected.id);
            }}
          >
            <label className={styles.note}>
              削除する振替枠
              <select
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
                disabled={busy || grants.length === 0}
              >
                <option value="">
                  {grants.length
                    ? "選択してください"
                    : "削除できる振替枠がありません"}
                </option>
                {grants.map((grant) => {
                  const source =
                    grant.kind === "imported" ? "移行分" : "管理者調整";
                  return (
                    <option key={grant.id} value={grant.id}>
                      {source} · {displayDate.format(new Date(grant.expiresAt))}
                      まで
                      {grant.note ? ` · ${grant.note}` : ""} · #{grant.id}
                    </option>
                  );
                })}
              </select>
            </label>
            <button
              type="submit"
              className={styles.danger}
              disabled={busy || !selected}
            >
              削除
            </button>
          </form>
        )}
        {credits && (
          <details className={styles.history}>
            <summary>振替残数の履歴</summary>
            {credits.history.length ? (
              <div className={styles.scroll}>
                <table>
                  <thead>
                    <tr>
                      <th>日付</th>
                      <th>操作</th>
                      <th>回数</th>
                      <th>有効期限</th>
                      <th>詳細</th>
                    </tr>
                  </thead>
                  <tbody>
                    {credits.history.map((entry) => (
                      <tr key={entry.id}>
                        <td>{displayDate.format(new Date(entry.createdAt))}</td>
                        <td>{labels[entry.kind]}</td>
                        <td>
                          {entry.quantity > 0 && "+"}
                          {entry.quantity}
                        </td>
                        <td>
                          {entry.expiresAt
                            ? displayDate.format(new Date(entry.expiresAt))
                            : "—"}
                        </td>
                        <td>
                          {entry.kind === "booked"
                            ? `クラス #${entry.bookingClassId}`
                            : entry.note || "—"}
                          {entry.adminId && <>（管理者 #{entry.adminId}）</>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>履歴はまだありません。</p>
            )}
          </details>
        )}
      </section>
    </>
  );
}
