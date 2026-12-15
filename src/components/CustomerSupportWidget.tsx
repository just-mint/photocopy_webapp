"use client";

import {
  Bug,
  ImagePlus,
  MessageSquare,
  Send,
  Tag,
  X,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BugReportStatus } from "@/domain/types";
import { uploadSupportImages } from "@/lib/support-upload";
import type {
  CustomerBugReportItem,
  CustomerSupportSummary,
  SupportMessageItem,
} from "@/server/support";

type SummaryResponse =
  | { authenticated: false }
  | ({ authenticated: true } & CustomerSupportSummary);

type SupportTab = "chat" | "bug";

const ORDER_PATH_RE = /^\/orders\/([0-9a-fA-F-]{36})$/;

const BUG_STATUS_META: Record<
  BugReportStatus,
  { label: string; badgeClass: string }
> = {
  open: {
    label: "Mới",
    badgeClass: "border-[#B45309] bg-[#FEF3C7] text-[#92400E]",
  },
  in_progress: {
    label: "Đang xử lý",
    badgeClass: "border-[#1E40AF] bg-[#DBEAFE] text-[#1E3A8A]",
  },
  resolved: {
    label: "Đã sửa",
    badgeClass: "border-[#15803D] bg-[#DCFCE7] text-[#14532D]",
  },
};

function formatShortTime(iso: string): string {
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

function collectDeviceSummary(): string {
  if (typeof window === "undefined") return "";
  const w = window.innerWidth;
  const h = window.innerHeight;
  const ua = navigator.userAgent.slice(0, 220);
  return `${w}x${h} · ${ua}`;
}

export function CustomerSupportWidget() {
  const pathname = usePathname() ?? "/";
  const isHiddenRoute =
    pathname.startsWith("/counter") ||
    pathname.startsWith("/board") ||
    pathname.startsWith("/dang-nhap");

  const orderMatch = ORDER_PATH_RE.exec(pathname);
  const contextOrderId = orderMatch?.[1] ?? null;

  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SupportTab>("chat");

  // Chat state
  const [messages, setMessages] = useState<SupportMessageItem[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatBody, setChatBody] = useState("");
  const [chatFiles, setChatFiles] = useState<File[]>([]);
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [attachOrderContext, setAttachOrderContext] = useState(true);

  // Bug report state
  const [bugs, setBugs] = useState<CustomerBugReportItem[]>([]);
  const [bugsLoading, setBugsLoading] = useState(false);
  const [bugTitle, setBugTitle] = useState("");
  const [bugDesc, setBugDesc] = useState("");
  const [bugFiles, setBugFiles] = useState<File[]>([]);
  const [bugSubmitting, setBugSubmitting] = useState(false);
  const [bugError, setBugError] = useState<string | null>(null);
  const [bugSuccess, setBugSuccess] = useState<string | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);
  const bugFileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshSummary = useCallback(async () => {
    if (isHiddenRoute) return;
    try {
      const qs = contextOrderId
        ? `?orderId=${encodeURIComponent(contextOrderId)}`
        : "";
      const res = await fetch(`/api/support/customer/summary${qs}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as SummaryResponse;
      setSummary(data);
    } catch {
      // Ignore transient offline errors
    }
  }, [contextOrderId, isHiddenRoute]);

  const loadChat = useCallback(async (markRead: boolean = true) => {
    try {
      const res = await fetch(
        `/api/support/customer/chat?markRead=${markRead ? "1" : "0"}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const data = (await res.json()) as { messages: SupportMessageItem[] };
      setMessages(data.messages ?? []);
      if (markRead) {
        setSummary((prev) =>
          prev && prev.authenticated
            ? {
                ...prev,
                unreadChatCount: 0,
                totalUnreadCount: prev.unreadBugCount,
              }
            : prev,
        );
      }
    } catch {
      // Ignore polling error
    }
  }, []);

  const loadBugs = useCallback(async (markRead: boolean = true) => {
    try {
      const res = await fetch(
        `/api/support/customer/bugs?markRead=${markRead ? "1" : "0"}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const data = (await res.json()) as { bugs: CustomerBugReportItem[] };
      setBugs(data.bugs ?? []);
      if (markRead) {
        setSummary((prev) =>
          prev && prev.authenticated
            ? {
                ...prev,
                unreadBugCount: 0,
                totalUnreadCount: prev.unreadChatCount,
              }
            : prev,
        );
      }
    } catch {
      // Ignore polling error
    }
  }, []);

  // Poll summary for unread badge when widget is closed (visibility-aware)
  useEffect(() => {
    if (isHiddenRoute) return;
    void refreshSummary();

    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshSummary();
      }
    }, 20000);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshSummary();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isHiddenRoute, refreshSummary]);

  // Reset attachOrderContext toggle whenever customer visits a new order page
  useEffect(() => {
    setAttachOrderContext(Boolean(contextOrderId));
  }, [contextOrderId]);

  // Load & poll active tab data while popover is open
  useEffect(() => {
    if (!open || !summary?.authenticated) return;

    if (activeTab === "chat") {
      setChatLoading(true);
      void loadChat(true).finally(() => setChatLoading(false));
      const id = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          void loadChat(true);
        }
      }, 5000);
      return () => window.clearInterval(id);
    }

    setBugsLoading(true);
    void loadBugs(true).finally(() => setBugsLoading(false));
  }, [activeTab, loadBugs, loadChat, open, summary?.authenticated]);

  // Auto-scroll to newest message
  useEffect(() => {
    if (open && activeTab === "chat" && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [activeTab, messages.length, open]);

  if (isHiddenRoute || !summary?.authenticated) {
    return null;
  }

  const raisesAboveOrderBar =
    pathname.startsWith("/in-truc-tiep") || pathname.startsWith("/tai-nha");
  const bottomPosClass = raisesAboveOrderBar
    ? "bottom-24 lg:bottom-5"
    : "bottom-5";

  const handleSelectFiles = (
    fileList: FileList | null,
    current: File[],
    setter: (next: File[]) => void,
    setError: (msg: string | null) => void,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    if (current.length + incoming.length > 3) {
      setError("Tối đa 3 ảnh đính kèm mỗi lần gửi.");
      return;
    }
    setError(null);
    setter([...current, ...incoming].slice(0, 3));
  };

  const handleSendChat = async () => {
    const trimmed = chatBody.trim();
    if (!trimmed && chatFiles.length === 0) return;
    setChatSending(true);
    setChatError(null);

    try {
      const attachmentKeys =
        chatFiles.length > 0
          ? await uploadSupportImages(chatFiles, "customer")
          : [];

      const res = await fetch("/api/support/customer/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: trimmed,
          orderId:
            attachOrderContext && summary.contextOrder
              ? summary.contextOrder.id
              : null,
          attachmentKeys,
        }),
      });
      const data = (await res.json()) as {
        message?: SupportMessageItem;
        error?: string;
      };
      if (!res.ok || !data.message) {
        throw new Error(data.error ?? "Không gửi được tin nhắn.");
      }
      setMessages((prev) => [...prev, data.message!]);
      setChatBody("");
      setChatFiles([]);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Gửi tin nhắn thất bại.",
      );
    } finally {
      setChatSending(false);
    }
  };

  const handleSubmitBug = async (e: React.FormEvent) => {
    e.preventDefault();
    setBugSubmitting(true);
    setBugError(null);
    setBugSuccess(null);

    try {
      const attachmentKeys =
        bugFiles.length > 0
          ? await uploadSupportImages(bugFiles, "customer")
          : [];

      const res = await fetch("/api/support/customer/bugs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: bugTitle.trim(),
          description: bugDesc.trim(),
          pagePath: pathname,
          deviceInfo: collectDeviceSummary(),
          attachmentKeys,
        }),
      });
      const data = (await res.json()) as {
        bug?: CustomerBugReportItem;
        error?: string;
      };
      if (!res.ok || !data.bug) {
        throw new Error(data.error ?? "Không thể gửi báo lỗi.");
      }
      setBugs((prev) => [data.bug!, ...prev]);
      setBugTitle("");
      setBugDesc("");
      setBugFiles([]);
      setBugSuccess("Đã gửi báo lỗi tới tiệm. Cảm ơn bạn nhiều!");
    } catch (err) {
      setBugError(
        err instanceof Error ? err.message : "Gửi báo lỗi thất bại.",
      );
    } finally {
      setBugSubmitting(false);
    }
  };

  return (
    <div
      className={`fixed right-4 z-40 flex flex-col items-end gap-3 sm:right-5 ${bottomPosClass}`}
    >
      {open ? (
        <section
          aria-label="Hỗ trợ và báo lỗi Photocopy 115"
          className="pixel-card flex max-h-[min(560px,calc(100vh-8rem))] w-[calc(100vw-2rem)] flex-col overflow-hidden sm:w-[390px]"
        >
          {/* Header */}
          <div className="bg-[#FFFDF8]">
            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
              <div className="min-w-0">
                <p className="font-pixel text-xs font-bold text-[#C82829] truncate">
                  {summary.shop.shopName} · HỖ TRỢ
                </p>
                <p className="font-mono text-[11px] text-[#63534B] truncate">
                  {summary.customer.displayName} ({summary.customer.phone})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Đóng khung hỗ trợ"
                className="pixel-btn-sm flex h-7 w-7 shrink-0 items-center justify-center bg-[#F6EFE2] text-[#241917] hover:bg-[#EBE1CF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="pixel-awning-strip w-full" aria-hidden="true" />
          </div>

          {/* 2 Tabs */}
          <div className="grid grid-cols-2 border-b-2 border-[#241917] bg-[#EBE1CF]">
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold transition-colors ${
                activeTab === "chat"
                  ? "bg-[#2B5B84] text-white"
                  : "text-[#241917] hover:bg-[#F6EFE2]"
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>Nhắn tiệm</span>
              {summary.unreadChatCount > 0 ? (
                <span className="border border-[#241917] bg-[#C82829] px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                  {summary.unreadChatCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("bug")}
              className={`flex items-center justify-center gap-1.5 border-l-2 border-[#241917] px-3 py-2 text-xs font-bold transition-colors ${
                activeTab === "bug"
                  ? "bg-[#2B5B84] text-white"
                  : "text-[#241917] hover:bg-[#F6EFE2]"
              }`}
            >
              <Bug className="h-3.5 w-3.5" />
              <span>Báo lỗi</span>
              {summary.unreadBugCount > 0 ? (
                <span className="border border-[#241917] bg-[#C82829] px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                  {summary.unreadBugCount}
                </span>
              ) : null}
            </button>
          </div>

          {/* Tab Body */}
          {activeTab === "chat" ? (
            <div className="flex min-h-0 flex-1 flex-col bg-[#FFFDF8]">
              {!summary.shop.isOpen ? (
                <div className="border-b-2 border-[#B45309] bg-[#FEF3C7] px-3 py-2 text-[11px] font-medium text-[#92400E]">
                  Tiệm đang tạm nghỉ ({summary.shop.openingHoursText}). Bạn cứ
                  nhắn trước, tiệm mở lại sẽ trả lời ngay.
                </div>
              ) : null}

              <div
                ref={chatScrollRef}
                className="flex-1 space-y-2.5 overflow-y-auto p-3"
              >
                {chatLoading && messages.length === 0 ? (
                  <p className="py-6 text-center font-mono text-xs text-[#63534B]">
                    Đang tải tin nhắn...
                  </p>
                ) : messages.length === 0 ? (
                  <div className="pixel-panel p-3 text-xs leading-relaxed text-[#63534B]">
                    Xin chào{" "}
                    <strong className="text-[#241917]">
                      {summary.customer.displayName}
                    </strong>
                    ! Bạn cần hỏi giấy in, đóng gáy hay kiểm tra đơn hàng cứ
                    nhắn trực tiếp tại đây nhé.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isCustomer = msg.senderRole === "customer";
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${
                          isCustomer ? "items-end" : "items-start"
                        }`}
                      >
                        <div
                          className={`max-w-[85%] border-2 border-[#241917] px-2.5 py-2 text-xs shadow-[2px_2px_0px_#241917] ${
                            isCustomer
                              ? "bg-[#2B5B84] text-white"
                              : "bg-[#F6EFE2] text-[#241917]"
                          }`}
                        >
                          {msg.orderPickupCode ? (
                            <span
                              className={`mb-1 inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isCustomer
                                  ? "border-white/50 bg-[#1E4363] text-white"
                                  : "border-[#241917] bg-[#FFFDF8] text-[#2B5B84]"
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
                            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                              {msg.attachmentUrls.map((url, idx) => (
                                <a
                                  key={`${msg.id}-img-${idx}`}
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block border border-[#241917] bg-white"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={url}
                                    alt={`Ảnh đính kèm ${idx + 1}`}
                                    className="h-20 w-full object-cover"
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
                        <span className="mt-1 font-mono text-[10px] text-[#63534B]">
                          {isCustomer ? "Bạn" : "Quầy 115"} ·{" "}
                          {formatShortTime(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Chat composer */}
              <div className="border-t-2 border-[#241917] bg-[#F6EFE2] p-2.5">
                {summary.contextOrder && attachOrderContext ? (
                  <div className="mb-2 flex items-center justify-between border border-[#241917] bg-[#FFFDF8] px-2 py-1 font-mono text-[11px] text-[#2B5B84]">
                    <span className="flex items-center gap-1 font-bold">
                      <Tag className="h-3 w-3" />
                      Gắn mã đơn {summary.contextOrder.pickupCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachOrderContext(false)}
                      className="text-[#63534B] hover:text-[#C82829]"
                      aria-label="Bỏ gắn mã đơn"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : null}

                {chatFiles.length > 0 ? (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {chatFiles.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="flex items-center gap-1 border border-[#241917] bg-[#FFFDF8] px-2 py-0.5 font-mono text-[10px]"
                      >
                        <span className="max-w-[110px] truncate">
                          {file.name}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setChatFiles((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                          aria-label="Xóa ảnh"
                          className="text-[#C82829]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {chatError ? (
                  <p className="mb-1.5 text-[11px] font-semibold text-[#C82829]">
                    {chatError}
                  </p>
                ) : null}

                <div className="flex items-end gap-1.5">
                  <input
                    ref={chatFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      handleSelectFiles(
                        e.target.files,
                        chatFiles,
                        setChatFiles,
                        setChatError,
                      );
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    disabled={chatSending || chatFiles.length >= 3}
                    onClick={() => chatFileInputRef.current?.click()}
                    title="Đính kèm tối đa 3 ảnh"
                    className="pixel-btn-sm flex h-9 w-9 shrink-0 items-center justify-center bg-[#FFFDF8] text-[#241917] hover:bg-[#EBE1CF] disabled:opacity-50"
                  >
                    <ImagePlus className="h-4 w-4" />
                  </button>
                  <textarea
                    rows={1}
                    value={chatBody}
                    onChange={(e) => setChatBody(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendChat();
                      }
                    }}
                    placeholder="Nhập tin nhắn cho tiệm..."
                    className="max-h-24 min-h-[36px] flex-1 resize-none border-2 border-[#241917] bg-[#FFFDF8] px-2.5 py-1.5 text-xs text-[#241917] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={
                      chatSending ||
                      (!chatBody.trim() && chatFiles.length === 0)
                    }
                    onClick={() => void handleSendChat()}
                    className="pixel-btn-sm flex h-9 shrink-0 items-center gap-1 bg-[#2B5B84] px-3 text-xs font-bold text-white hover:bg-[#1E4363] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{chatSending ? "..." : "Gửi"}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#FFFDF8] p-3 space-y-3">
              <form
                onSubmit={handleSubmitBug}
                className="pixel-panel space-y-2.5 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#241917]">
                    Gửi phiếu báo lỗi web
                  </p>
                  <span className="border border-[#241917] bg-[#FFFDF8] px-1.5 py-0.5 font-mono text-[10px] text-[#63534B] truncate max-w-[155px]">
                    Trang: {pathname}
                  </span>
                </div>

                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={120}
                  value={bugTitle}
                  onChange={(e) => setBugTitle(e.target.value)}
                  placeholder="Tiêu đề ngắn gọn (vd: Không xem trước được PDF)"
                  className="w-full border-2 border-[#241917] bg-[#FFFDF8] px-2.5 py-1.5 text-xs text-[#241917] focus:outline-none"
                />

                <textarea
                  rows={2}
                  required
                  minLength={5}
                  maxLength={2500}
                  value={bugDesc}
                  onChange={(e) => setBugDesc(e.target.value)}
                  placeholder="Mô tả bước bạn gặp lỗi để tiệm kiểm tra nhanh..."
                  className="w-full resize-none border-2 border-[#241917] bg-[#FFFDF8] px-2.5 py-1.5 text-xs text-[#241917] focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <input
                      ref={bugFileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        handleSelectFiles(
                          e.target.files,
                          bugFiles,
                          setBugFiles,
                          setBugError,
                        );
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      disabled={bugSubmitting || bugFiles.length >= 3}
                      onClick={() => bugFileInputRef.current?.click()}
                      className="pixel-btn-sm inline-flex items-center gap-1 bg-[#FFFDF8] px-2.5 py-1 text-[11px] font-semibold text-[#241917] hover:bg-[#EBE1CF] disabled:opacity-50"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>Ảnh lỗi ({bugFiles.length}/3)</span>
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={bugSubmitting}
                    className="pixel-btn-sm bg-[#C82829] px-3 py-1 text-xs font-bold text-white hover:bg-[#A61E1F] disabled:opacity-50"
                  >
                    {bugSubmitting ? "Đang gửi..." : "Gửi báo lỗi"}
                  </button>
                </div>

                {bugFiles.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {bugFiles.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="flex items-center gap-1 border border-[#241917] bg-[#FFFDF8] px-2 py-0.5 font-mono text-[10px]"
                      >
                        <span className="max-w-[120px] truncate">
                          {file.name}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setBugFiles((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                          aria-label="Xóa ảnh lỗi"
                          className="text-[#C82829]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {bugError ? (
                  <p className="text-[11px] font-semibold text-[#C82829]">
                    {bugError}
                  </p>
                ) : null}
                {bugSuccess ? (
                  <p className="text-[11px] font-semibold text-[#15803D]">
                    {bugSuccess}
                  </p>
                ) : null}
              </form>

              {/* Submitted bugs history */}
              <div className="space-y-2">
                <p className="font-mono text-[11px] font-bold uppercase text-[#63534B]">
                  Báo lỗi đã gửi ({bugs.length})
                </p>

                {bugsLoading && bugs.length === 0 ? (
                  <p className="py-3 text-center font-mono text-xs text-[#63534B]">
                    Đang tải danh sách...
                  </p>
                ) : bugs.length === 0 ? (
                  <p className="border-2 border-dashed border-[#241917]/25 p-3 text-center text-xs text-[#63534B]">
                    Bạn chưa gửi phiếu báo lỗi nào.
                  </p>
                ) : (
                  bugs.map((bug) => {
                    const meta = BUG_STATUS_META[bug.status];
                    return (
                      <article
                        key={bug.id}
                        className="border-2 border-[#241917] bg-[#FFFDF8] p-2.5 shadow-[2px_2px_0px_#241917]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-xs font-bold text-[#241917]">
                            {bug.title}
                          </h3>
                          <span
                            className={`shrink-0 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-[#63534B]">
                          {bug.description}
                        </p>
                        {bug.attachmentUrls.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {bug.attachmentUrls.map((url, idx) => (
                              <a
                                key={`${bug.id}-img-${idx}`}
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block border border-[#241917]"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={url}
                                  alt={`Ảnh lỗi ${idx + 1}`}
                                  className="h-12 w-12 object-cover"
                                />
                              </a>
                            ))}
                          </div>
                        ) : null}
                        {bug.shopReply ? (
                          <div className="mt-2 border-l-4 border-[#2B5B84] bg-[#F6EFE2] px-2 py-1.5 text-[11px] text-[#241917]">
                            <strong className="text-[#2B5B84]">
                              Quầy 115 phản hồi:
                            </strong>{" "}
                            {bug.shopReply}
                          </div>
                        ) : null}
                        <p className="mt-1.5 font-mono text-[10px] text-[#63534B]">
                          {bug.pagePath} · {formatShortTime(bug.createdAt)}
                        </p>
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* Floating Pixel Toggle Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? "Thu gọn hỗ trợ" : "Mở hỗ trợ & báo lỗi"}
        className="pixel-btn relative flex items-center gap-2 border-2 border-[#241917] bg-[#2B5B84] px-3.5 py-2.5 text-xs font-bold text-white shadow-[3px_3px_0px_#241917] hover:bg-[#1E4363]"
      >
        <MessageSquare className="h-4 w-4 shrink-0" />
        <span className="font-pixel text-[11px]">Hỗ trợ</span>
        {summary.totalUnreadCount > 0 ? (
          <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center border-2 border-[#241917] bg-[#C82829] px-1 font-mono text-[10px] font-bold text-white">
            {summary.totalUnreadCount}
          </span>
        ) : null}
      </button>
    </div>
  );
}
