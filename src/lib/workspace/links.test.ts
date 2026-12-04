import { describe, expect, it } from "vitest";
import { WORKSPACE_OPEN_LINK, formatSeconds, workspaceJobLink, workspaceOpenLink } from "./links";

describe("Workspace app links", () => {
  it("open links, with an optional portal", () => {
    expect(WORKSPACE_OPEN_LINK).toBe("dfworkspace://open");
    expect(workspaceOpenLink()).toBe("dfworkspace://open");
    expect(workspaceOpenLink("traces")).toBe("dfworkspace://open?portal=traces");
  });
  it("job links", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(workspaceJobLink(id, "gst")).toBe(`dfworkspace://job/${id}?portal=gst`);
  });
  it("formats seconds", () => {
    expect(formatSeconds(0)).toBe("0m");
    expect(formatSeconds(59)).toBe("<1m");
    expect(formatSeconds(3725)).toBe("1h 2m");
  });
});
