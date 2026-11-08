// HTTP Transport Tests with stub fetch
// Vitest imports, no network calls

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpTransport, noopTokenProvider } from './http.js';
import type { HttpTransportConfig, TokenProvider } from './http.js';

// Mock fetch implementation that properly handles abort signal
const createMockFetch = () => {
  return vi.fn((url, options) => {
    const { signal } = options as { signal?: AbortSignal };
    
    return new Promise((resolve, reject) => {
      // If already aborted, reject immediately
      if (signal?.aborted) {
        const error = new Error('signal is aborted');
        error.name = 'AbortError';
        reject(error);
        return;
      }
      
      // Set up abort handler
      const abortHandler = () => {
        const error = new Error('signal is aborted');
        error.name = 'AbortError';
        reject(error);
      };
      
      if (signal) {
        signal.addEventListener('abort', abortHandler);
      }
      
      // Default response (can be overridden per test)
      const timeout = setTimeout(() => {
        if (signal) {
          signal.removeEventListener('abort', abortHandler);
        }
        resolve({
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: new Map([['content-type', 'application/json']]),
          json: () => Promise.resolve({ success: true }),
          text: () => Promise.resolve('OK'),
        });
      }, 10);
      
      // Store timeout for cleanup
      (resolve as any)._timeout = timeout;
    });
  });
};

// Mock fetch that never resolves but respects abort signal
const createSlowFetch = () => {
  return vi.fn((url, options) => {
    const { signal } = options as { signal?: AbortSignal };
    
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        const error = new Error('signal is aborted');
        error.name = 'AbortError';
        reject(error);
        return;
      }
      
      const abortHandler = () => {
        const error = new Error('signal is aborted');
        error.name = 'AbortError';
        reject(error);
      };
      
      signal?.addEventListener('abort', abortHandler);
      
      // Never resolve - simulates hanging server
    });
  });
};

describe('HttpTransport', () => {
  let mockFetch: ReturnType<typeof createMockFetch>;
  let transport: HttpTransport;
  const allowedHosts = ['einvoice1.gst.gov.in', 'nic.gov.in'];
  const defaultTimeoutMs = 5000;

  beforeEach(() => {
    mockFetch = createMockFetch();
    transport = new HttpTransport({
      allowedHosts,
      defaultTimeoutMs,
      fetchImpl: mockFetch,
    });
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('host allowlist', () => {
    it('should reject disallowed hosts', async () => {
      const result = await transport.post('https://disallowed-host.gst.gov.in/api', { test: 'data' });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('VALIDATION_ERROR');
        expect(result.error.message).toContain('not in allowlist');
      }
    });

    it('should allow whitelisted hosts', async () => {
      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.status).toBe(200);
        expect(result.value.body).toEqual({ success: true });
      }
    });

    it('should be case-insensitive for host matching', async () => {
      const result = await transport.post('https://EINVOICE1.GST.GOV.IN/api', { test: 'data' });
      expect(result.ok).toBe(true);
    });
  });

  describe('timeout handling', () => {
    it('should timeout and return UNKNOWN_OUTCOME for POST (mutating)', async () => {
      const slowFetch = createSlowFetch();
      const slowTransport = new HttpTransport({
        allowedHosts,
        defaultTimeoutMs: 50,
        fetchImpl: slowFetch,
      });

      const result = await slowTransport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('UNKNOWN_OUTCOME');
        expect(result.error.message).toContain('timeout');
        expect(result.error.retryable).toBe(true);
      }
    });

    it('should timeout and return FAILED for GET (read-only)', async () => {
      const slowFetch = createSlowFetch();
      const slowTransport = new HttpTransport({
        allowedHosts,
        defaultTimeoutMs: 50,
        fetchImpl: slowFetch,
      });

      const result = await slowTransport.get('https://einvoice1.gst.gov.in/api', undefined, 50);
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
        expect(result.error.message).toContain('timeout');
      }
    });

    it('should respect custom timeout per request', async () => {
      const slowFetch = createSlowFetch();
      const slowTransport = new HttpTransport({
        allowedHosts,
        defaultTimeoutMs: 5000,
        fetchImpl: slowFetch,
      });

      const start = Date.now();
      await slowTransport.post('https://einvoice1.gst.gov.in/api', { test: 'data' }, undefined, 50);
      const elapsed = Date.now() - start;
      
      expect(elapsed).toBeLessThan(200); // Should timeout around 50ms
    });
  });

  describe('redaction', () => {
    it('should redact credit card numbers in response body', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ 
          card: '1234-5678-9012-3456',
          message: 'Payment processed'
        }),
      });

      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.body).not.toContain('1234-5678-9012-3456');
        expect(JSON.stringify(result.value.body)).toContain('[REDACTED]');
      }
    });

    it('should redact PAN in response body', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ pan: 'ABCDE1234F' }),
      });

      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(JSON.stringify(result.value.body)).toContain('[REDACTED]');
      }
    });

    it('should redact password fields in response body', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ password: 'secret123', normalField: 'value' }),
      });

      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(true);
      if (result.ok) {
        const bodyStr = JSON.stringify(result.value.body);
        expect(bodyStr).toContain('[REDACTED]');
        expect(bodyStr).not.toContain('secret123');
      }
    });
  });

  describe('error normalization', () => {
    it('should normalize 400 errors as FAILED', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: new Map(),
        text: () => Promise.resolve('{"error": "Invalid request"}'),
        json: () => Promise.resolve({ error: 'Invalid request' }),
      });

      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.status).toBe('FAILED');
        expect(result.error.httpStatus).toBe(400);
        expect(result.error.retryable).toBe(false);
      }
    });

    it('should normalize 429 as retryable', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        headers: new Map(),
        text: () => Promise.resolve('Rate limited'),
      });

      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.retryable).toBe(true);
      }
    });

    it('should normalize 5xx as retryable', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        headers: new Map(),
        text: () => Promise.resolve('Server error'),
      });

      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.retryable).toBe(true);
      }
    });

    it('should include requestId in error', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: new Map(),
        text: () => Promise.resolve('Error'),
      });

      const result = await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.requestId).toBeDefined();
        expect(typeof result.error.requestId).toBe('string');
      }
    });
  });

  describe('token provider integration', () => {
    it('should call token provider and include token in request', async () => {
      const mockTokenProvider: TokenProvider = {
        getToken: vi.fn().mockResolvedValue('test-token-123'),
        invalidateToken: vi.fn(),
      };

      const transportWithToken = new HttpTransport({
        allowedHosts,
        defaultTimeoutMs,
        tokenProvider: mockTokenProvider,
        fetchImpl: mockFetch,
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ success: true }),
      });

      await transportWithToken.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(mockTokenProvider.getToken).toHaveBeenCalledWith('einvoice1.gst.gov.in');
      const callArgs = mockFetch.mock.calls[0];
      expect(callArgs).toBeDefined();
      if (!callArgs) throw new Error('Expected fetch to be called');
      expect(callArgs[1].headers['Authorization']).toBe('Bearer test-token-123');
    });

    it('should invalidate token on 401', async () => {
      const mockTokenProvider: TokenProvider = {
        getToken: vi.fn().mockResolvedValue('test-token-123'),
        invalidateToken: vi.fn(),
      };

      const transportWithToken = new HttpTransport({
        allowedHosts,
        defaultTimeoutMs,
        tokenProvider: mockTokenProvider,
        fetchImpl: mockFetch,
      });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Map(),
        text: () => Promise.resolve('Unauthorized'),
      });

      await transportWithToken.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      expect(mockTokenProvider.invalidateToken).toHaveBeenCalledWith('einvoice1.gst.gov.in');
    });
  });

  describe('no redirects', () => {
    it('should use manual redirect mode', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ success: true }),
      });

      await transport.post('https://einvoice1.gst.gov.in/api', { test: 'data' });
      
      const callArgs = mockFetch.mock.calls[0];
      expect(callArgs).toBeDefined();
      if (!callArgs) throw new Error('Expected fetch to be called');
      expect(callArgs[1].redirect).toBe('manual');
    });
  });

  describe('convenience methods', () => {
    it('should support get, put, delete methods', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ success: true }),
      });

      const getResult = await transport.get('https://einvoice1.gst.gov.in/api');
      expect(getResult.ok).toBe(true);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ success: true }),
      });
      const putResult = await transport.put('https://einvoice1.gst.gov.in/api', { test: 'data' });
      expect(putResult.ok).toBe(true);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map([['content-type', 'application/json']]),
        json: () => Promise.resolve({ success: true }),
      });
      const deleteResult = await transport.delete('https://einvoice1.gst.gov.in/api');
      expect(deleteResult.ok).toBe(true);
    });
  });
});
