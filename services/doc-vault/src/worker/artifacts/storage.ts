import { apiError, hex } from "../util";
import { HEAD_BYTES, specForFilename } from "./formats";

export interface StoredFile {
  filename: string;
  format: string;
  mime: string;
  size: number;
  sha256: string;
}

/** Reads at least `count` bytes (or the whole stream if shorter) and returns them with a stream of the full content. */
async function peek(stream: ReadableStream<Uint8Array>, count: number) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let done = false;
  while (length < count) {
    const result = await reader.read();
    if (result.done) {
      done = true;
      break;
    }
    chunks.push(result.value);
    length += result.value.byteLength;
  }
  const head = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    head.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const full = new ReadableStream<Uint8Array>({
    start(controller) {
      if (head.byteLength) controller.enqueue(head);
      if (done) controller.close();
    },
    async pull(controller) {
      const result = await reader.read();
      if (result.done) controller.close();
      else controller.enqueue(result.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return { head: head.subarray(0, Math.min(length, count)), stream: full };
}

/** Passes bytes through unchanged while feeding them to a SHA-256 DigestStream. */
function hashingStream() {
  const digestStream = new crypto.DigestStream("SHA-256");
  const writer = digestStream.getWriter();
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      await writer.write(chunk.slice());
      controller.enqueue(chunk);
    },
    async flush() {
      await writer.close();
    },
  });
  return { transform, digest: digestStream.digest };
}

export function decodeHeader(value: string | undefined): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    throw apiError(400, "bad_header", "Headers must be percent-encoded UTF-8");
  }
}

export function cleanFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
}

/**
 * Streams the request body into R2 without buffering it: R2 needs a stream of known
 * length, so the body goes through a FixedLengthStream sized from Content-Length, which
 * also fails the upload when the body is shorter or longer than declared.
 */
export async function storeUpload(
  req: Request,
  bucket: R2Bucket,
  key: string,
  maxBytes: number,
): Promise<StoredFile> {
  const lengthHeader = req.headers.get("content-length");
  if (lengthHeader === null) throw apiError(411, "length_required", "Content-Length is required");
  const length = Number(lengthHeader);
  if (!Number.isSafeInteger(length) || length < 0) throw apiError(400, "bad_length", "Invalid Content-Length");
  if (length === 0 || !req.body) throw apiError(400, "empty_file", "The file is empty");
  if (length > maxBytes) throw apiError(413, "too_large", `Files are limited to ${maxBytes} bytes`);

  const filename = cleanFilename(decodeHeader(req.headers.get("x-filename") ?? undefined));
  if (!filename) throw apiError(400, "missing_filename", "X-Filename is required");
  const spec = specForFilename(filename);
  if (!spec) throw apiError(415, "unsupported_format", `Unsupported file type: ${filename}`);

  const { head, stream } = await peek(req.body, HEAD_BYTES);
  if (!spec.matches(head)) {
    await stream.cancel();
    throw apiError(415, "content_mismatch", `The file content is not valid ${spec.format}`);
  }

  const hashing = hashingStream();
  try {
    await bucket.put(key, stream.pipeThrough(hashing.transform).pipeThrough(new FixedLengthStream(length)), {
      httpMetadata: { contentType: spec.mime },
    });
  } catch (error) {
    await bucket.delete(key).catch(() => {});
    // FixedLengthStream fails with a TypeError when the body is shorter or longer than declared.
    if (error instanceof TypeError) {
      throw apiError(400, "length_mismatch", "The body length does not match Content-Length");
    }
    console.error("R2 put failed", error);
    throw apiError(502, "storage_error", "Could not store the file; try again");
  }
  const sha256 = hex(await hashing.digest);
  return { filename, format: spec.format, mime: spec.mime, size: length, sha256 };
}

/** Copies an existing object to a new key (R2 bindings have no server-side copy). */
export async function copyObject(bucket: R2Bucket, from: string, to: string): Promise<void> {
  const object = await bucket.get(from);
  if (!object) throw apiError(410, "missing_object", "The stored file for this version is missing");
  await bucket.put(to, object.body.pipeThrough(new FixedLengthStream(object.size)), {
    httpMetadata: object.httpMetadata,
  });
}

export async function deleteObjects(bucket: R2Bucket, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
}
