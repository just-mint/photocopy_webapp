"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";

export function CustomerLogoutButton() {
  const [busy, setBusy] = useState(false);

  async function handleLogout() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/customer/logout", { method: "POST" });
    } finally {
      window.location.assign("/");
    }
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={handleLogout}
      className="pixel-btn-sm inline-flex select-none items-center gap-1.5 bg-[#FFFCF2] px-3 py-1.5 text-xs font-bold text-[#291B16] hover:bg-[#FFD9CB] hover:text-[#861B16] disabled:opacity-50"
    >
      <LogOut className="h-3.5 w-3.5" />
      <span>{busy ? "Đang thoát..." : "Đăng xuất"}</span>
    </button>
  );
}
