import net from "node:net";
import tls from "node:tls";

export interface GmailSmtpConfig {
  user: string;
  appPassword: string;
}

export interface SendGmailOtpParams {
  toEmail: string;
  displayName: string;
  otpCode: string;
  shopName?: string;
}

export interface SendGmailOtpOptions {
  smtpHost?: string;
  smtpPort?: number;
  usePlainTcpForTests?: boolean;
  user?: string;
  appPassword?: string;
  timeoutMs?: number;
}

const STRICT_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function getGmailSmtpConfig(): GmailSmtpConfig | null {
  const user = process.env.GMAIL_USER?.trim() ?? "";
  const appPassword = (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "");
  if (!user || !appPassword) {
    return null;
  }
  return { user, appPassword };
}

export function isGmailSmtpConfigured(): boolean {
  return Boolean(getGmailSmtpConfig());
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "***";
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function assertSafeEmailAddress(email: string, label: string): string {
  const trimmed = email.trim();
  if (
    !STRICT_EMAIL_REGEX.test(trimmed) ||
    /[\r\n<>]/.test(trimmed)
  ) {
    throw new Error(`${label} không hợp lệ.`);
  }
  return trimmed;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapBase64(text: string): string {
  const b64 = Buffer.from(text, "utf8").toString("base64");
  return b64.match(/.{1,76}/g)?.join("\r\n") ?? b64;
}

export async function sendGmailOtpEmail(
  params: SendGmailOtpParams,
  options?: SendGmailOtpOptions,
): Promise<void> {
  const envCfg = getGmailSmtpConfig();
  const user = assertSafeEmailAddress(
    options?.user ?? envCfg?.user ?? "",
    "Email gửi (GMAIL_USER)",
  );
  const appPassword = (options?.appPassword ?? envCfg?.appPassword ?? "").replace(
    /\s+/g,
    "",
  );
  if (!appPassword) {
    throw new Error("Thiếu mật khẩu ứng dụng Gmail (GMAIL_APP_PASSWORD).");
  }

  const toEmail = assertSafeEmailAddress(params.toEmail, "Email nhận OTP");
  const shopName = (params.shopName ?? "Photocopy 115")
    .replace(/[\r\n<>"]/g, "")
    .trim();
  const host = options?.smtpHost?.trim() || "smtp.gmail.com";
  const port = options?.smtpPort ?? 465;
  const timeoutMs = options?.timeoutMs ?? 15_000;

  const socket: net.Socket = options?.usePlainTcpForTests
    ? net.connect({ host, port })
    : tls.connect({ host, port, servername: host });

  let lineBuffer = "";
  const lineQueue: string[] = [];
  let lineWaiter: ((line: string) => void) | null = null;
  let socketErr: Error | null = null;
  let errorReject: ((err: Error) => void) | null = null;

  const failAll = (err: Error) => {
    if (!socketErr) socketErr = err;
    if (errorReject) {
      const reject = errorReject;
      errorReject = null;
      lineWaiter = null;
      reject(err);
    }
  };

  socket.setTimeout(timeoutMs, () => {
    failAll(new Error("Kết nối tới Gmail SMTP quá thời gian chờ."));
    socket.destroy();
  });

  socket.on("error", (err) => {
    failAll(err);
  });

  socket.on("close", () => {
    if (lineQueue.length === 0) {
      failAll(new Error("Kết nối Gmail SMTP đã đóng bất ngờ."));
    }
  });

  socket.on("data", (chunk: Buffer) => {
    lineBuffer += chunk.toString("utf8");
    let nlIndex = lineBuffer.indexOf("\n");
    while (nlIndex >= 0) {
      const line = lineBuffer.slice(0, nlIndex).replace(/\r$/, "");
      lineBuffer = lineBuffer.slice(nlIndex + 1);
      if (lineWaiter) {
        const resolve = lineWaiter;
        lineWaiter = null;
        errorReject = null;
        resolve(line);
      } else {
        lineQueue.push(line);
      }
      nlIndex = lineBuffer.indexOf("\n");
    }
  });

  const readLine = (): Promise<string> => {
    if (lineQueue.length > 0) {
      return Promise.resolve(lineQueue.shift()!);
    }
    if (socketErr) {
      return Promise.reject(socketErr);
    }
    return new Promise<string>((resolve, reject) => {
      lineWaiter = resolve;
      errorReject = reject;
    });
  };

  const readSmtpResponse = async (
    expectedCodes: number[],
  ): Promise<{ code: number; message: string }> => {
    const lines: string[] = [];
    while (true) {
      const line = await readLine();
      lines.push(line);
      const match = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!match) continue;
      if (match[2] === " ") {
        const code = Number(match[1]);
        const message = lines.join("\n");
        if (!expectedCodes.includes(code)) {
          throw new Error(`Gmail SMTP trả về mã ${code}: ${match[3]}`);
        }
        return { code, message };
      }
    }
  };

  const sendCommand = async (
    cmd: string,
    expectedCodes: number[],
  ): Promise<void> => {
    socket.write(`${cmd}\r\n`);
    await readSmtpResponse(expectedCodes);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const onConnect = () => {
        socket.removeListener("error", onErr);
        resolve();
      };
      const onErr = (err: Error) => {
        reject(err);
      };
      if (options?.usePlainTcpForTests) {
        socket.once("connect", onConnect);
      } else {
        socket.once("secureConnect", onConnect);
      }
      socket.once("error", onErr);
    });

    await readSmtpResponse([220]);
    await sendCommand("EHLO photocopy115.local", [250]);

    const authToken = Buffer.from(`\0${user}\0${appPassword}`, "utf8").toString(
      "base64",
    );
    await sendCommand(`AUTH PLAIN ${authToken}`, [235]);
    await sendCommand(`MAIL FROM:<${user}>`, [250]);
    await sendCommand(`RCPT TO:<${toEmail}>`, [250]);
    await sendCommand("DATA", [354]);

    const subjectText = `[${shopName}] Mã OTP khôi phục mật khẩu: ${params.otpCode}`;
    const encodedSubject = `=?UTF-8?B?${Buffer.from(subjectText, "utf8").toString("base64")}?=`;
    const htmlBody = [
      `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:20px;border:2px solid #241917;background:#FFFDF8;color:#241917;">`,
      `<h2 style="margin:0 0 12px;color:#C82829;">${escapeHtml(shopName)}</h2>`,
      `<p style="margin:0 0 12px;">Xin chào <strong>${escapeHtml(params.displayName)}</strong>,</p>`,
      `<p style="margin:0 0 16px;">Mã OTP 6 số để đặt lại mật khẩu tài khoản <strong>Đặt in tại nhà</strong> của bạn là:</p>`,
      `<div style="font-family:monospace;font-size:28px;font-weight:bold;letter-spacing:6px;padding:12px 16px;text-align:center;border:2px solid #241917;background:#F6EFE2;color:#2B5B84;">${escapeHtml(params.otpCode)}</div>`,
      `<p style="margin:16px 0 0;font-size:13px;color:#63534B;">Mã có hiệu lực trong <strong>10 phút</strong>. Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.</p>`,
      `</div>`,
    ].join("");

    const mimeMessage = [
      `From: "${shopName}" <${user}>`,
      `To: <${toEmail}>`,
      `Subject: ${encodedSubject}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/html; charset=UTF-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(htmlBody),
      `.`,
      ``,
    ].join("\r\n");

    socket.write(mimeMessage);
    await readSmtpResponse([250]);

    await sendCommand("QUIT", [221]).catch(() => {});
  } finally {
    if (!socket.destroyed) {
      socket.destroy();
    }
  }
}
