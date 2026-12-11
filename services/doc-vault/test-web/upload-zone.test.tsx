import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UploadZone } from "../src/web/components/UploadZone";
import { validateFile } from "../src/web/format";

afterEach(cleanup);

const file = (name: string, size: number) => new File([new Uint8Array(size)], name);

it("validates extension, emptiness and size before uploading", () => {
  expect(validateFile(file("a.md", 3))).toBeNull();
  expect(validateFile(file("BOOK.EPUB", 3))).toBeNull();
  expect(validateFile(file("run.exe", 3))).toMatch(/unsupported type/);
  expect(validateFile(file("empty.pdf", 0))).toMatch(/is empty/);
  const big = file("big.pdf", 1);
  Object.defineProperty(big, "size", { value: 100 * 1024 * 1024 + 1 });
  expect(validateFile(big)).toMatch(/larger than 100 MB/);
});

it("shows the validation error and never opens a request for a rejected file", () => {
  const open = vi.spyOn(XMLHttpRequest.prototype, "open");
  render(<UploadZone path="/api/artifacts" label="Upload a new file" onUploaded={() => {}} />);
  fireEvent.change(screen.getByLabelText("Upload a new file"), { target: { files: [file("run.exe", 3)] } });
  expect(screen.getByRole("alert").textContent).toMatch(/unsupported type/);
  expect(open).not.toHaveBeenCalled();
});

it("sends the raw file with percent-encoded metadata headers", () => {
  const headers: Record<string, string> = {};
  let sent: unknown;
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(() => {});
  vi.spyOn(XMLHttpRequest.prototype, "setRequestHeader").mockImplementation((k, v) => void (headers[k] = v));
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation((body) => void (sent = body));
  render(<UploadZone path="/api/artifacts" label="Upload a new file" withNote onUploaded={() => {}} />);
  fireEvent.change(screen.getByLabelText("Version note"), { target: { value: "bản 2" } });
  const upload = file("tài liệu.md", 4);
  fireEvent.change(screen.getByLabelText("Upload a new file"), { target: { files: [upload] } });
  expect(sent).toBe(upload);
  expect(headers["x-filename"]).toBe(encodeURIComponent("tài liệu.md"));
  expect(headers["x-note"]).toBe(encodeURIComponent("bản 2"));
});
