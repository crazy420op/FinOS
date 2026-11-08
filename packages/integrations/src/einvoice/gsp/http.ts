// HTTP GSP Transport
// Injectable fetch-based transport with exact-host allowlist, no redirects
// Timeout → UNKNOWN_OUTCOME for mutating calls, redaction, normalized errors
// Optional injected token provider; no speculative vendor auth implementation

import { createHash } from 'node:crypto';
import type { Clock, Result } from '../types.js';

import type { HttpRequestOptions, HttpResponse } from '../types.js';
export type { HttpRequestOptions, HttpResponse } from '../types.js';

/** Normalized error from HTTP transport */
export interface HttpTransportError {
  status: 'FAILED' | 'UNKNOWN_OUTCOME' | 'VALIDATION_ERROR';
  message: string;
  httpStatus?: number;
  requestId?: string;
  retryable: boolean;
  redactedBody?: string;
}

/** Token provider interface for GSP authentication */
export interface TokenProvider {
  /** Get a valid token for the given host */
  getToken(host: string): Promise<string>;
  /** Invalidate cached token for host (e.g., on 401) */
  invalidateToken(host: string): void;
}

/** No-op token provider for testing or when auth is handled externally */
export const noopTokenProvider: TokenProvider = {
  async getToken(): Promise<string> {
    return '';
  },
  invalidateToken(): void {
    // no-op
  },
};

/** Redaction patterns for sensitive data */
const REDACTION_PATTERNS = [
  /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, // Credit card / PAN-like
  /\b\d{12}\b/g, // Aadhaar-like 12 digits
  /\b[A-Z]{5}\d{4}[A-Z]\b/g, // PAN format
  /"password"\s*:\s*"[^"]*"/gi,
  /"clientSecret"\s*:\s*"[^"]*"/gi,
  /"secret"\s*:\s*"[^"]*"/gi,
  /"token"\s*:\s*"[^"]*"/gi,
  /Authorization:\s*Bearer\s+[^\s]+/gi,
];

/** Redact sensitive data from string */
function redactString(input: string): string {
  let output = input;
  for (const pattern of REDACTION_PATTERNS) {
    output = output.replace(pattern, (match) => {
      if (match.startsWith('Authorization:')) {
        return 'Authorization: Bearer [REDACTED]';
      }
      if (match.includes(':')) {
        const [key] = match.split(':');
        return `${key}: "[REDACTED]"`;
      }
      return '[REDACTED]';
    });
  }
  return output;
}

/** Redact sensitive data from object */
function redactObject(obj: unknown): unknown {
  if (typeof obj === 'string') {
    return redactString(obj);
  }
  if (Array.isArray(obj)) {
    return obj.map(redactObject);
  }
  if (obj && typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const lowerKey = key.toLowerCase();
      if (['password', 'secret', 'token', 'clientsecret', 'apikey', 'authorization'].includes(lowerKey)) {
        result[key] = '[REDACTED]';
      } else {
        result[key] = redactObject(value);
      }
    }
    return result;
  }
  return obj;
}

/** Configuration for HTTP transport */
export interface HttpTransportConfig {
  /** Exact hostnames allowed (no wildcards, no subdomain matching) */
  allowedHosts: string[];
  /** Default timeout in milliseconds */
  defaultTimeoutMs: number;
  /** Clock for timeouts and timestamps */
  clock?: Clock;
  /** Optional token provider for authentication */
  tokenProvider?: TokenProvider;
  /** Custom fetch implementation (for testing) */
  fetchImpl?: (...args: any[]) => any;
}

/**
 * HTTP GSP Transport with security features
 * - Exact host allowlist (no wildcards)
 * - No redirects
 * - Timeout handling with UNKNOWN_OUTCOME for mutating calls
 * - Request/response redaction
 * - Normalized errors
 * - Injectable token provider
 */
export class HttpTransport {
  private readonly config: Required<HttpTransportConfig>;
  private readonly tokenProvider: TokenProvider;
  private readonly clock: Clock;
  private readonly fetchImpl: (...args: any[]) => any;

  constructor(config: HttpTransportConfig) {
    this.config = {
      allowedHosts: config.allowedHosts.map(h => h.toLowerCase()),
      defaultTimeoutMs: config.defaultTimeoutMs ?? 30000,
      clock: config.clock ?? { now: () => new Date(), nowIso: () => new Date().toISOString() },
      tokenProvider: config.tokenProvider ?? noopTokenProvider,
      fetchImpl: config.fetchImpl ?? fetch,
    };
    this.tokenProvider = this.config.tokenProvider;
    this.clock = this.config.clock;
    this.fetchImpl = this.config.fetchImpl;
  }

  /**
   * Make an HTTP request with all security features
   */
  async request<T = unknown>(options: HttpRequestOptions): Promise<Result<HttpResponse<T>>> {
    // 1. Validate host against exact allowlist
    const host = this.extractHost(options.url);
    if (!this.isHostAllowed(host)) {
      return {
        ok: false,
        error: {
          status: 'VALIDATION_ERROR',
          field: 'url',
          message: `Host ${host} not in allowlist`,
          httpStatus: 0,
          retryable: false,
        },
      };
    }

    // 2. Prepare headers (with redaction for logging)
    const requestId = this.generateRequestId();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Request-ID': requestId,
      ...options.headers,
    };

    // 3. Get authentication token if provider available
    const token = await this.tokenProvider.getToken(host);
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    // 4. Prepare request body
    const body = options.body ? JSON.stringify(options.body) : undefined;

    // 5. Execute with timeout
    const timeoutMs = options.timeoutMs ?? this.config.defaultTimeoutMs;
    const isMutating = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(options.method);
    const treatTimeoutAsUnknown = options.treatTimeoutAsUnknownOutcome ?? isMutating;

    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      const fetchPromise = Promise.resolve(this.fetchImpl(options.url, {
        method: options.method,
        headers,
        body,
        signal: controller.signal,
        redirect: 'manual', // No redirects
      })) as Promise<Response>;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          const timeoutError = new Error(`Request timeout after ${timeoutMs}ms`);
          timeoutError.name = 'TimeoutError';
          reject(timeoutError);
        }, timeoutMs);
      });
      const response = await Promise.race([fetchPromise, timeoutPromise]);

      if (timeoutId) clearTimeout(timeoutId);

      // 6. Read response
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key.toLowerCase()] = value;
      });

      let responseBody: unknown;
      const contentType = responseHeaders['content-type'] ?? '';
      
      if (contentType.includes('application/json')) {
        responseBody = await response.json();
      } else {
        responseBody = await response.text();
      }

      // 7. Handle non-ok responses
      if (!response.ok) {
        // Invalidate token on 401
        if (response.status === 401) {
          this.tokenProvider.invalidateToken(host);
        }

        const errorBody = typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody);
        const redactedError = redactString(errorBody);

        return {
          ok: false,
          error: {
            status: 'FAILED',
            error: `HTTP ${response.status}: ${response.statusText}`,
            message: `HTTP ${response.status}: ${response.statusText}`,
            httpStatus: response.status,
            requestId,
            retryable: this.isRetryableStatus(response.status),
            redactedBody: redactedError,
          },
        };
      }

      // 8. Redact response body
      const redactedBody = redactObject(responseBody);

      return {
        ok: true,
        value: {
          status: response.status,
          statusText: response.statusText,
          headers: responseHeaders,
          body: redactedBody as T,
          requestId,
        },
      };
    } catch (error) {
      if (timeoutId) clearTimeout(timeoutId);

      // Handle timeout/abort
      if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError' || error.message.includes('abort'))) {
        const message = `Request timeout after ${timeoutMs}ms`;
        return treatTimeoutAsUnknown
          ? { ok: false, error: { status: 'UNKNOWN_OUTCOME', reason: message, message, httpStatus: 408, requestId, retryable: true } }
          : { ok: false, error: { status: 'FAILED', error: message, message, httpStatus: 408, requestId, retryable: true } };
      }

      // Network/other errors
      const message = error instanceof Error ? error.message : 'Unknown error';
      return {
        ok: false,
        error: {
          status: 'FAILED',
          error: message,
          message,
          httpStatus: 0,
          requestId,
          retryable: true, // Network errors are generally retryable
        },
      };
    }
  }

  /**
   * Convenience method for GET requests
   */
  async get<T = unknown>(url: string, headers?: Record<string, string>, timeoutMs?: number): Promise<Result<HttpResponse<T>>> {
    return this.request<T>({ method: 'GET', url, headers, timeoutMs });
  }

  /**
   * Convenience method for POST requests
   */
  async post<T = unknown>(url: string, body: unknown, headers?: Record<string, string>, timeoutMs?: number, treatTimeoutAsUnknownOutcome?: boolean): Promise<Result<HttpResponse<T>>> {
    return this.request<T>({ method: 'POST', url, body, headers, timeoutMs, treatTimeoutAsUnknownOutcome });
  }

  /**
   * Convenience method for PUT requests
   */
  async put<T = unknown>(url: string, body: unknown, headers?: Record<string, string>, timeoutMs?: number): Promise<Result<HttpResponse<T>>> {
    return this.request<T>({ method: 'PUT', url, body, headers, timeoutMs });
  }

  /**
   * Convenience method for DELETE requests
   */
  async delete<T = unknown>(url: string, headers?: Record<string, string>, timeoutMs?: number): Promise<Result<HttpResponse<T>>> {
    return this.request<T>({ method: 'DELETE', url, headers, timeoutMs });
  }

  private extractHost(url: string): string {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return '';
    }
  }

  private isHostAllowed(host: string): boolean {
    return this.config.allowedHosts.includes(host);
  }

  private isRetryableStatus(status: number): boolean {
    // Retry on 429, 5xx, and network errors
    return status === 429 || (status >= 500 && status < 600);
  }

  private generateRequestId(): string {
    const now = this.clock.now();
    const random = createHash('sha256')
      .update(`${now.getTime()}-${Math.random()}`)
      .digest('hex')
      .slice(0, 8);
    return `${now.getTime().toString(36)}-${random}`;
  }
}
