import {
  CUSTOMER_ORDERS_COOKIE,
  ORDER_VERIFIED_COOKIE,
  matchesOrderAccessToken,
  parseCustomerOrdersCookie,
  parseVerifiedOrdersCookie,
} from "@/auth/order-access";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";

export interface CookieReader {
  get(name: string): { value: string } | undefined;
}

export async function canReadOrder(
  cookieStore: CookieReader,
  orderId: string,
  orderAccessTokenHash: string,
): Promise<boolean> {
  const counterToken = cookieStore.get(COUNTER_COOKIE_NAME)?.value;
  const counterAuth = await verifySessionToken(
    counterToken,
    "counter",
    getSessionSecret(),
  );
  if (counterAuth.valid) {
    return true;
  }

  const customerMap = parseCustomerOrdersCookie(
    cookieStore.get(CUSTOMER_ORDERS_COOKIE)?.value,
  );
  const rawOrderToken = customerMap.get(orderId);
  if (matchesOrderAccessToken(rawOrderToken, orderAccessTokenHash)) {
    return true;
  }

  const verifiedSet = parseVerifiedOrdersCookie(
    cookieStore.get(ORDER_VERIFIED_COOKIE)?.value,
  );
  return verifiedSet.has(orderId);
}
