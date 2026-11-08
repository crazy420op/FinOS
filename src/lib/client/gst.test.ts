import { describe, expect, it } from "vitest";
import { gstRegisterRowKey } from "./gst";

describe("gstRegisterRowKey", () => {
  it("distinguishes HSN rows belonging to the same document", () => {
    const document = {
      documentType: "INVOICE" as const,
      documentId: "3bffc0eb-e0f7-4c4b-ae54-c0c19f4e7503",
    };

    const keys = [
      gstRegisterRowKey({ ...document, hsn: "7208" }),
      gstRegisterRowKey({ ...document, hsn: "7217" }),
    ];

    expect(new Set(keys).size).toBe(2);
  });
});
