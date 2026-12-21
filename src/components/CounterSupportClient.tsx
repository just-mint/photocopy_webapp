"use client";

import {
  Bug,
  Check,
  ImagePlus,
  MessageSquare,
  Monitor,
  Phone,
  Send,
  Tag,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ORDER_STATUS_META } from "@/domain/labels";
import type { BugReportStatus } from "@/domain/types";
import { uploadSupportImages } from "@/lib/support-upload";
import type {
  CounterBugReportItem,
  CounterConversationDetail,
  CounterConversationSummaryItem,
  CounterSupportUnreadCounts,
  SupportMessageItem,
} from "@/server/support";

interface CounterSupportClientProps {
  initialUnread: CounterSupportUnreadCounts;
  initialConversations: CounterConversationSummaryItem[];
  initialBugs: CounterBugReportItem[];
}

type SupportSubTab = "chats" | "bugs";
type BugFilter = "all" | BugReportStatus;

const BUG_STATUS_META: Record<
  BugReportStatus,
  { label: string; badgeClass: string }
> = {
  open: {
    label: "Mới",
    badgeClass: "border-[#984500] bg-[#FFEDAB] text-[#875500]",
  },
  in_progress: {
    label: "Đang xử lý",
    badgeClass: "border-[#176347] bg-[#D6EED9] text-[#104632]",
  },
  resolved: {
    label: "Đã sửa",
    badgeClass: "border-[#176347] bg-[#D6EED9] text-[#104632]",
  },
};

function formatDateTimeVi(iso: string): string {
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
    });
  } catch {
    return "";
  }
}

function notifyNavBadge() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("counter-support-updated"));
  }
}

export function CounterSupportClient({
  initialUnread,
  initialConversations,
  initialBugs,
}: CounterSupportClientProps) {
  const [subTab, setSubTab] = useState<SupportSubTab>("chats");
  const [unread, setUnread] = useState<CounterSupportUnreadCounts>(initialUnread);

  // Conversations state
  const [conversations, setConversations] = useState<
    CounterConversationSummaryItem[]
  >(initialConversations);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(
    initialConversations[0]?.id ?? null,
  );
  const [detail, setDetail] = useState<CounterConversationDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Reply composer state
  const [replyBody, setReplyBody] = useState("");
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [replySending, setReplySending] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const replyFileInputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // Bugs state
  const [bugs, setBugs] = useState<CounterBugReportItem[]>(initialBugs);
  const [bugFilter, setBugFilter] = useState<BugFilter>("all");
  const [bugDrafts, setBugDrafts] = useState<
    Record<string, { status: BugReportStatus; shopReply: string }>
  >({});
  const [savingBugId, setSavingBugId] = useState<string | null>(null);
  const [bugSaveNotice, setBugSaveNotice] = useState<string | null>(null);

  const refreshUnread = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/support/unread", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as CounterSupportUnreadCounts;
      setUnread(data);
    } catch {
      // Ignore polling errors
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/support/conversations", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        conversations: CounterConversationSummaryItem[];
      };
      setConversations(data.conversations ?? []);
    } catch {
      // Ignore polling errors
    }
  }, []);

  const loadConversationDetail = useCallback(
    async (convId: string, markRead: boolean = true) => {
      try {
        const res = await fetch(
          `/api/counter/support/conversations/${convId}?markRead=${markRead ? "1" : "0"}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = (await res.json()) as CounterConversationDetail;
        setDetail(data);
        if (markRead) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId ? { ...c, unreadForCounter: 0 } : c,
            ),
          );
          void refreshUnread();
          notifyNavBadge();
        }
      } catch {
        // Ignore polling errors
      }
    },
    [refreshUnread],
  );

  const refreshBugs = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/support/bugs?status=all", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { bugs: CounterBugReportItem[] };
      setBugs(data.bugs ?? []);
    } catch {
      // Ignore polling errors
    }
  }, []);

  // Load selected conversation on mount / switch
  useEffect(() => {
    if (!selectedConvId) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    void loadConversationDetail(selectedConvId, true).finally(() =>
      setDetailLoading(false),
    );
  }, [loadConversationDetail, selectedConvId]);

  // Auto-scroll chat log when messages update
  useEffect(() => {
    if (subTab === "chats" && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [detail?.messages.length, subTab]);

  // Visibility-aware polling for active conversations & bugs
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void refreshUnread();
      if (subTab === "chats") {
        void refreshConversations();
        if (selectedConvId) {
          void loadConversationDetail(selectedConvId, true);
        }
      } else {
        void refreshBugs();
      }
    }, 6000);

    return () => window.clearInterval(id);
  }, [
    loadConversationDetail,
    refreshBugs,
    refreshConversations,
    refreshUnread,
    selectedConvId,
    subTab,
  ]);

  const handleSendReply = async () => {
    if (!selectedConvId) return;
    const trimmed = replyBody.trim();
    if (!trimmed && replyFiles.length === 0) return;

    setReplySending(true);
    setReplyError(null);

    try {
      const attachmentKeys =
        replyFiles.length > 0
          ? await uploadSupportImages(replyFiles, "counter")
          : [];

      const res = await fetch(
        `/api/counter/support/conversations/${selectedConvId}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            body: trimmed,
            attachmentKeys,
          }),
        },
      );
      const data = (await res.json()) as {
        message?: SupportMessageItem;
        error?: string;
      };
      if (!res.ok || !data.message) {
        throw new Error(data.error ?? "Không gửi được phản hồi.");
      }

      setDetail((prev) =>
        prev
          ? { ...prev, messages: [...prev.messages, data.message!] }
          : prev,
      );
      setReplyBody("");
      setReplyFiles([]);
      void refreshConversations();
      void refreshUnread();
      notifyNavBadge();
    } catch (err) {
      setReplyError(
        err instanceof Error ? err.message : "Gửi tin nhắn thất bại.",
      );
    } finally {
      setReplySending(false);
    }
  };

  const getBugDraft = (bug: CounterBugReportItem) =>
    bugDrafts[bug.id] ?? {
      status: bug.status,
      shopReply: bug.shopReply ?? "",
    };

  const handleUpdateBug = async (
    bug: CounterBugReportItem,
    markReadOnly: boolean = false,
  ) => {
    setSavingBugId(bug.id);
    setBugSaveNotice(null);
    const draft = getBugDraft(bug);

    try {
      const res = await fetch(`/api/counter/support/bugs/${bug.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          markReadOnly
            ? { markReadOnly: true }
            : {
                status: draft.status,
                shopReply: draft.shopReply,
              },
        ),
      });
      const data = (await res.json()) as {
        bug?: CounterBugReportItem;
        error?: string;
      };
      if (!res.ok || !data.bug) {
        throw new Error(data.error ?? "Cập nhật báo lỗi thất bại.");
      }
      setBugs((prev) => prev.map((b) => (b.id === bug.id ? data.bug! : b)));
      if (!markReadOnly) {
        setBugSaveNotice(`Đã cập nhật phiếu "${data.bug.title}".`);
      }
      void refreshUnread();
      notifyNavBadge();
    } catch (err) {
      setBugSaveNotice(
        err instanceof Error ? err.message : "Không thể cập nhật báo lỗi.",
      );
    } finally {
      setSavingBugId(null);
    }
  };

  const filteredBugs = useMemo(() => {
    if (bugFilter === "all") return bugs;
    return bugs.filter((b) => b.status === bugFilter);
  }, [bugFilter, bugs]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-pixel text-lg font-bold tracking-tight text-[#291B16] sm:text-xl">
            Hỗ trợ khách hàng &amp; Báo lỗi web
          </h1>
          <p className="mt-1 text-xs text-[#685046] sm:text-sm">
            Trả lời tin nhắn khách hàng đã đăng nhập và theo dõi các phiếu báo
            lỗi kỹ thuật. Ảnh đính kèm tự dọn sau 14 ngày.
          </p>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center border-2 border-[#291B16] bg-[#F2E3C5] p-0.5">
          <button
            type="button"
            onClick={() => setSubTab("chats")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold transition-colors sm:text-sm ${
              subTab === "chats"
                ? "bg-[#176347] text-white"
                : "text-[#291B16] hover:bg-[#FFF3D9]"
            }`}
          >
            <MessageSquare className="h-4 w-4" />
            <span>Chat khách hàng</span>
            {unread.unreadChatsCount > 0 ? (
              <span className="border border-[#291B16] bg-[#B9231B] px-1.5 font-mono text-[10px] font-bold text-white">
                {unread.unreadChatsCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("bugs")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold transition-colors sm:text-sm ${
              subTab === "bugs"
                ? "bg-[#176347] text-white"
                : "text-[#291B16] hover:bg-[#FFF3D9]"
            }`}
          >
            <Bug className="h-4 w-4" />
            <span>Báo lỗi web</span>
            {unread.unreadBugsCount > 0 ? (
              <span className="border border-[#291B16] bg-[#B9231B] px-1.5 font-mono text-[10px] font-bold text-white">
                {unread.unreadBugsCount}
              </span>
            ) : unread.openBugsCount > 0 ? (
              <span className="border border-[#984500] bg-[#FFEDAB] px-1.5 font-mono text-[10px] font-bold text-[#875500]">
                {unread.openBugsCount}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {subTab === "chats" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Conversations list */}
          <aside className="pixel-card flex max-h-[640px] flex-col overflow-hidden lg:col-span-4">
            <div className="border-b-2 border-[#291B16] bg-[#FFF3D9] px-3.5 py-2.5">
              <p className="font-mono text-xs font-bold uppercase text-[#291B16]">
                Khách đã nhắn ({conversations.length})
              </p>
            </div>
            <div className="flex-1 divide-y-2 divide-[#291B16]/15 overflow-y-auto bg-[#FFFCF2]">
              {conversations.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#685046]">
                  Chưa có tin nhắn nào từ khách hàng.
                </p>
              ) : (
                conversations.map((conv) => {
                  const active = conv.id === selectedConvId;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setSelectedConvId(conv.id)}
                      className={`w-full px-3.5 py-3 text-left transition-colors ${
                        active
                          ? "border-l-4 border-l-[#176347] bg-[#F2E3C5]"
                          : "hover:bg-[#FFF3D9]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#291B16] truncate">
                          {conv.customerName}
                        </span>
                        {conv.unreadForCounter > 0 ? (
                          <span className="shrink-0 border border-[#291B16] bg-[#B9231B] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                            {conv.unreadForCounter} mới
                          </span>
                        ) : (
                          <span className="shrink-0 font-mono text-[10px] text-[#685046]">
                            {formatDateTimeVi(conv.lastMessageAt)}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-[#176347]">
                        {conv.customerPhone}
                      </p>
                      <p className="mt-1 truncate text-xs text-[#685046]">
                        {conv.lastMessagePreview}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right: Conversation Thread */}
          <section className="pixel-card flex h-[640px] flex-col overflow-hidden lg:col-span-8">
            {!selectedConvId ? (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-[#685046]">
                Chọn một cuộc hội thoại bên trái để bắt đầu trả lời khách.
              </div>
            ) : detailLoading && !detail ? (
              <div className="flex flex-1 items-center justify-center p-6 font-mono text-xs text-[#685046]">
                Đang tải hội thoại...
              </div>
            ) : detail ? (
              <>
                {/* Customer Info Header */}
                <div className="border-b-2 border-[#291B16] bg-[#FFF3D9] px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[#291B16]">
                        {detail.customer.displayName}
                      </h2>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs text-[#685046]">
                        <span className="inline-flex items-center gap-1 text-[#176347]">
                          <Phone className="h-3 w-3" />
                          {detail.customer.phone}
                        </span>
                        {detail.customer.email ? (
                          <span>· {detail.customer.email}</span>
                        ) : null}
                      </p>
                    </div>
                    {detail.recentOrders.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10px] uppercase text-[#685046]">
                          Đơn gần đây:
                        </span>
                        {detail.recentOrders.map((ord) => (
                          <span
                            key={ord.id}
                            className="border border-[#291B16] bg-[#FFFCF2] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#291B16]"
                            title={ORDER_STATUS_META[ord.status]?.label ?? ord.status}
                          >
                            {ord.pickupCode}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Messages */}
                <div
                  ref={chatScrollRef}
                  className="flex-1 space-y-3 overflow-y-auto bg-[#FFFCF2] p-4"
                >
                  {detail.messages.map((msg) => {
                    const isCounter = msg.senderRole === "counter";
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${
                          isCounter ? "items-end" : "items-start"
                        }`}
                      >
                        <div
                          className={`max-w-[80%] border-2 border-[#291B16] px-3 py-2 text-xs shadow-[2px_2px_0px_#291B16] ${
                            isCounter
                              ? "bg-[#176347] text-white"
                              : "bg-[#FFF3D9] text-[#291B16]"
                          }`}
                        >
                          {msg.orderPickupCode ? (
                            <span
                              className={`mb-1 inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isCounter
                                  ? "border-white/50 bg-[#104632] text-white"
                                  : "border-[#291B16] bg-[#FFFCF2] text-[#176347]"
                              }`}
                            >
                              <Tag className="h-2.5 w-2.5" />
                              Đơn {msg.orderPickupCode}
                            </span>
                          ) : null}

                          {msg.body ? (
                            <p className="whitespace-pre-wrap break-words leading-relaxed">
                              {msg.body}
                            </p>
                          ) : null}

                          {msg.attachmentUrls.length > 0 ? (
                            <div className="mt-2 grid grid-cols-2 gap-2">
                              {msg.attachmentUrls.map((url, idx) => (
                                <a
                                  key={`${msg.id}-img-${idx}`}
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block border border-[#291B16] bg-white"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={url}
                                    alt={`Ảnh ${idx + 1}`}
                                    className="h-28 w-full object-cover"
                                  />
                                </a>
                              ))}
                            </div>
                          ) : msg.attachmentsPurged ? (
                            <p className="mt-1 font-mono text-[10px] italic opacity-80">
                              (Ảnh đã tự xóa sau 14 ngày)
                            </p>
                          ) : null}
                        </div>
                        <span className="mt-1 font-mono text-[10px] text-[#685046]">
                          {isCounter ? "Quầy 115" : detail.customer.displayName} ·{" "}
                          {formatDateTimeVi(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Counter Reply Composer */}
                <div className="border-t-2 border-[#291B16] bg-[#FFF3D9] p-3">
                  {replyFiles.length > 0 ? (
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {replyFiles.map((file, idx) => (
                        <div
                          key={`${file.name}-${idx}`}
                          className="flex items-center gap-1 border border-[#291B16] bg-[#FFFCF2] px-2 py-0.5 font-mono text-[11px]"
                        >
                          <span className="max-w-[140px] truncate">
                            {file.name}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyFiles((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                            aria-label="Xóa ảnh"
                            className="text-[#B9231B]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {replyError ? (
                    <p className="mb-2 text-xs font-semibold text-[#B9231B]">
                      {replyError}
                    </p>
                  ) : null}

                  <div className="flex items-end gap-2">
                    <input
                      ref={replyFileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const incoming = Array.from(e.target.files ?? []);
                        if (incoming.length > 0) {
                          if (replyFiles.length + incoming.length > 3) {
                            setReplyError("Tối đa 3 ảnh mỗi lần gửi.");
                          } else {
                            setReplyError(null);
                            setReplyFiles((prev) =>
                              [...prev, ...incoming].slice(0, 3),
                            );
                          }
                        }
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      disabled={replySending || replyFiles.length >= 3}
                      onClick={() => replyFileInputRef.current?.click()}
                      title="Đính kèm tối đa 3 ảnh"
                      className="pixel-btn-sm flex h-10 w-10 shrink-0 items-center justify-center bg-[#FFFCF2] text-[#291B16] hover:bg-[#F2E3C5] disabled:opacity-50"
                    >
                      <ImagePlus className="h-4 w-4" />
                    </button>
                    <textarea
                      rows={1}
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void handleSendReply();
                        }
                      }}
                      placeholder="Nhập tin nhắn trả lời khách..."
                      className="max-h-28 min-h-[40px] flex-1 resize-none border-2 border-[#291B16] bg-[#FFFCF2] px-3 py-2 text-xs text-[#291B16] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        replySending ||
                        (!replyBody.trim() && replyFiles.length === 0)
                      }
                      onClick={() => void handleSendReply()}
                      className="pixel-btn-sm flex h-10 shrink-0 items-center gap-1.5 bg-[#176347] px-4 text-xs font-bold text-white hover:bg-[#104632] disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{replySending ? "Đang gửi..." : "Trả lời"}</span>
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </section>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Bug Status Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: "all", label: `Tất cả (${bugs.length})` },
                  {
                    id: "open",
                    label: `Mới (${bugs.filter((b) => b.status === "open").length})`,
                  },
                  {
                    id: "in_progress",
                    label: `Đang xử lý (${bugs.filter((b) => b.status === "in_progress").length})`,
                  },
                  {
                    id: "resolved",
                    label: `Đã sửa (${bugs.filter((b) => b.status === "resolved").length})`,
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setBugFilter(item.id)}
                  className={`pixel-btn-sm px-3 py-1.5 text-xs font-bold ${
                    bugFilter === item.id
                      ? "bg-[#176347] text-white"
                      : "bg-[#FFFCF2] text-[#291B16] hover:bg-[#FFF3D9]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {bugSaveNotice ? (
              <p className="font-mono text-xs font-semibold text-[#176347]">
                {bugSaveNotice}
              </p>
            ) : null}
          </div>

          {/* Bug Ticket Cards */}
          {filteredBugs.length === 0 ? (
            <div className="pixel-card p-8 text-center text-sm text-[#685046]">
              Không có phiếu báo lỗi nào trong mục này.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredBugs.map((bug) => {
                const meta = BUG_STATUS_META[bug.status];
                const draft = getBugDraft(bug);
                const isSaving = savingBugId === bug.id;

                return (
                  <article key={bug.id} className="pixel-card p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-bold text-[#291B16]">
                            {bug.title}
                          </h2>
                          <span
                            className={`border px-2 py-0.5 font-mono text-[11px] font-bold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          {bug.unreadForCounter ? (
                            <span className="border border-[#291B16] bg-[#B9231B] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                              MỚI GỬI
                            </span>
                          ) : null}
                        </div>
                        <p className="font-mono text-xs text-[#685046]">
                          {bug.customerName} ({bug.customerPhone}) ·{" "}
                          {formatDateTimeVi(bug.createdAt)}
                        </p>
                      </div>

                      {bug.unreadForCounter ? (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleUpdateBug(bug, true)}
                          className="pixel-btn-sm inline-flex items-center gap-1 bg-[#FFF3D9] px-2.5 py-1 text-xs font-semibold text-[#291B16] hover:bg-[#F2E3C5]"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Đánh dấu đã xem</span>
                        </button>
                      ) : null}
                    </div>

                    <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[#291B16]">
                      {bug.description}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#685046]">
                      <span className="border border-[#291B16]/30 bg-[#FFF3D9] px-2 py-0.5">
                        Trang: {bug.pagePath}
                      </span>
                      {bug.deviceInfo ? (
                        <span className="inline-flex items-center gap-1 border border-[#291B16]/30 bg-[#FFF3D9] px-2 py-0.5">
                          <Monitor className="h-3 w-3" />
                          {bug.deviceInfo}
                        </span>
                      ) : null}
                    </div>

                    {bug.attachmentUrls.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {bug.attachmentUrls.map((url, idx) => (
                          <a
                            key={`${bug.id}-img-${idx}`}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block border-2 border-[#291B16] bg-white shadow-[2px_2px_0px_#291B16]"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt={`Ảnh lỗi ${idx + 1}`}
                              className="h-24 w-24 object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    ) : bug.attachmentsPurged ? (
                      <p className="mt-2 font-mono text-[11px] italic text-[#685046]">
                        (Ảnh lỗi đã được tự xóa sau 14 ngày)
                      </p>
                    ) : null}

                    {/* Status + Reply editor */}
                    <div className="mt-4 grid grid-cols-1 gap-3 border-t-2 border-dashed border-[#291B16]/20 pt-3 sm:grid-cols-12">
                      <div className="sm:col-span-3">
                        <label className="mb-1 block font-mono text-[11px] font-bold text-[#685046]">
                          Trạng thái
                        </label>
                        <select
                          value={draft.status}
                          onChange={(e) =>
                            setBugDrafts((prev) => ({
                              ...prev,
                              [bug.id]: {
                                ...draft,
                                status: e.target.value as BugReportStatus,
                              },
                            }))
                          }
                          className="w-full border-2 border-[#291B16] bg-[#FFFCF2] px-2.5 py-2 text-xs font-bold text-[#291B16]"
                        >
                          <option value="open">Mới</option>
                          <option value="in_progress">Đang xử lý</option>
                          <option value="resolved">Đã sửa</option>
                        </select>
                      </div>

                      <div className="sm:col-span-7">
                        <label className="mb-1 block font-mono text-[11px] font-bold text-[#685046]">
                          Phản hồi cho khách (khách sẽ thấy trong mục Báo lỗi)
                        </label>
                        <input
                          type="text"
                          maxLength={2000}
                          value={draft.shopReply}
                          onChange={(e) =>
                            setBugDrafts((prev) => ({
                              ...prev,
                              [bug.id]: {
                                ...draft,
                                shopReply: e.target.value,
                              },
                            }))
                          }
                          placeholder="Ví dụ: Tiệm đã khắc phục lỗi này rồi nhé!"
                          className="w-full border-2 border-[#291B16] bg-[#FFFCF2] px-3 py-2 text-xs text-[#291B16]"
                        />
                      </div>

                      <div className="flex items-end sm:col-span-2">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleUpdateBug(bug, false)}
                          className="pixel-btn-sm w-full bg-[#176347] px-3 py-2 text-xs font-bold text-white hover:bg-[#104632] disabled:opacity-50"
                        >
                          {isSaving ? "Đang lưu..." : "Lưu cập nhật"}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
