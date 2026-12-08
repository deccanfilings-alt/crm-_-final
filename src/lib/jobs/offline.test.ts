import { describe, expect, it } from "vitest";

import { isOfflineOrder, offlineLabel, offlineOrderId } from "./offline";
import { orderLabel } from "./types";
import { websiteOrderUrl } from "./api";

describe("offline orders", () => {
  it("uses the typed receipt number, cleaned", () => {
    expect(offlineOrderId(" R 1024 ")).toBe("OFF-R-1024");
    expect(offlineOrderId("off-77")).toBe("OFF-77");
    expect(offlineOrderId("R1024", { attempt: 2 })).toBe("OFF-R1024-2");
    expect(offlineOrderId("<bad>")).toBeNull();
  });

  it("makes one up from the India date when none is typed", () => {
    const id = offlineOrderId("", { now: new Date("2026-12-08T20:00:00Z"), random: () => 0 });
    expect(id).toBe("OFF-261209-AAAA"); // 01:30 IST on the 9th
    expect(offlineOrderId(undefined, { attempt: 3, random: () => 0.99 })).toMatch(/^OFF-\d{6}-[A-Z2-9]{4}-3$/);
  });

  it("is labelled Offline and gets no website link", () => {
    expect(isOfflineOrder("OFF-R1024")).toBe(true);
    expect(isOfflineOrder("10234")).toBe(false);
    expect(offlineLabel("OFF-R1024")).toBe("Offline · R1024");
    expect(orderLabel({ website_order_id: "OFF-R1024", website_item_id: null })).toBe("Offline · R1024");
    expect(orderLabel({ website_order_id: "10234", website_item_id: 2 })).toBe("Order #10234 · item 2");
    expect(websiteOrderUrl("OFF-R1024", "https://x/orders/{order_id}")).toBeNull();
    expect(websiteOrderUrl("10234", "https://x/orders/{order_id}")).toBe("https://x/orders/10234");
  });
});
