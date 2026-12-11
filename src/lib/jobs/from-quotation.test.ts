import { describe, expect, it } from "vitest";
import { lineServiceName, planQuotationJobs, type QuotationLine } from "./from-quotation";

const line = (over: Partial<QuotationLine>): QuotationLine => ({
  id: "l1",
  title: null,
  service_name: null,
  position: 0,
  line_total: null,
  taxable_amount: null,
  linked_task_ids: null,
  ...over,
});

describe("lineServiceName", () => {
  it("prefers the service name, then the title", () => {
    expect(lineServiceName({ service_name: " GST Filing ", title: "x" })).toBe("GST Filing");
    expect(lineServiceName({ service_name: "", title: "ROC Annual" })).toBe("ROC Annual");
    expect(lineServiceName({ service_name: null, title: null })).toBe("");
  });
});

describe("planQuotationJobs", () => {
  it("makes one job per line in order, with the amount", () => {
    const plan = planQuotationJobs(
      [
        line({ id: "b", title: "Audit", position: 2, line_total: "1180.00" }),
        line({ id: "a", service_name: "GST", position: 1, line_total: null, taxable_amount: 1000 }),
      ],
      [],
    );
    expect(plan.map((p) => [p.itemId, p.serviceName, p.amount])).toEqual([
      ["a", "GST", 1000],
      ["b", "Audit", 1180],
    ]);
  });

  it("skips lines without a name and services that already have a job", () => {
    const plan = planQuotationJobs(
      [line({ id: "a", title: "" }), line({ id: "b", title: "GST" }), line({ id: "c", title: "Audit" })],
      ["gst"],
    );
    expect(plan.map((p) => p.itemId)).toEqual(["c"]);
  });

  it("doesn't double up the same service twice in one quotation", () => {
    const plan = planQuotationJobs([line({ id: "a", title: "GST" }), line({ id: "b", title: "gst " })], []);
    expect(plan).toHaveLength(1);
  });

  it("keeps linked tasks", () => {
    const plan = planQuotationJobs([line({ title: "GST", linked_task_ids: ["t1", "t2"] })], []);
    expect(plan[0].taskIds).toEqual(["t1", "t2"]);
  });
});
