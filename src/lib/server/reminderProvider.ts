import { readLimitedText } from "./requestBody";

export type ReminderChannel = "WHATSAPP" | "SMS";
export type ReminderProviderKind = "WHATSAPP_CLOUD" | "MSG91";

/**
 * Environment shape accepted by config readers. Narrower than
 * NodeJS.ProcessEnv because Next.js augments that type with a required
 * NODE_ENV, which test and worker callers should not have to supply.
 */
export type EnvLike = Record<string, string | undefined>;

export interface ReminderPayloadData {
  invoiceNumber: string;
  partyName: string;
  balanceFormatted: string;
  dueDate?: string | null;
  recipientPhone: string;
}

export type ProviderDispatchResult =
  | {
      outcome: "ACCEPTED";
      providerRef: string;
      responsePayload: Record<string, unknown>;
    }
  | {
      outcome: "REJECTED";
      errorCode: string;
      errorMessage: string;
      responsePayload?: Record<string, unknown>;
    }
  | {
      outcome: "UNKNOWN";
      errorCode: string;
      errorMessage: string;
      responsePayload?: Record<string, unknown>;
    };

export class ReminderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReminderConfigError";
  }
}

export class ReminderRejectionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ReminderRejectionError";
  }
}

export class ReminderAmbiguousOutcomeError extends Error {
  constructor(
    message: string,
    public readonly code = "PROVIDER_UNKNOWN",
  ) {
    super(message);
    this.name = "ReminderAmbiguousOutcomeError";
  }
}

export interface WhatsAppConfig {
  apiToken: string;
  phoneNumberId: string;
  graphVersion: string;
  templateName: string;
  templateLanguage: string;
}

export function getWhatsAppConfig(env: EnvLike = process.env): WhatsAppConfig {
  const apiToken = env.WHATSAPP_API_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const graphVersion = env.WHATSAPP_GRAPH_VERSION?.trim();
  const templateName = env.WHATSAPP_TEMPLATE_NAME?.trim();
  const templateLanguage = env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || "en";

  const missing: string[] = [];
  if (!apiToken) missing.push("WHATSAPP_API_TOKEN");
  if (!phoneNumberId) missing.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!graphVersion) missing.push("WHATSAPP_GRAPH_VERSION");
  if (!templateName) missing.push("WHATSAPP_TEMPLATE_NAME");

  if (missing.length > 0) {
    throw new ReminderConfigError(
      `WhatsApp Cloud API is not configured. Missing required environment variables: ${missing.join(", ")}`,
    );
  }

  // Version must start with 'v' followed by digits (e.g. 'v21.0')
  if (!/^v\d+(\.\d+)?$/.test(graphVersion!)) {
    throw new ReminderConfigError(
      `Invalid WHATSAPP_GRAPH_VERSION: "${graphVersion}". Must match format "vXX.X" (e.g. "v21.0").`,
    );
  }

  return {
    apiToken: apiToken!,
    phoneNumberId: phoneNumberId!,
    graphVersion: graphVersion!,
    templateName: templateName!,
    templateLanguage,
  };
}

export interface Msg91Config {
  authKey: string;
  flowTemplateId: string;
  senderId?: string;
}

export function getMsg91Config(env: EnvLike = process.env): Msg91Config {
  const authKey = env.MSG91_AUTH_KEY?.trim();
  const flowTemplateId = env.MSG91_FLOW_TEMPLATE_ID?.trim();
  const senderId = env.MSG91_SENDER_ID?.trim();

  const missing: string[] = [];
  if (!authKey) missing.push("MSG91_AUTH_KEY");
  if (!flowTemplateId) missing.push("MSG91_FLOW_TEMPLATE_ID");

  if (missing.length > 0) {
    throw new ReminderConfigError(
      `MSG91 SMS Flow is not configured. Missing required environment variables: ${missing.join(", ")}`,
    );
  }

  return {
    authKey: authKey!,
    flowTemplateId: flowTemplateId!,
    senderId: senderId || undefined,
  };
}

const RESPONSE_LIMIT_BYTES = 64 * 1024; // 64 KiB
const REQUEST_TIMEOUT_MS = 10_000; // 10s deadline for the whole provider exchange

class ReminderDeadlineExceededError extends Error {
  constructor() {
    super(`Provider deadline exceeded (${REQUEST_TIMEOUT_MS / 1000}s)`);
    this.name = "ReminderDeadlineExceededError";
  }
}

interface BoundedProviderResponse {
  response: Response;
  text: string;
}

type BoundedProviderFetchResult =
  | { ok: true; value: BoundedProviderResponse }
  | { ok: false; result: ProviderDispatchResult };

/**
 * Run fetch and bounded body consumption under ONE deadline. The timer stays
 * armed until the body is fully read: clearing it when headers arrive would let
 * a provider (or intermediary) stall the response stream forever. On timeout
 * the request is aborted, the body is cancelled where possible, and the caller
 * gets an UNKNOWN outcome that can never be retried automatically.
 */
async function fetchProviderResponse(
  fetchFn: typeof fetch,
  url: string,
  init: Omit<RequestInit, "signal">,
): Promise<BoundedProviderFetchResult> {
  const controller = new AbortController();
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const deadline = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      const error = new ReminderDeadlineExceededError();
      controller.abort(error);
      reject(error);
    }, REQUEST_TIMEOUT_MS);
  });

  let response: Response | undefined;
  try {
    response = await Promise.race([
      fetchFn(url, { ...init, signal: controller.signal }),
      deadline,
    ]);
    // Headers do not prove completion; keep the deadline armed for the body.
    const text = await Promise.race([
      readLimitedText(response, RESPONSE_LIMIT_BYTES, controller.signal),
      deadline,
    ]);
    return { ok: true, value: { response, text } };
  } catch (err: any) {
    if (response?.body) {
      void response.body.cancel().catch(() => {});
    }
    if (timedOut || err instanceof ReminderDeadlineExceededError || err?.name === "AbortError") {
      return {
        ok: false,
        result: {
          outcome: "UNKNOWN",
          errorCode: "TIMEOUT",
          errorMessage: `Provider did not complete within ${REQUEST_TIMEOUT_MS / 1000}s`,
        },
      };
    }
    return {
      ok: false,
      result: response
        ? {
            outcome: "UNKNOWN",
            errorCode: "RESPONSE_BODY_ERROR",
            errorMessage: err?.message ?? "Failed to read response within 64 KiB limit",
          }
        : {
            outcome: "UNKNOWN",
            errorCode: "NETWORK_ERROR",
            errorMessage: err?.message ?? "Network error during reminder dispatch",
          },
    };
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

/**
 * Dispatch approved WhatsApp template reminder via Meta Graph API.
 * Uses strict fixed host graph.facebook.com, redirect error, one 10s deadline
 * covering request and body, and 64 KiB bounded reading.
 */
export async function dispatchWhatsAppReminder(
  config: WhatsAppConfig,
  data: ReminderPayloadData,
  fetchFn: typeof fetch = fetch,
): Promise<ProviderDispatchResult> {
  const url = `https://graph.facebook.com/${encodeURIComponent(config.graphVersion)}/${encodeURIComponent(config.phoneNumberId)}/messages`;
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "graph.facebook.com") {
    throw new Error(`Security violation: Invalid WhatsApp provider host "${parsedUrl.hostname}"`);
  }

  // Sanitize phone number to digits only (Meta Graph expects E.164 without leading +)
  const toDigits = data.recipientPhone.replace(/\D/g, "");
  if (!toDigits) {
    return {
      outcome: "REJECTED",
      errorCode: "INVALID_PHONE_NUMBER",
      errorMessage: `Recipient phone number "${data.recipientPhone}" contains no valid digits`,
    };
  }

  const requestBody = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: toDigits,
    type: "template",
    template: {
      name: config.templateName,
      language: {
        code: config.templateLanguage,
      },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: data.partyName },
            { type: "text", text: data.invoiceNumber },
            { type: "text", text: data.balanceFormatted },
            { type: "text", text: data.dueDate ?? "Immediate" },
          ],
        },
      ],
    },
  };

  const bounded = await fetchProviderResponse(fetchFn, url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(requestBody),
    redirect: "error",
  });
  if (!bounded.ok) return bounded.result;

  const { response: res, text } = bounded.value;

  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response
  }

  if (res.status >= 200 && res.status < 300) {
    if (json && Array.isArray(json.messages) && json.messages[0]?.id) {
      return {
        outcome: "ACCEPTED",
        providerRef: String(json.messages[0].id),
        responsePayload: json,
      };
    }
    return {
      outcome: "UNKNOWN",
      errorCode: "MALFORMED_2XX",
      errorMessage: "WhatsApp API returned 2xx but response lacked expected messages[0].id",
      responsePayload: json ?? { raw: text },
    };
  }

  // A provider-side request timeout does not establish rejection. Preserve
  // uncertainty so automatic retries cannot duplicate an accepted message.
  if (res.status === 408) {
    return { outcome: "UNKNOWN", errorCode: "HTTP_408", errorMessage: "Provider request timed out; dispatch outcome is unknown", responsePayload: json ?? { raw: text } };
  }

  if (res.status >= 400 && res.status < 500) {
    const errorCode = json?.error?.code ? String(json.error.code) : `HTTP_${res.status}`;
    const errorMessage = json?.error?.message ?? `WhatsApp rejected with status ${res.status}`;
    return {
      outcome: "REJECTED",
      errorCode,
      errorMessage,
      responsePayload: json ?? { raw: text },
    };
  }

  return {
    outcome: "UNKNOWN",
    errorCode: `PROVIDER_5XX_${res.status}`,
    errorMessage: `WhatsApp API 5xx server error: HTTP ${res.status}`,
    responsePayload: json ?? { raw: text },
  };
}

/**
 * Dispatch SMS reminder via MSG91 Flow API.
 * Uses strict fixed host control.msg91.com, redirect error, one 10s deadline
 * covering request and body, and 64 KiB bounded reading.
 */
export async function dispatchMsg91Reminder(
  config: Msg91Config,
  data: ReminderPayloadData,
  fetchFn: typeof fetch = fetch,
): Promise<ProviderDispatchResult> {
  const url = "https://control.msg91.com/api/v5/flow";
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "control.msg91.com") {
    throw new Error(`Security violation: Invalid MSG91 provider host "${parsedUrl.hostname}"`);
  }

  const toDigits = data.recipientPhone.replace(/\D/g, "");
  if (!toDigits) {
    return {
      outcome: "REJECTED",
      errorCode: "INVALID_PHONE_NUMBER",
      errorMessage: `Recipient phone number "${data.recipientPhone}" contains no valid digits`,
    };
  }

  const requestBody: Record<string, unknown> = {
    template_id: config.flowTemplateId,
    short_url: "0",
    recipients: [
      {
        mobiles: toDigits,
        name: data.partyName,
        invoice_number: data.invoiceNumber,
        balance: data.balanceFormatted,
        due_date: data.dueDate ?? "Immediate",
      },
    ],
  };

  if (config.senderId) {
    requestBody.sender = config.senderId;
  }

  const bounded = await fetchProviderResponse(fetchFn, url, {
    method: "POST",
    headers: {
      authkey: config.authKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(requestBody),
    redirect: "error",
  });
  if (!bounded.ok) return bounded.result;

  const { response: res, text } = bounded.value;

  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response
  }

  if (res.status >= 200 && res.status < 300) {
    if (json && (json.type === "success" || json.request_id)) {
      const providerRef = String(json.request_id || json.message || "accepted");
      return {
        outcome: "ACCEPTED",
        providerRef,
        responsePayload: json,
      };
    }
    if (json && json.type === "error") {
      return {
        outcome: "REJECTED",
        errorCode: "MSG91_REJECTION",
        errorMessage: String(json.message ?? "MSG91 rejected flow request"),
        responsePayload: json,
      };
    }
    return {
      outcome: "UNKNOWN",
      errorCode: "MALFORMED_2XX",
      errorMessage: "MSG91 returned 2xx without recognized success/request_id",
      responsePayload: json ?? { raw: text },
    };
  }

  // A provider-side request timeout does not establish rejection. Preserve
  // uncertainty so automatic retries cannot duplicate an accepted message.
  if (res.status === 408) {
    return { outcome: "UNKNOWN", errorCode: "HTTP_408", errorMessage: "Provider request timed out; dispatch outcome is unknown", responsePayload: json ?? { raw: text } };
  }

  if (res.status >= 400 && res.status < 500) {
    const errorMessage = json?.message ?? `MSG91 rejected with status ${res.status}`;
    return {
      outcome: "REJECTED",
      errorCode: `HTTP_${res.status}`,
      errorMessage: String(errorMessage),
      responsePayload: json ?? { raw: text },
    };
  }

  return {
    outcome: "UNKNOWN",
    errorCode: `PROVIDER_5XX_${res.status}`,
    errorMessage: `MSG91 5xx server error: HTTP ${res.status}`,
    responsePayload: json ?? { raw: text },
  };
}
