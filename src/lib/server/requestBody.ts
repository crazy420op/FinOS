// Allows the existing 5 MiB CSV import even after JSON escaping and metadata.
export const MAX_JSON_BODY_BYTES = 12 * 1024 * 1024;

export class PayloadTooLargeError extends Error {
  constructor(limit: number) {
    super(`Request exceeds the ${limit}-byte limit. Split it into smaller requests.`);
    this.name = "PayloadTooLargeError";
  }
}

export async function readLimitedText(request: Pick<Request, "headers" | "body">, limit = MAX_JSON_BODY_BYTES, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (Number(request.headers.get("content-length")) > limit) throw new PayloadTooLargeError(limit);
  if (!request.body) return "";
  const reader = request.body.getReader();
  const abortRead = () => { void reader.cancel(signal?.reason).catch(() => {}); };
  signal?.addEventListener("abort", abortRead, { once: true });
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        void reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(limit);
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    signal?.removeEventListener("abort", abortRead);
    reader.releaseLock();
  }
}
