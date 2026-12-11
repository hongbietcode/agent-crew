import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { type Artifact, api } from "../src/web/api";
import { ShareDialog } from "../src/web/components/ShareDialog";

beforeAll(() => {
  // jsdom has no modal dialog support.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const artifact: Artifact = {
  id: "A1", title: "Notes", ownerEmail: "o@x.co", currentVersion: 1, versionCount: 1, format: "md", size: 3,
  publicSlug: null, publicUrl: null, appUrl: "/a/A1", createdAt: 0, updatedAt: 0,
};

it("toggles the public link and adds and removes email shares", async () => {
  const setPublic = vi.spyOn(api, "setPublic").mockResolvedValue({ artifact });
  const addShare = vi.spyOn(api, "addShare").mockResolvedValue({ shares: ["a@b.co"] });
  const removeShare = vi.spyOn(api, "removeShare").mockResolvedValue({ shares: [] });
  const onChange = vi.fn();
  render(<ShareDialog artifact={artifact} shares={["old@b.co"]} onChange={onChange} onClose={() => {}} />);

  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() => expect(setPublic).toHaveBeenCalledWith("A1", true));

  fireEvent.change(screen.getByLabelText("Email to share with"), { target: { value: "a@b.co" } });
  fireEvent.submit(screen.getByLabelText("Email to share with").closest("form")!);
  await waitFor(() => expect(addShare).toHaveBeenCalledWith("A1", "a@b.co"));

  fireEvent.click(screen.getByLabelText("Remove old@b.co"));
  await waitFor(() => expect(removeShare).toHaveBeenCalledWith("A1", "old@b.co"));
  expect(onChange).toHaveBeenCalledTimes(3);
});

it("shows the public URL with a copy button when the link is on", () => {
  render(
    <ShareDialog
      artifact={{ ...artifact, publicSlug: "s", publicUrl: "https://app.test/s/s" }}
      shares={[]}
      onChange={() => {}}
      onClose={() => {}}
    />,
  );
  expect((screen.getByLabelText("Public link") as HTMLInputElement).value).toBe("https://app.test/s/s");
  expect(screen.getByText("Not shared with anyone.")).toBeTruthy();
});
