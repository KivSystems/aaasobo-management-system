"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./MakeupCreditsPanel.module.scss";

type CreditKind = "imported" | "granted" | "reduced" | "booked";

type CreditHistory = {
  remaining: number;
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
  reduced: "減算",
  booked: "振替予約",
};

const displayDate = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export default function MakeupCreditsPanel({
  customerId,
}: {
  customerId: number;
}) {
  const router = useRouter();
  const [credits, setCredits] = useState<CreditHistory>();
  const [direction, setDirection] = useState("add");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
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

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const delta = Number(quantity) * (direction === "add" ? 1 : -1);
    if (!credits || !Number.isInteger(delta) || delta === 0 || !note.trim()) {
      setError("回数と理由を入力してください。");
      return;
    }
    setBusy(true);
    setSaved(false);
    setError("");

    const selection = JSON.stringify([customerId, delta, note.trim()]);
    if (previousRequest.current?.selection !== selection) {
      previousRequest.current = { selection, id: crypto.randomUUID() };
    }

    try {
      const response = await fetch("/api/proxy", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          quantity: delta,
          note: note.trim(),
          requestId: previousRequest.current.id,
        }),
      });
      if (response.status === 409) {
        setError("変更後の残数を確認してください。");
        return;
      }
      if (!response.ok) throw new Error("Could not save makeup credits");
      setCredits(await response.json());
      setQuantity("1");
      setNote("");
      previousRequest.current = null;
      setSaved(true);
      router.refresh();
    } catch {
      setError("振替残数を更新できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="makeup-credit-title">
      <div className={styles.summary}>
        <h2 id="makeup-credit-title">振替残数</h2>
        {credits && <strong>{credits.remaining} 回</strong>}
      </div>
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">振替残数を更新しました。</p>}
      {!credits && !error && <p role="status">読み込み中…</p>}
      {credits && (
        <>
          <p>
            インポート・管理者調整で付与した回数。通常のキャンセルによる振替はクラスカレンダーで確認できます。
          </p>
          <form className={styles.form} onSubmit={save}>
            <label>
              操作
              <select
                value={direction}
                onChange={(event) => setDirection(event.target.value)}
                disabled={busy}
              >
                <option value="add">追加</option>
                <option value="subtract">減算</option>
              </select>
            </label>
            <label>
              回数
              <input
                type="number"
                min={1}
                max={
                  direction === "add"
                    ? 2_147_483_647
                    : Math.max(1, credits.remaining)
                }
                required
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                disabled={busy}
              />
            </label>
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
            <button
              type="submit"
              disabled={
                busy || (direction === "subtract" && credits.remaining === 0)
              }
            >
              反映
            </button>
          </form>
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
        </>
      )}
    </section>
  );
}
