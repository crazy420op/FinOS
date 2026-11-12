import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dispatchMsg91Reminder,
  dispatchWhatsAppReminder,
  getMsg91Config,
  getWhatsAppConfig,
  ReminderConfigError,
} from "./reminderProvider";

/** A response whose headers arrive but whose body never emits or closes. */
function stalledResponse(cancel = () => {}): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start() {
        // Deliberately never enqueue, close or error.
      },
      cancel,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("reminderProvider", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("getWhatsAppConfig", () => {
    it("throws ReminderConfigError when required environment variables are missing", () => {
      expect(() => getWhatsAppConfig({})).toThrow(ReminderConfigError);
      expect(() =>
        getWhatsAppConfig({
          WHATSAPP_API_TOKEN: "token",
          WHATSAPP_PHONE_NUMBER_ID: "12345",
          // missing GRAPH_VERSION and TEMPLATE_NAME
        }),
      ).toThrow(ReminderConfigError);
    });

    it("throws when WHATSAPP_GRAPH_VERSION format is invalid", () => {
      expect(() =>
        getWhatsAppConfig({
          WHATSAPP_API_TOKEN: "token",
          WHATSAPP_PHONE_NUMBER_ID: "12345",
          WHATSAPP_GRAPH_VERSION: "21.0", // missing 'v'
          WHATSAPP_TEMPLATE_NAME: "reminder_tmpl",
        }),
      ).toThrow(/Invalid WHATSAPP_GRAPH_VERSION/);
    });

    it("returns parsed config when all variables are valid", () => {
      const config = getWhatsAppConfig({
        WHATSAPP_API_TOKEN: "test-token",
        WHATSAPP_PHONE_NUMBER_ID: "999888777",
        WHATSAPP_GRAPH_VERSION: "v21.0",
        WHATSAPP_TEMPLATE_NAME: "payment_reminder",
        WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
      });

      expect(config).toEqual({
        apiToken: "test-token",
        phoneNumberId: "999888777",
        graphVersion: "v21.0",
        templateName: "payment_reminder",
        templateLanguage: "en_US",
      });
    });
  });

  describe("getMsg91Config", () => {
    it("throws ReminderConfigError when required environment variables are missing", () => {
      expect(() => getMsg91Config({})).toThrow(ReminderConfigError);
      expect(() =>
        getMsg91Config({
          MSG91_AUTH_KEY: "auth-key",
          // missing FLOW_TEMPLATE_ID
        }),
      ).toThrow(ReminderConfigError);
    });

    it("returns parsed config when variables are present", () => {
      const config = getMsg91Config({
        MSG91_AUTH_KEY: "secret-key",
        MSG91_FLOW_TEMPLATE_ID: "flow-12345",
        MSG91_SENDER_ID: "FINOS",
      });

      expect(config).toEqual({
        authKey: "secret-key",
        flowTemplateId: "flow-12345",
        senderId: "FINOS",
      });
    });
  });

  describe("dispatchWhatsAppReminder", () => {
    const config = {
      apiToken: "token-abc",
      phoneNumberId: "phone-123",
      graphVersion: "v21.0",
      templateName: "payment_reminder",
      templateLanguage: "en",
    };

    const payload = {
      invoiceNumber: "INV-2026-001",
      partyName: "Acme Corp",
      balanceFormatted: "₹1,180.00",
      dueDate: "2026-11-30",
      recipientPhone: "+91 98765 43210",
    };

    it("returns ACCEPTED on 200 with valid message ID", async () => {
      const mockFetch: typeof fetch = async (url, init) => {
        expect(url.toString()).toBe("https://graph.facebook.com/v21.0/phone-123/messages");
        const body = JSON.parse(init?.body as string);
        expect(body.to).toBe("919876543210");
        expect(body.template.name).toBe("payment_reminder");
        expect(body.template.components[0].parameters[0].text).toBe("Acme Corp");

        return new Response(
          JSON.stringify({
            messaging_product: "whatsapp",
            contacts: [{ input: "919876543210", wa_id: "919876543210" }],
            messages: [{ id: "wamid.HBgLMTIzNDU2" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const result = await dispatchWhatsAppReminder(config, payload, mockFetch);
      expect(result.outcome).toBe("ACCEPTED");
      if (result.outcome === "ACCEPTED") {
        expect(result.providerRef).toBe("wamid.HBgLMTIzNDU2");
      }
    });

    it("returns UNKNOWN on malformed 200 response missing messages array", async () => {
      const mockFetch: typeof fetch = async () => {
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const result = await dispatchWhatsAppReminder(config, payload, mockFetch);
      expect(result.outcome).toBe("UNKNOWN");
      if (result.outcome === "UNKNOWN") {
        expect(result.errorCode).toBe("MALFORMED_2XX");
      }
    });

    it("returns REJECTED on definite provider rejection (400 Bad Request)", async () => {
      const mockFetch: typeof fetch = async () => {
        return new Response(
          JSON.stringify({
            error: {
              message: "(#100) Param template['components'][0]['parameters'] has invalid value",
              type: "OAuthException",
              code: 100,
            },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      };

      const result = await dispatchWhatsAppReminder(config, payload, mockFetch);
      expect(result.outcome).toBe("REJECTED");
      if (result.outcome === "REJECTED") {
        expect(result.errorCode).toBe("100");
        expect(result.errorMessage).toContain("Param template");
      }
    });

    it("returns UNKNOWN on provider 500 error (cannot confirm whether sent)", async () => {
      const mockFetch: typeof fetch = async () => {
        return new Response(JSON.stringify({ error: { message: "Internal server error" } }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      };

      const result = await dispatchWhatsAppReminder(config, payload, mockFetch);
      expect(result.outcome).toBe("UNKNOWN");
      if (result.outcome === "UNKNOWN") {
        expect(result.errorCode).toBe("PROVIDER_5XX_500");
      }
    });

    it("returns UNKNOWN on network timeout or fetch failure", async () => {
      const mockFetch: typeof fetch = async () => {
        const error = new Error("Network connection dropped");
        error.name = "AbortError";
        throw error;
      };

      const result = await dispatchWhatsAppReminder(config, payload, mockFetch);
      expect(result.outcome).toBe("UNKNOWN");
      if (result.outcome === "UNKNOWN") {
        expect(result.errorCode).toBe("TIMEOUT");
      }
    });

    it(
      "returns UNKNOWN when the response body stalls past the 10s deadline",
      { timeout: 3000 },
      async () => {
        vi.useFakeTimers();
        const cancel = vi.fn();
        const mockFetch: typeof fetch = async () => stalledResponse(cancel);

        const pending = dispatchWhatsAppReminder(config, payload, mockFetch);
        await vi.advanceTimersByTimeAsync(10_000);
        const result = await pending;

        expect(result.outcome).toBe("UNKNOWN");
        expect(cancel).toHaveBeenCalledTimes(1);
        if (result.outcome === "UNKNOWN") {
          expect(result.errorCode).toBe("TIMEOUT");
        }
      },
    );
  });

  describe("dispatchMsg91Reminder", () => {
    const config = {
      authKey: "authkey-999",
      flowTemplateId: "flow-abc",
      senderId: "FINOS",
    };

    const payload = {
      invoiceNumber: "INV-2026-001",
      partyName: "Acme Corp",
      balanceFormatted: "₹1,180.00",
      dueDate: "2026-11-30",
      recipientPhone: "9876543210",
    };

    it("returns ACCEPTED on 200 with request_id", async () => {
      const mockFetch: typeof fetch = async (url, init) => {
        expect(url.toString()).toBe("https://control.msg91.com/api/v5/flow");
        expect(init?.headers).toHaveProperty("authkey", "authkey-999");
        return new Response(
          JSON.stringify({
            message: "Flow request queued successfully",
            type: "success",
            request_id: "msg91-req-777",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const result = await dispatchMsg91Reminder(config, payload, mockFetch);
      expect(result.outcome).toBe("ACCEPTED");
      if (result.outcome === "ACCEPTED") {
        expect(result.providerRef).toBe("msg91-req-777");
      }
    });

    it("returns REJECTED on 200 envelope with type 'error'", async () => {
      const mockFetch: typeof fetch = async () => {
        return new Response(
          JSON.stringify({
            message: "Invalid mobile number supplied",
            type: "error",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const result = await dispatchMsg91Reminder(config, payload, mockFetch);
      expect(result.outcome).toBe("REJECTED");
      if (result.outcome === "REJECTED") {
        expect(result.errorCode).toBe("MSG91_REJECTION");
        expect(result.errorMessage).toContain("Invalid mobile number");
      }
    });

    it("returns REJECTED on 401 Unauthorized", async () => {
      const mockFetch: typeof fetch = async () => {
        return new Response(JSON.stringify({ message: "Authentication failed" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      };

      const result = await dispatchMsg91Reminder(config, payload, mockFetch);
      expect(result.outcome).toBe("REJECTED");
      if (result.outcome === "REJECTED") {
        expect(result.errorCode).toBe("HTTP_401");
      }
    });

    it("returns UNKNOWN on 503 Service Unavailable", async () => {
      const mockFetch: typeof fetch = async () => {
        return new Response("Service Unavailable", { status: 503 });
      };

      const result = await dispatchMsg91Reminder(config, payload, mockFetch);
      expect(result.outcome).toBe("UNKNOWN");
      if (result.outcome === "UNKNOWN") {
        expect(result.errorCode).toBe("PROVIDER_5XX_503");
      }
    });

    it(
      "returns UNKNOWN when the response body stalls past the 10s deadline",
      { timeout: 3000 },
      async () => {
        vi.useFakeTimers();
        const mockFetch: typeof fetch = async () => stalledResponse();

        const pending = dispatchMsg91Reminder(config, payload, mockFetch);
        await vi.advanceTimersByTimeAsync(10_000);
        const result = await pending;

        expect(result.outcome).toBe("UNKNOWN");
        if (result.outcome === "UNKNOWN") {
          expect(result.errorCode).toBe("TIMEOUT");
        }
      },
    );
  });
});

it.each(["WHATSAPP", "SMS"] as const)("%s distinguishes a provider rate rejection from an ambiguous request timeout", async channel => {
  const payload = { invoiceNumber: "INV-1", partyName: "Customer", balanceFormatted: "100.00", recipientPhone: "919876543210" };
  for (const [status, outcome] of [[429, "REJECTED"], [408, "UNKNOWN"]] as const) {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ message: "synthetic response" }, { status }));
    const result = channel === "WHATSAPP"
      ? await dispatchWhatsAppReminder({ apiToken: "test", phoneNumberId: "123", graphVersion: "v21.0", templateName: "reminder", templateLanguage: "en" }, payload, fetchFn)
      : await dispatchMsg91Reminder({ authKey: "test", flowTemplateId: "template" }, payload, fetchFn);
    expect(result.outcome).toBe(outcome);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  }
});
