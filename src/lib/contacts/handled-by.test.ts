import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createFakeDb } from "@/lib/bridge/fake-supabase";
import { claimClientIfUnhandled, getHandledBy, isContactSource, setSourceIfUnknown } from "./handled-by";

const ACC = "acc-1";
const RAVI = "u-ravi";
const ASHA = "u-asha";

function setup() {
  const db = createFakeDb({
    contacts: [
      { id: "c-new", account_id: ACC, handled_by: null, source: null },
      { id: "c-ravi", account_id: ACC, handled_by: RAVI, source: "existing" },
      { id: "c-other", account_id: "acc-2", handled_by: null },
    ],
  });
  return { db, client: db.client as unknown as SupabaseClient };
}

describe("handled by", () => {
  it("reads who handles a client, only in the same account", async () => {
    const { client } = setup();
    expect(await getHandledBy(client, ACC, "c-ravi")).toBe(RAVI);
    expect(await getHandledBy(client, ACC, "c-new")).toBeNull();
    expect(await getHandledBy(client, ACC, "c-other")).toBeNull();
    expect(await getHandledBy(client, ACC, null)).toBeNull();
  });

  it("the first person given a new client's work becomes their handler; never overwrites", async () => {
    const { db, client } = setup();
    expect(await claimClientIfUnhandled(client, ACC, "c-new", ASHA)).toBe(true);
    expect(db.tables.contacts[0].handled_by).toBe(ASHA);
    expect(await claimClientIfUnhandled(client, ACC, "c-new", RAVI)).toBe(false);
    expect(db.tables.contacts[0].handled_by).toBe(ASHA);
    expect(await claimClientIfUnhandled(client, ACC, "c-ravi", ASHA)).toBe(false);
    expect(db.tables.contacts[1].handled_by).toBe(RAVI);
    expect(await claimClientIfUnhandled(client, ACC, "c-other", ASHA)).toBe(false);
  });

  it("records the source only when none is set", async () => {
    const { db, client } = setup();
    await setSourceIfUnknown(client, ACC, "c-new", "website");
    await setSourceIfUnknown(client, ACC, "c-ravi", "website");
    expect(db.tables.contacts[0].source).toBe("website");
    expect(db.tables.contacts[1].source).toBe("existing");
  });

  it("knows the sources", () => {
    expect(isContactSource("ads")).toBe(true);
    expect(isContactSource("referral")).toBe(true);
    expect(isContactSource("tv")).toBe(false);
  });
});
