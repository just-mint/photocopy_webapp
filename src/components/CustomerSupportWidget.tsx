"use client";

import {
  ArrowDown,
  Bug,
  ImagePlus,
  MessageSquare,
  Send,
  Tag,
  X,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeAdaptiveChatPollDelayMs,
  generateClientMessageId,
  mergeMessagesBySeq,
  NEAR_BOTTOM_THRESHOLD_PX,
  SUPPORT_BROADCAST_CHANNEL,
} from "@/domain/support-sync";
import type { BugReportStatus } from "@/domain/types";
import { uploadSupportImages } from "@/lib/support-upload";
import type {
  CustomerBugReportItem,
  CustomerChatSyncResult,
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
  const [hasUnseenBelow, setHasUnseenBelow] = useState(false);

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

  // Sync authority, cursors, and race guards
  const isChatOpenActive =
    !isHiddenRoute &&
    open &&
    activeTab === "chat" &&
    Boolean(summary?.authenticated);
  const isChatOpenActiveRef = useRef(isChatOpenActive);
  isChatOpenActiveRef.current = isChatOpenActive;

  const mountedRef = useRef(true);
  const conversationIdRef = useRef<string | null>(null);

  const summaryReqGenRef = useRef(0);
  const summaryAbortRef = useRef<AbortController | null>(null);

  const syncReqGenRef = useRef(0);
  const syncAbortRef = useRef<AbortController | null>(null);
  const syncInFlightRef = useRef(false);
  const pendingImmediateSyncRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const consecutiveErrorsRef = useRef(0);
  const lastActivityMsRef = useRef<number>(Date.now());

  // Contiguous server delivery cursor (only advances from /sync, NEVER from send response alone)
  const deliveryCursorRef = useRef<number | undefined>(undefined);
  const ackedSeqRef = useRef<number>(0);
  const isAnchoredBottomRef = useRef<boolean>(true);
  const chatSendingRef = useRef<boolean>(false);
  const clientMsgIdRef = useRef<string>(generateClientMessageId());
  const pendingUploadRef = useRef<{
    clientMessageId: string;
    keys: string[];
  } | null>(null);
  const broadcastRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const postSupportViewToSw = useCallback(
    (isOpenView: boolean, convId: string | null) => {
      try {
        navigator.serviceWorker?.controller?.postMessage({
          type: "PHOTOCOPY115_SUPPORT_VIEW",
          role: "customer",
          open: isOpenView,
          conversationId: convId,
        });
      } catch {
        // Ignore if service worker controller is unavailable
      }
    },
    [],
  );

  const checkNearBottom = useCallback((): boolean => {
    const el = chatScrollRef.current;
    // Never treat an unmounted/hidden scroll container as "near bottom"
    if (!el) return false;
    return (
      el.scrollHeight - el.scrollTop - el.clientHeight <=
      NEAR_BOTTOM_THRESHOLD_PX
    );
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isAnchoredBottomRef.current = true;
    setHasUnseenBelow(false);
  }, []);

  const broadcastCustomerMutation = useCallback(() => {
    try {
      broadcastRef.current?.postMessage({
        type: "chat_mutated",
        scope: "customer",
      });
    } catch {
      // Ignore closed channel
    }
  }, []);

  const refreshSummary = useCallback(async () => {
    // When chat tab is open, Customer Chat Sync is the sole unread authority
    if (isHiddenRoute || isChatOpenActiveRef.current) return;

    summaryAbortRef.current?.abort();
    const controller = new AbortController();
    summaryAbortRef.current = controller;
    const reqGen = ++summaryReqGenRef.current;

    try {
      const qs = contextOrderId
        ? `?orderId=${encodeURIComponent(contextOrderId)}`
        : "";
      const res = await fetch(`/api/support/customer/summary${qs}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as SummaryResponse;
      if (reqGen !== summaryReqGenRef.current || isChatOpenActiveRef.current) {
        return;
      }
      setSummary(data);
    } catch {
      // Ignore abort / transient offline errors
    }
  }, [contextOrderId, isHiddenRoute]);

  const runChatSync = useCallback(
    async (opts?: { forceFull?: boolean; explicitAckSeq?: number }) => {
      if (!isChatOpenActiveRef.current) return;
      if (syncInFlightRef.current) {
        pendingImmediateSyncRef.current = true;
        return;
      }

      syncInFlightRef.current = true;
      const controller = new AbortController();
      syncAbortRef.current = controller;
      const reqGen = ++syncReqGenRef.current;

      const isVisible =
        typeof document !== "undefined" &&
        document.visibilityState === "visible";
      const nearBottomBefore = checkNearBottom();
      isAnchoredBottomRef.current = nearBottomBefore;

      // Cap acknowledgements strictly at the contiguous server delivery cursor
      const contiguousSeq = deliveryCursorRef.current ?? 0;
      const desiredAck =
        opts?.explicitAckSeq !== undefined
          ? Math.min(opts.explicitAckSeq, contiguousSeq)
          : isVisible && nearBottomBefore && contiguousSeq > ackedSeqRef.current
            ? contiguousSeq
            : undefined;

      const payload: {
        afterSeq?: number;
        ackSeq?: number;
        orderId?: string | null;
      } = {
        orderId: contextOrderId,
      };
      if (!opts?.forceFull && deliveryCursorRef.current !== undefined) {
        payload.afterSeq = deliveryCursorRef.current;
      }
      if (desiredAck !== undefined && desiredAck > ackedSeqRef.current) {
        payload.ackSeq = desiredAck;
      }

      let shouldFollowUpImmediately = false;

      try {
        const res = await fetch("/api/support/customer/chat/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          signal: controller.signal,
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          if (reqGen === syncReqGenRef.current) {
            consecutiveErrorsRef.current += 1;
          }
          return;
        }

        const data = (await res.json()) as CustomerChatSyncResult;
        if (
          !mountedRef.current ||
          reqGen !== syncReqGenRef.current ||
          !isChatOpenActiveRef.current
        ) {
          return;
        }

        consecutiveErrorsRef.current = 0;
        if (data.conversationId) {
          conversationIdRef.current = data.conversationId;
          postSupportViewToSw(true, data.conversationId);
        }
        ackedSeqRef.current = Math.max(ackedSeqRef.current, data.acknowledgedSeq);
        deliveryCursorRef.current = data.nextCursor;

        // Capture scroll anchor BEFORE mutating message list
        const anchorNow = checkNearBottom();
        isAnchoredBottomRef.current = anchorNow;

        let newIncomingCount = 0;

        if (data.isDelta) {
          if (data.messages.length > 0) {
            lastActivityMsRef.current = Date.now();
            newIncomingCount = data.messages.filter(
              (m) => m.senderRole === "counter",
            ).length;
            setMessages((prev) => mergeMessagesBySeq(prev, data.messages));
          }
        } else {
          setMessages(data.messages);
          if (data.messages.length > 0) {
            lastActivityMsRef.current = Date.now();
          }
        }

        // Only auto-ack contiguous delivered cursor when visible & anchored at bottom
        const willAutoAckNow =
          isVisible &&
          (anchorNow || !data.isDelta) &&
          !data.hasMore &&
          data.nextCursor > ackedSeqRef.current;

        setSummary({
          authenticated: true,
          ...data.summary,
          unreadChatCount: willAutoAckNow ? 0 : data.summary.unreadChatCount,
          totalUnreadCount:
            (willAutoAckNow ? 0 : data.summary.unreadChatCount) +
            data.summary.unreadBugCount,
        });

        if (!data.isDelta || (newIncomingCount > 0 && anchorNow)) {
          requestAnimationFrame(() => scrollToBottom());
        } else if (newIncomingCount > 0 && !anchorNow) {
          setHasUnseenBelow(true);
        }

        if (data.hasMore || willAutoAckNow) {
          shouldFollowUpImmediately = true;
        }
      } catch {
        if (
          mountedRef.current &&
          reqGen === syncReqGenRef.current &&
          !controller.signal.aborted
        ) {
          consecutiveErrorsRef.current += 1;
        }
      } finally {
        // Only the active generation may release single-flight lock & schedule the next timer
        if (mountedRef.current && reqGen === syncReqGenRef.current) {
          syncInFlightRef.current = false;
          if (
            isChatOpenActiveRef.current &&
            (shouldFollowUpImmediately || pendingImmediateSyncRef.current)
          ) {
            pendingImmediateSyncRef.current = false;
            if (syncTimerRef.current !== null) {
              window.clearTimeout(syncTimerRef.current);
              syncTimerRef.current = null;
            }
            syncTimerRef.current = window.setTimeout(() => {
              void runChatSync();
            }, 80);
          } else if (isChatOpenActiveRef.current) {
            const delay = computeAdaptiveChatPollDelayMs({
              isOpen: true,
              lastActivityMs: lastActivityMsRef.current,
              consecutiveErrors: consecutiveErrorsRef.current,
            });
            if (syncTimerRef.current !== null) {
              window.clearTimeout(syncTimerRef.current);
            }
            if (document.visibilityState === "visible") {
              syncTimerRef.current = window.setTimeout(() => {
                void runChatSync();
              }, delay);
            }
          }
        }
      }
    },
    [checkNearBottom, contextOrderId, postSupportViewToSw, scrollToBottom],
  );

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

  // Poll summary ONLY when chat tab is NOT open (avoids competing unread authority!)
  useEffect(() => {
    if (isHiddenRoute) return;
    if (isChatOpenActive) {
      summaryAbortRef.current?.abort();
      return;
    }

    void refreshSummary();

    const id = window.setInterval(() => {
      if (document.visibilityState === "visible" && !isChatOpenActiveRef.current) {
        void refreshSummary();
      }
    }, 20000);

    const onFocusOrVis = () => {
      if (document.visibilityState === "visible" && !isChatOpenActiveRef.current) {
        void refreshSummary();
      }
    };
    document.addEventListener("visibilitychange", onFocusOrVis);
    window.addEventListener("focus", onFocusOrVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onFocusOrVis);
      window.removeEventListener("focus", onFocusOrVis);
    };
  }, [isChatOpenActive, isHiddenRoute, refreshSummary]);

  // Reset attachOrderContext toggle whenever customer visits a new order page
  useEffect(() => {
    setAttachOrderContext(Boolean(contextOrderId));
  }, [contextOrderId]);

  // Open-tab lifecycle: run unified sync for chat, or load bugs for bug tab
  useEffect(() => {
    if (isHiddenRoute || !open || !summary?.authenticated) {
      syncAbortRef.current?.abort();
      syncReqGenRef.current += 1;
      syncInFlightRef.current = false;
      pendingImmediateSyncRef.current = false;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      postSupportViewToSw(false, null);
      return;
    }

    if (activeTab === "chat") {
      summaryAbortRef.current?.abort();
      lastActivityMsRef.current = Date.now();
      consecutiveErrorsRef.current = 0;
      setHasUnseenBelow(false);
      isAnchoredBottomRef.current = true;
      postSupportViewToSw(true, conversationIdRef.current);

      // Reopening a long conversation remounts scroll container at top: anchor back to bottom immediately
      requestAnimationFrame(() => scrollToBottom());

      const needsFull = deliveryCursorRef.current === undefined;
      setChatLoading(needsFull);

      void runChatSync({ forceFull: needsFull }).finally(() => {
        if (mountedRef.current) setChatLoading(false);
      });

      const onWakeup = () => {
        if (document.visibilityState === "visible" && isChatOpenActiveRef.current) {
          lastActivityMsRef.current = Date.now();
          void runChatSync();
        }
      };
      document.addEventListener("visibilitychange", onWakeup);
      window.addEventListener("focus", onWakeup);

      return () => {
        document.removeEventListener("visibilitychange", onWakeup);
        window.removeEventListener("focus", onWakeup);
        syncAbortRef.current?.abort();
        syncReqGenRef.current += 1;
        syncInFlightRef.current = false;
        pendingImmediateSyncRef.current = false;
        if (syncTimerRef.current !== null) {
          window.clearTimeout(syncTimerRef.current);
          syncTimerRef.current = null;
        }
        postSupportViewToSw(false, null);
      };
    }

    // Bug tab active
    syncAbortRef.current?.abort();
    syncReqGenRef.current += 1;
    syncInFlightRef.current = false;
    pendingImmediateSyncRef.current = false;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    postSupportViewToSw(false, null);
    setBugsLoading(true);
    void loadBugs(true).finally(() => {
      if (mountedRef.current) setBugsLoading(false);
    });
  }, [
    activeTab,
    isHiddenRoute,
    loadBugs,
    open,
    postSupportViewToSw,
    runChatSync,
    scrollToBottom,
    summary?.authenticated,
  ]);

  // Cross-tab BroadcastChannel + Service Worker push instant wakeup
  useEffect(() => {
    if (isHiddenRoute) return;

    const triggerWake = () => {
      if (isChatOpenActiveRef.current) {
        lastActivityMsRef.current = Date.now();
        void runChatSync();
      } else {
        void refreshSummary();
      }
    };

    if (typeof BroadcastChannel !== "undefined") {
      try {
        const ch = new BroadcastChannel(SUPPORT_BROADCAST_CHANNEL);
        broadcastRef.current = ch;
        ch.onmessage = (event) => {
          if (
            event.data?.type === "chat_mutated" &&
            event.data?.scope === "customer"
          ) {
            triggerWake();
          }
        };
      } catch {
        broadcastRef.current = null;
      }
    }

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "PHOTOCOPY115_PUSH") {
        triggerWake();
      }
    };
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : null;
    sw?.addEventListener("message", onSwMessage);

    return () => {
      sw?.removeEventListener("message", onSwMessage);
      broadcastRef.current?.close();
      broadcastRef.current = null;
    };
  }, [isHiddenRoute, refreshSummary, runChatSync]);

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
    if (chatSendingRef.current) return;
    const rawBody = chatBody;
    const trimmed = rawBody.trim();
    const filesSnapshot = chatFiles;
    if (!trimmed && filesSnapshot.length === 0) return;

    chatSendingRef.current = true;
    setChatSending(true);
    setChatError(null);
    lastActivityMsRef.current = Date.now();

    const currentClientMessageId = clientMsgIdRef.current;

    try {
      let attachmentKeys: string[] = [];
      if (filesSnapshot.length > 0) {
        // Reuse already-uploaded keys on retry of the same logical message so idempotency succeeds
        if (
          pendingUploadRef.current &&
          pendingUploadRef.current.clientMessageId === currentClientMessageId
        ) {
          attachmentKeys = pendingUploadRef.current.keys;
        } else {
          attachmentKeys = await uploadSupportImages(filesSnapshot, "customer");
          pendingUploadRef.current = {
            clientMessageId: currentClientMessageId,
            keys: attachmentKeys,
          };
        }
      }

      const canAckOnSend =
        document.visibilityState === "visible" &&
        isAnchoredBottomRef.current &&
        (deliveryCursorRef.current ?? 0) > 0;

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
          clientMessageId: currentClientMessageId,
          ackSeq: canAckOnSend ? deliveryCursorRef.current : undefined,
        }),
      });
      const data = (await res.json()) as {
        message?: SupportMessageItem;
        error?: string;
      };
      if (!res.ok || !data.message) {
        throw new Error(data.error ?? "Không gửi được tin nhắn.");
      }

      // Display immediately via deduplicated merge, WITHOUT advancing deliveryCursorRef
      setMessages((prev) => mergeMessagesBySeq(prev, [data.message!]));
      // Only clear composer if user hasn't started typing a new message mid-send
      setChatBody((cur) => (cur === rawBody ? "" : cur));
      setChatFiles((cur) => (cur === filesSnapshot ? [] : cur));
      pendingUploadRef.current = null;
      clientMsgIdRef.current = generateClientMessageId();
      requestAnimationFrame(() => scrollToBottom());
      broadcastCustomerMutation();
      void runChatSync();
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Gửi tin nhắn thất bại.",
      );
    } finally {
      chatSendingRef.current = false;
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
          <div className="bg-[#FFFCF2]">
            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
              <div className="min-w-0">
                <p className="font-pixel text-xs font-bold text-[#B9231B] truncate">
                  {summary.shop.shopName} · HỖ TRỢ
                </p>
                <p className="font-mono text-[11px] text-[#685046] truncate">
                  {summary.customer.displayName} ({summary.customer.phone})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Đóng khung hỗ trợ"
                className="pixel-btn-sm flex h-7 w-7 shrink-0 items-center justify-center bg-[#FFF3D9] text-[#291B16] hover:bg-[#F2E3C5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="pixel-awning-strip w-full" aria-hidden="true" />
          </div>

          {/* 2 Tabs */}
          <div className="grid grid-cols-2 border-b-2 border-[#291B16] bg-[#F2E3C5]">
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold transition-colors ${
                activeTab === "chat"
                  ? "bg-[#176347] text-white"
                  : "text-[#291B16] hover:bg-[#FFF3D9]"
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>Nhắn tiệm</span>
              {summary.unreadChatCount > 0 ? (
                <span className="border border-[#291B16] bg-[#B9231B] px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                  {summary.unreadChatCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("bug")}
              className={`flex items-center justify-center gap-1.5 border-l-2 border-[#291B16] px-3 py-2 text-xs font-bold transition-colors ${
                activeTab === "bug"
                  ? "bg-[#176347] text-white"
                  : "text-[#291B16] hover:bg-[#FFF3D9]"
              }`}
            >
              <Bug className="h-3.5 w-3.5" />
              <span>Báo lỗi</span>
              {summary.unreadBugCount > 0 ? (
                <span className="border border-[#291B16] bg-[#B9231B] px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                  {summary.unreadBugCount}
                </span>
              ) : null}
            </button>
          </div>

          {/* Tab Body */}
          {activeTab === "chat" ? (
            <div className="relative flex min-h-0 flex-1 flex-col bg-[#FFFCF2]">
              {!summary.shop.isOpen ? (
                <div className="border-b-2 border-[#984500] bg-[#FFEDAB] px-3 py-2 text-[11px] font-medium text-[#875500]">
                  Tiệm đang tạm nghỉ ({summary.shop.openingHoursText}). Bạn cứ
                  nhắn trước, tiệm mở lại sẽ trả lời ngay.
                </div>
              ) : null}

              <div
                ref={chatScrollRef}
                onScroll={() => {
                  const near = checkNearBottom();
                  isAnchoredBottomRef.current = near;
                  const contiguous = deliveryCursorRef.current ?? 0;
                  if (near && hasUnseenBelow) {
                    setHasUnseenBelow(false);
                    if (contiguous > ackedSeqRef.current) {
                      void runChatSync({
                        explicitAckSeq: contiguous,
                      });
                    }
                  }
                }}
                className="flex-1 space-y-2.5 overflow-y-auto p-3"
              >
                {chatLoading && messages.length === 0 ? (
                  <p className="py-6 text-center font-mono text-xs text-[#685046]">
                    Đang tải tin nhắn...
                  </p>
                ) : messages.length === 0 ? (
                  <div className="pixel-panel p-3 text-xs leading-relaxed text-[#685046]">
                    Xin chào{" "}
                    <strong className="text-[#291B16]">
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
                          className={`max-w-[85%] border-2 border-[#291B16] px-2.5 py-2 text-xs shadow-[2px_2px_0px_#291B16] ${
                            isCustomer
                              ? "bg-[#176347] text-white"
                              : "bg-[#FFF3D9] text-[#291B16]"
                          }`}
                        >
                          {msg.orderPickupCode ? (
                            <span
                              className={`mb-1 inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isCustomer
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
                            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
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
                                    alt={`Ảnh đính kèm ${idx + 1}`}
                                    onLoad={() => {
                                      if (isAnchoredBottomRef.current) {
                                        scrollToBottom();
                                      }
                                    }}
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
                        <span className="mt-1 font-mono text-[10px] text-[#685046]">
                          {isCustomer ? "Bạn" : "Quầy 115"} ·{" "}
                          {formatShortTime(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {hasUnseenBelow ? (
                <button
                  type="button"
                  onClick={() => {
                    scrollToBottom();
                    const contiguous = deliveryCursorRef.current ?? 0;
                    if (contiguous > ackedSeqRef.current) {
                      void runChatSync({
                        explicitAckSeq: contiguous,
                      });
                    }
                  }}
                  className="pixel-btn-sm absolute bottom-16 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 bg-[#B9231B] px-2.5 py-1 text-[11px] font-bold text-white shadow-[2px_2px_0px_#291B16]"
                >
                  <span>Tin nhắn mới</span>
                  <ArrowDown className="h-3 w-3" />
                </button>
              ) : null}

              {/* Chat composer */}
              <div className="border-t-2 border-[#291B16] bg-[#FFF3D9] p-2.5">
                {summary.contextOrder && attachOrderContext ? (
                  <div className="mb-2 flex items-center justify-between border border-[#291B16] bg-[#FFFCF2] px-2 py-1 font-mono text-[11px] text-[#176347]">
                    <span className="flex items-center gap-1 font-bold">
                      <Tag className="h-3 w-3" />
                      Gắn mã đơn {summary.contextOrder.pickupCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachOrderContext(false)}
                      className="text-[#685046] hover:text-[#B9231B]"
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
                        className="flex items-center gap-1 border border-[#291B16] bg-[#FFFCF2] px-2 py-0.5 font-mono text-[10px]"
                      >
                        <span className="max-w-[110px] truncate">
                          {file.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            pendingUploadRef.current = null;
                            clientMsgIdRef.current = generateClientMessageId();
                            setChatFiles((prev) =>
                              prev.filter((_, i) => i !== idx),
                            );
                          }}
                          aria-label="Xóa ảnh"
                          className="text-[#B9231B]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {chatError ? (
                  <p className="mb-1.5 text-[11px] font-semibold text-[#B9231B]">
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
                      pendingUploadRef.current = null;
                      clientMsgIdRef.current = generateClientMessageId();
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
                    className="pixel-btn-sm flex h-9 w-9 shrink-0 items-center justify-center bg-[#FFFCF2] text-[#291B16] hover:bg-[#F2E3C5] disabled:opacity-50"
                  >
                    <ImagePlus className="h-4 w-4" />
                  </button>
                  <textarea
                    rows={1}
                    value={chatBody}
                    onChange={(e) => {
                      if (!chatSendingRef.current) {
                        clientMsgIdRef.current = generateClientMessageId();
                      }
                      setChatBody(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        void handleSendChat();
                      }
                    }}
                    placeholder="Nhập tin nhắn cho tiệm..."
                    className="max-h-24 min-h-[36px] flex-1 resize-none border-2 border-[#291B16] bg-[#FFFCF2] px-2.5 py-1.5 text-xs text-[#291B16] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={
                      chatSending ||
                      (!chatBody.trim() && chatFiles.length === 0)
                    }
                    onClick={() => void handleSendChat()}
                    className="pixel-btn-sm flex h-9 shrink-0 items-center gap-1 bg-[#176347] px-3 text-xs font-bold text-white hover:bg-[#104632] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{chatSending ? "..." : "Gửi"}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-[#FFFCF2] p-3 space-y-3">
              <form
                onSubmit={handleSubmitBug}
                className="pixel-panel space-y-2.5 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#291B16]">
                    Gửi phiếu báo lỗi web
                  </p>
                  <span className="border border-[#291B16] bg-[#FFFCF2] px-1.5 py-0.5 font-mono text-[10px] text-[#685046] truncate max-w-[155px]">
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
                  className="w-full border-2 border-[#291B16] bg-[#FFFCF2] px-2.5 py-1.5 text-xs text-[#291B16] focus:outline-none"
                />

                <textarea
                  rows={2}
                  required
                  minLength={5}
                  maxLength={2500}
                  value={bugDesc}
                  onChange={(e) => setBugDesc(e.target.value)}
                  placeholder="Mô tả bước bạn gặp lỗi để tiệm kiểm tra nhanh..."
                  className="w-full resize-none border-2 border-[#291B16] bg-[#FFFCF2] px-2.5 py-1.5 text-xs text-[#291B16] focus:outline-none"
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
                      className="pixel-btn-sm inline-flex items-center gap-1 bg-[#FFFCF2] px-2.5 py-1 text-[11px] font-semibold text-[#291B16] hover:bg-[#F2E3C5] disabled:opacity-50"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>Ảnh lỗi ({bugFiles.length}/3)</span>
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={bugSubmitting}
                    className="pixel-btn-sm bg-[#B9231B] px-3 py-1 text-xs font-bold text-white hover:bg-[#861B16] disabled:opacity-50"
                  >
                    {bugSubmitting ? "Đang gửi..." : "Gửi báo lỗi"}
                  </button>
                </div>

                {bugFiles.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {bugFiles.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="flex items-center gap-1 border border-[#291B16] bg-[#FFFCF2] px-2 py-0.5 font-mono text-[10px]"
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
                          className="text-[#B9231B]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {bugError ? (
                  <p className="text-[11px] font-semibold text-[#B9231B]">
                    {bugError}
                  </p>
                ) : null}
                {bugSuccess ? (
                  <p className="text-[11px] font-semibold text-[#176347]">
                    {bugSuccess}
                  </p>
                ) : null}
              </form>

              {/* Submitted bugs history */}
              <div className="space-y-2">
                <p className="font-mono text-[11px] font-bold uppercase text-[#685046]">
                  Báo lỗi đã gửi ({bugs.length})
                </p>

                {bugsLoading && bugs.length === 0 ? (
                  <p className="py-3 text-center font-mono text-xs text-[#685046]">
                    Đang tải danh sách...
                  </p>
                ) : bugs.length === 0 ? (
                  <p className="border-2 border-dashed border-[#291B16]/25 p-3 text-center text-xs text-[#685046]">
                    Bạn chưa gửi phiếu báo lỗi nào.
                  </p>
                ) : (
                  bugs.map((bug) => {
                    const meta = BUG_STATUS_META[bug.status];
                    return (
                      <article
                        key={bug.id}
                        className="border-2 border-[#291B16] bg-[#FFFCF2] p-2.5 shadow-[2px_2px_0px_#291B16]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-xs font-bold text-[#291B16]">
                            {bug.title}
                          </h3>
                          <span
                            className={`shrink-0 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-[#685046]">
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
                                className="block border border-[#291B16]"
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
                          <div className="mt-2 border-l-4 border-[#176347] bg-[#FFF3D9] px-2 py-1.5 text-[11px] text-[#291B16]">
                            <strong className="text-[#176347]">
                              Quầy 115 phản hồi:
                            </strong>{" "}
                            {bug.shopReply}
                          </div>
                        ) : null}
                        <p className="mt-1.5 font-mono text-[10px] text-[#685046]">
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
        className="pixel-btn relative flex items-center gap-2 border-2 border-[#291B16] bg-[#176347] px-3.5 py-2.5 text-xs font-bold text-white shadow-[3px_3px_0px_#291B16] hover:bg-[#104632]"
      >
        <MessageSquare className="h-4 w-4 shrink-0" />
        <span className="font-pixel text-[11px]">Hỗ trợ</span>
        {summary.totalUnreadCount > 0 ? (
          <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] px-1 font-mono text-[10px] font-bold text-white">
            {summary.totalUnreadCount}
          </span>
        ) : null}
      </button>
    </div>
  );
}
