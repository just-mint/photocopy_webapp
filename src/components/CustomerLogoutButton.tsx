"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function CustomerLogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function handleLogout() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/customer/logout", { method: "POST" });
      router.push("/");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={handleLogout}
      className="pixel-btn-sm inline-flex select-none items-center gap-1.5 bg-[#FFFDF8] px-3 py-1.5 text-xs font-bold text-[#241917] hover:bg-[#FEE2E2] hover:text-[#991B1B] disabled:opacity-50"
    >
      <LogOut className="h-3.5 w-3.5" />
      <span>{busy ? "Đang thoát..." : "Đăng xuất"}</span>
    </button>
  );
}
