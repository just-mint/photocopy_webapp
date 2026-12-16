"use client";

import { useEffect, useState, type FormEvent } from "react";

export function OrderFeedback({ orderId }: { orderId: string }) {
  const url = "/api/orders/" + orderId + "/feedback";
  const [state, setState] = useState<
    "hidden" | "ready" | "saving" | "error" | "done"
  >("hidden");
  const [stars, setStars] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const result = (await response.json()) as { submitted?: boolean };
        if (!controller.signal.aborted) {
          setState(result.submitted ? "done" : "ready");
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [url]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const comment = new FormData(event.currentTarget).get("comment");
    setState("saving");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stars, comment }),
      });
      setState(response.ok || response.status === 409 ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "hidden") return null;
  if (state === "done") {
    return (
      <div
        role="status"
        className="mt-5 border-2 border-[#15803D] bg-[#DCFCE7] px-4 py-3 text-sm font-bold text-[#14532D]"
      >
        Cảm ơn bạn đã đánh giá!
      </div>
    );
  }

  return (
    <form
      className="mt-5 space-y-3 border-t-2 border-dashed border-[#241917]/20 pt-4 text-sm"
      onSubmit={submit}
    >
      <fieldset disabled={state === "saving"}>
        <legend className="font-bold text-[#241917]">
          Bạn hài lòng với đơn này không?
        </legend>
        <div className="my-2.5 flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5].map((value) => {
            const active = value <= stars;
            return (
              <label key={value} className="cursor-pointer">
                <input
                  type="radio"
                  className="peer sr-only"
                  name="stars"
                  required
                  aria-label={value + " sao"}
                  checked={stars === value}
                  value={value}
                  onChange={() => setStars(value)}
                />
                <span
                  aria-hidden="true"
                  className={`grid size-11 place-items-center border-2 border-[#241917] text-xl transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 ${
                    active
                      ? "bg-[#E8C252] text-[#241917] shadow-[2px_2px_0px_#241917]"
                      : "bg-[#FFFDF8] text-[#63534B] hover:bg-[#F6EFE2]"
                  }`}
                >
                  {active ? "★" : "☆"}
                </span>
              </label>
            );
          })}
        </div>
        <label className="block text-xs font-semibold text-[#57534E]">
          Góp ý riêng cho chủ quán (không bắt buộc)
          <textarea
            className="mt-1.5 block w-full border-2 border-[#241917] bg-[#FFFDF8] p-2.5 text-sm text-[#241917] focus:outline-none"
            name="comment"
            maxLength={500}
            rows={3}
            placeholder="Ví dụ: In rất nét, đóng gáy đẹp..."
          />
        </label>
      </fieldset>
      <div className="flex items-center gap-3">
        <button
          className="pixel-btn-sm select-none bg-[#2B5B84] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E4363] disabled:opacity-50"
          type="submit"
          disabled={!stars || state === "saving"}
        >
          {state === "saving" ? "Đang gửi…" : "Gửi đánh giá"}
        </button>
        {state === "error" ? (
          <p role="alert" className="text-xs font-semibold text-[#C82829]">
            Chưa gửi được. Vui lòng thử lại.
          </p>
        ) : null}
      </div>
    </form>
  );
}
