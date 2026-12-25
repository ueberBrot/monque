// @vitest-environment jsdom
import type { JobDto } from "@monque/management/contract";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { JobDetailView } from "@/features/jobs/job-detail-view";

import { createJobDetail } from "../setup/job-detail";

const readTile = (label: string): string | null | undefined =>
  screen.getByText(label).nextElementSibling?.textContent;

const installClipboardSpy = () => {
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {
    await Promise.resolve();
  });

  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });

  return writeText;
};

const payloadRecords = Array.from({ length: 200 }, (_, id) => ({ name: `payload-record-${id}` }));

describe(JobDetailView, () => {
  it.each([
    [undefined, "Not set"],
    [0, "Not set"],
    [1500, "1500 ms"],
  ])("shows heartbeat interval %s as %s", (heartbeatInterval, text) => {
    render(<JobDetailView job={createJobDetail({ heartbeatInterval })} />);
    expect(readTile("Heartbeat interval")).toBe(text);
  });

  it.each([
    ["pending", "2"],
    ["failed", "2"],
    ["cancelled", "2"],
    ["processing", "3"],
    ["completed", "3"],
  ] satisfies readonly (readonly [JobDto["status"], string])[])(
    "counts the attempts of a %s job with two failures as %s",
    (status, attempts) => {
      render(<JobDetailView job={createJobDetail({ status, failCount: 2 })} />);
      expect(readTile("Attempts since reset")).toBe(attempts);
    },
  );

  it.each([
    ["Europe/Berlin", "Europe/Berlin"],
    [undefined, "Server local timezone"],
  ])("shows schedule timezone %s of a recurring job as %s", (timezone, text) => {
    render(<JobDetailView job={createJobDetail({ repeatInterval: "0 9 * * *", timezone })} />);
    expect(readTile("Schedule timezone")).toBe(text);
  });

  it("shows no schedule timezone and no lease for a one-time job that is not running", () => {
    render(<JobDetailView job={createJobDetail()} />);
    expect(screen.queryByText("Schedule timezone")).toBeNull();
    expect(screen.queryByText("Lease expires")).toBeNull();
  });

  it("shows when the lease of a running job expires", () => {
    const leaseExpiresAt = "2026-09-27T16:00:00.000Z";
    render(<JobDetailView job={createJobDetail({ leaseExpiresAt })} />);
    expect(
      screen.getByText("Lease expires").nextElementSibling?.querySelector("time")?.dateTime,
    ).toBe(leaseExpiresAt);
  });

  it("copies the job ID, the payload and the page URL", async () => {
    const writeText = installClipboardSpy();
    const job = createJobDetail({ payload: { attempt: 3, nested: { token: "visible" } } });
    render(<JobDetailView job={job} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy job ID" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy payload" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy shareable URL" }));
    await waitFor(() => {
      expect(writeText.mock.calls.map(([text]) => text)).toStrictEqual([
        job.id,
        JSON.stringify(job.payload, null, 2),
        window.location.href,
      ]);
    });
  });

  it.each([{ payload: {} }, { payload: [] }, { payload: new Set() }])(
    "says that the empty payload $payload is empty",
    ({ payload }) => {
      render(<JobDetailView job={createJobDetail({ payload })} />);
      expect(screen.getByText("This job has no payload.")).toBeInstanceOf(HTMLElement);
    },
  );

  // The RPC client restores these types.
  it.each([
    ["date", new Date("2026-06-03T12:00:00Z"), '"2026-06-03T12:00:00.000Z"'],
    ["bigint", 9_007_199_254_740_993n, '"9007199254740993"'],
    ["set", new Set(["a"]), JSON.stringify(["a"], null, 2)],
    ["map", new Map([["a", 1n]]), JSON.stringify([["a", "1"]], null, 2)],
  ])("shows and copies a payload that is a %s", async (_type, payload, text) => {
    const writeText = installClipboardSpy();
    render(<JobDetailView job={createJobDetail({ payload })} />);
    expect(document.querySelector("pre")?.textContent).toBe(text);
    fireEvent.click(screen.getByRole("button", { name: "Copy payload" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
    });
  });

  it("copies an object with a bigint, a date and a set", async () => {
    const writeText = installClipboardSpy();
    const payload = { id: 1n, at: new Date("2026-06-03T12:00:00Z"), tags: new Set(["a"]) };
    render(<JobDetailView job={createJobDetail({ payload })} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy payload" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({ id: "1", at: "2026-06-03T12:00:00.000Z", tags: ["a"] }, null, 2),
      );
    });
  });

  it.each([
    ["nested", { records: payloadRecords }],
    ["array", payloadRecords],
    ["object", Object.fromEntries(payloadRecords.map((record, id) => [`key-${id}`, record]))],
  ])("renders the records of a large %s payload on demand", (_layout, payload) => {
    render(<JobDetailView job={createJobDetail({ payload })} />);
    expect(screen.queryByText(/payload-record-199/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand JSON value" }));

    // Queries by role compute the visibility of every record, which takes seconds here.
    const lastRecord = screen.getAllByLabelText("Expand JSON value", { selector: "button" }).at(-1);

    if (!lastRecord) {
      throw new Error("Expected the final payload record to be expandable");
    }

    fireEvent.click(lastRecord);
    expect(screen.getByText(/payload-record-199/u)).toBeInstanceOf(HTMLElement);
  });
});
