import {
  CUSTOMER_SESSION_COOKIE_NAME,
  verifyCustomerSessionToken,
} from "@/auth/customer-session";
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
  orderCustomerAccountId?: string | null,
): Promise<boolean> {
  const secret = getSessionSecret();

  const counterToken = cookieStore.get(COUNTER_COOKIE_NAME)?.value;
  const counterAuth = await verifySessionToken(counterToken, "counter", secret);
  if (counterAuth.valid) {
    return true;
  }

  return hasCustomerOrderAccess(cookieStore, orderId, orderAccessTokenHash, orderCustomerAccountId);
}

export async function hasCustomerOrderAccess(
  cookieStore: CookieReader,
  orderId: string,
  orderAccessTokenHash: string,
  orderCustomerAccountId?: string | null,
): Promise<boolean> {
  const secret = getSessionSecret();
  if (orderCustomerAccountId) {
    const customerSessionToken = cookieStore.get(
      CUSTOMER_SESSION_COOKIE_NAME,
    )?.value;
    const customerAuth = await verifyCustomerSessionToken(
      customerSessionToken,
      secret,
    );
    if (customerAuth.valid && customerAuth.accountId === orderCustomerAccountId) {
      return true;
    }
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
