import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

test.beforeEach(async ({ request }) => {
  const health = await request.get("/api/health");
  expect(await health.json()).toMatchObject({
    ok: true, environment: "local", dbAdapter: "pglite", storageAdapter: "local",
  });
});

async function selectPdf(page: Page, pages = 4) {
  const pdf = await PDFDocument.create();
  for (let n = 1; n <= pages; n++) pdf.addPage().drawText("QA " + n);
  await page.locator('form input[type="file"]').first().setInputFiles({
    name: "sample.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()),
  });
  await expect(page.getByText("sample.pdf", { exact: true }).first()).toBeVisible();
}

async function direct(page: Page, phone: string) {
  await page.goto("/in-truc-tiep");
  await selectPdf(page);
  await page.locator("#customer-name").fill("QA Mobile");
  await page.locator("#customer-phone").fill(phone);
}

function submitButton(page: Page) {
  return page.getByRole("button", { name: "Gửi đơn in", exact: true });
}

async function send(page: Page) {
  const response = page.waitForResponse((res) =>
    res.url().endsWith("/api/orders") && res.request().method() === "POST",
  );
  await submitButton(page).click();
  const result = await response;
  expect(result.ok()).toBeTruthy();
  const data = await result.json();
  await expect(page).toHaveURL(new RegExp("/orders/" + data.orderId + "$"));
  await expect(page.locator("h1")).toHaveText(data.pickupCode);
  return data;
}

async function openCounter(counter: Page) {
  await counter.goto("/counter");
  await counter.locator("#pin-input").fill("3741");
  await counter.getByRole("button", { name: "Mở màn hình quầy" }).click();
  await expect(counter).toHaveURL(/\/counter$/);
}

async function openReports(counter: Page) {
  await counter.goto("/counter/reports");
  await counter.locator("#pin-input").fill("8562");
  await counter.getByRole("button", { name: "Xác nhận quyền chủ quán" }).click();
  await expect(counter).toHaveURL(/\/counter\/reports$/);
}

test("mobile order, counter printing, pickup board and cash report", async ({ page, browser, baseURL }) => {
  await direct(page, "0900000001");
  const order = await send(page);
  expect(order).toMatchObject({ status: "queued", estimatedPriceVnd: 1000 });
  const counter = await browser.newPage({ baseURL, viewport: { width: 1366, height: 900 } });
  try {
    await openCounter(counter);
    const card = counter.getByRole("article").filter({ hasText: order.pickupCode });
    await card.getByRole("button", { name: "Bắt đầu in", exact: true }).click();
    await expect(page.getByText("Đang in & gia công", { exact: true })).toBeVisible();
    await card.getByRole("button", { name: /Đã in xong · Lên bảng nhận/ }).click();
    await expect(page.getByText("Đã in xong · Mời nhận", { exact: true })).toBeVisible();
    const board = await page.context().newPage();
    await board.goto("/board");
    await expect(board.getByText(order.pickupCode, { exact: true }).first()).toBeVisible();
    await board.close();
    await card.getByRole("button", { name: /Đã thu Tiền mặt/ }).click();
    await expect(page.getByText("Đã giao & thanh toán", { exact: true })).toBeVisible();
    await openReports(counter);
    const row = counter.getByRole("row").filter({ hasText: order.pickupCode });
    await expect(row).toContainText("Tiền mặt");
    await expect(row).toContainText("1.000đ");
  } finally {
    await counter.close();
  }
});

test("customer cancels a queued job", async ({ page }) => {
  await direct(page, "0900000002");
  await send(page);
  await page.getByRole("button", { name: "Hủy đơn này" }).click();
  await page.getByRole("button", { name: "Xác nhận hủy đơn" }).click();
  await expect(page.getByText("Đã hủy", { exact: true }).first()).toBeVisible();
});

test("a lost response recovers the same order without another upload", async ({ page }) => {
  await direct(page, "0900000003");
  let originalId = "";
  let batches = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/uploads/presign")) batches++;
  });
  await page.route("**/api/orders", async (route) => {
    const committed = await route.fetch();
    originalId = (await committed.json()).orderId;
    await route.abort("failed");
  }, { times: 1 });
  await submitButton(page).click();
  await expect.poll(() => originalId).toBeTruthy();
  await expect(submitButton(page)).toBeEnabled();
  expect((await send(page)).orderId).toBe(originalId);
  expect(batches).toBe(1);
});

test("remote signup, deposit threshold and fully paid pickup", async ({ page, browser, baseURL }) => {
  await page.goto("/tai-nha");
  await page.getByRole("button", { name: "Tạo tài khoản mới" }).click();
  await page.getByPlaceholder("Ví dụ: Minh, Chị Lan").fill("QA Remote");
  await page.locator('form input[type="tel"]').fill("0900000004");
  await page.locator('form input[type="email"]').fill("customer@example.com");
  await page.locator('form input[type="password"]').fill("Playwright-test-only");
  await page.getByRole("button", { name: "Đăng ký & tiếp tục" }).click();
  await expect(page).toHaveURL(/\/tai-nha$/);
  await selectPdf(page, 250);
  await expect(page.locator("#customer-phone")).toHaveValue("0900000004");
  await expect(page.getByText(/Cọc dự kiến · 50.000đ/)).toBeVisible();
  const order = await send(page);
  expect(order).toMatchObject({
    status: "awaiting_deposit", requiresDeposit: true, estimatedPriceVnd: 50000,
  });
  const counter = await browser.newPage({ baseURL });
  try {
    await openCounter(counter);
    const card = counter.getByRole("article").filter({ hasText: order.pickupCode });
    await card.getByLabel(/Số tiền VietQR thực nhận/).fill("50000");
    await card.getByRole("button", { name: /Xác nhận đã cọc/ }).click();
    await expect(page.getByText(/Không cần chuyển thêm/)).toBeVisible();
    await expect(page.getByText("Thanh toán chuyển khoản VietQR")).toHaveCount(0);
    await card.getByRole("button", { name: "Bắt đầu in", exact: true }).click();
    await card.getByRole("button", { name: /Đã in xong · Lên bảng nhận/ }).click();
    await expect(card.getByRole("button", { name: /Đã thu/ })).toHaveCount(0);
    await card.getByRole("button", { name: /Không thu thêm/ }).click();
    await expect(page.getByText("Đã giao & thanh toán", { exact: true })).toBeVisible();
  } finally {
    await counter.close();
  }
});

test("ten consecutive mobile orders reach pickup and reconcile", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  const codes = new Set<string>();
  const ids = new Set<string>();
  const counter = await browser.newPage({ baseURL });
  try {
    await openCounter(counter);
    for (let index = 0; index < 10; index++) {
      await direct(page, "090000001" + index);
      const order = await send(page);
      expect(order.status).toBe("queued");
      codes.add(order.pickupCode);
      ids.add(order.orderId);
      await counter.reload();
      const card = counter.getByRole("article").filter({ hasText: order.pickupCode });
      await card.getByRole("button", { name: "Bắt đầu in", exact: true }).click();
      await card.getByRole("button", { name: /Đã in xong · Lên bảng nhận/ }).click();
      const payment = index % 2 === 0 ? /Đã thu Tiền mặt/ : /Đã thu VietQR/;
      await card.getByRole("button", { name: payment }).click();
      await expect(card).toHaveCount(0);
      await page.reload();
      await expect(page.getByText("Đã giao & thanh toán", { exact: true })).toBeVisible();
    }
    expect(codes.size).toBe(10);
    expect(ids.size).toBe(10);
    await openReports(counter);
    let index = 0;
    for (const code of codes) {
      const row = counter.getByRole("row").filter({ hasText: code });
      await expect(row).toContainText(index % 2 === 0 ? "Tiền mặt" : "VietQR");
      await expect(row).toContainText("1.000đ");
      index++;
    }
  } finally {
    await counter.close();
  }
});
