"use client";

import { useEffect, useState, type FormEvent } from "react";

export function OrderFeedback({ orderId }: { orderId: string }) {
  const url = "/api/orders/" + orderId + "/feedback";
  const [state, setState] = useState<"hidden" | "ready" | "saving" | "error" | "done">("hidden");
  const [stars, setStars] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted) setState(result.submitted ? "done" : "ready");
      }).catch(() => {});
    return () => controller.abort();
  }, [url]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const comment = new FormData(event.currentTarget).get("comment");
    setState("saving");
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stars, comment }),
      });
      setState(response.ok || response.status === 409 ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "hidden") return null;
  if (state === "done") return <p className="mt-4 font-bold" role="status">Cảm ơn bạn đã đánh giá!</p>;
  return (
    <form className="mt-5 space-y-3 border-t pt-4 text-sm" onSubmit={submit}>
      <fieldset disabled={state === "saving"}>
        <legend className="font-bold">Bạn hài lòng với đơn này không?</legend>
        <div className="my-2 flex flex-wrap gap-1">
          {[1, 2, 3, 4, 5].map(value => (
            <label key={value} className="cursor-pointer">
              <input type="radio" className="peer sr-only" name="stars" required
                aria-label={value + " sao"} checked={stars === value} value={value}
                onChange={() => setStars(value)} />
              <span aria-hidden="true" className="grid size-11 place-items-center border-2 text-xl peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">
                {value <= stars ? "★" : "☆"}
              </span>
            </label>
          ))}
        </div>
        <label>Góp ý riêng cho chủ quán (không bắt buộc)
          <textarea className="mt-1 block w-full border-2 p-2" name="comment" maxLength={500} rows={3} />
        </label>
      </fieldset>
      <button className="border-2 px-4 py-2 font-bold disabled:opacity-50"
        type="submit" disabled={!stars || state === "saving"}>
        {state === "saving" ? "Đang gửi…" : "Gửi đánh giá"}
      </button>
      {state === "error" && <p role="alert">Chưa gửi được. Vui lòng thử lại.</p>}
    </form>
  );
}
