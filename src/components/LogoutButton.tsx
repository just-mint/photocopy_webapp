"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";

export function LogoutButton() {
  const [loading, setLoading] = useState(false);

  async function handleLogout() {
    if (loading) return;
    setLoading(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/counter/login");
    }
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={loading}
      className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#E6E2DA] bg-white px-3 py-1.5 text-xs font-medium text-[#57534E] transition-colors hover:border-[#D6D3CD] hover:text-[#18181B] disabled:opacity-50"
    >
      <LogOut className="h-3.5 w-3.5" />
      <span>{loading ? "Đang thoát..." : "Đăng xuất"}</span>
    </button>
  );
}
