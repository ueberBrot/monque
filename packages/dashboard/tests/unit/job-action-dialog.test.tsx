// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { JobActionDialog } from "@/features/jobs/job-action-dialog";
import { prepareSingleJobAction } from "@/features/jobs/job-actions";
import type { JobActionDialogState, RunJobActionsInput } from "@/features/jobs/job-actions";
import { fromDateTimeLocalValue } from "@/lib/dates";

import { createJobDetail } from "../setup/job-detail";

const renderPriorityDialog = () => {
  const onConfirm = vi.fn<(input: RunJobActionsInput) => void>();
  render(
    <JobActionDialog
      state={{
        action: "priority",
        scope: "single",
        jobIds: ["job-a"],
        nextRunAt: "",
        priority: "7",
      }}
      busy={false}
      onClose={vi.fn<() => void>()}
      onConfirm={onConfirm}
    />,
  );

  return {
    onConfirm,
    confirm: screen.getByRole("button", { name: "Confirm priority change" }),
    input: screen.getByRole<HTMLInputElement>("spinbutton", { name: "Priority" }),
  };
};

describe(JobActionDialog, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("submits one run time for all selected jobs", async () => {
    const onConfirm = vi.fn<(input: RunJobActionsInput) => void>();

    const state: JobActionDialogState = {
      scope: "bulk",
      action: "reschedule",
      jobIds: ["job-a", "job-b"],
      nextRunAt: "2026-12-03T14:30:00.000Z",
    };

    render(
      <JobActionDialog
        state={state}
        busy={false}
        onClose={vi.fn<() => void>()}
        onConfirm={onConfirm}
      />,
    );
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Confirm reschedule/u }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
        action: "reschedule",
        jobIds: state.jobIds,
        nextRunAt: state.nextRunAt,
      });
    });
  });

  it("keeps the exact run time when it is not edited", async () => {
    // Two instants have the local time 02:30 on this day.
    vi.stubEnv("TZ", "Europe/Berlin");
    const nextRunAt = "2026-10-25T01:30:45.123Z";
    const onConfirm = vi.fn<(input: RunJobActionsInput) => void>();
    const prepared = prepareSingleJobAction("reschedule", createJobDetail({ nextRunAt }));
    render(
      <JobActionDialog
        state={prepared.type === "confirm" ? prepared.state : null}
        busy={false}
        onClose={vi.fn<() => void>()}
        onConfirm={onConfirm}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Next run at", description: "Oct 25, 2026 · 02:30" }),
    ).toBeInstanceOf(HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Confirm reschedule job" }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nextRunAt }));
    });
  });

  it("keeps an edited draft across refreshes and resets it when reopened", async () => {
    const onConfirm = vi.fn<(input: RunJobActionsInput) => void>();

    const state: JobActionDialogState = {
      action: "reschedule",
      scope: "single",
      jobIds: ["job-a"],
      nextRunAt: "2026-12-03T14:30:00.000Z",
    };

    const props = { busy: false, onClose: vi.fn<() => void>(), onConfirm };
    const { rerender } = render(<JobActionDialog {...props} state={state} />);
    fireEvent.click(screen.getByRole("button", { name: "Next run at" }));
    fireEvent.change(await screen.findByLabelText("Time (24h)", {}, { timeout: 5000 }), {
      target: { value: "16:45" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => {
      expect(screen.queryByLabelText("Time (24h)")).toBeNull();
    });
    rerender(<JobActionDialog {...props} state={{ ...state }} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm reschedule job" }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenLastCalledWith({
        action: "reschedule",
        jobIds: ["job-a"],
        nextRunAt: fromDateTimeLocalValue("2026-12-03T16:45"),
      });
    });
    rerender(<JobActionDialog {...props} state={null} />);
    rerender(<JobActionDialog {...props} state={state} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm reschedule job" }));
    await waitFor(() => {
      expect(onConfirm).toHaveBeenLastCalledWith({
        action: "reschedule",
        jobIds: ["job-a"],
        nextRunAt: state.nextRunAt,
      });
    });
  });

  it.each([undefined, "2026-02-30T14:30:00Z"])(
    "does not submit an absent or invalid run time: %s",
    (nextRunAt) => {
      const onConfirm = vi.fn<(input: RunJobActionsInput) => void>();
      render(
        <JobActionDialog
          state={{ action: "reschedule", scope: "single", jobIds: ["job-a"], nextRunAt }}
          busy={false}
          onClose={vi.fn<() => void>()}
          onConfirm={onConfirm}
        />,
      );
      const button = screen.getByRole("button", { name: "Confirm reschedule job" });
      expect(button.hasAttribute("disabled")).toBe(true);
      fireEvent.click(button);
      expect(onConfirm).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["", "Enter a priority, such as 0, 10, or -10."],
    ["1.5", "Use a whole number, such as 0, 10, or -10."],
    ["9007199254740992", "That number is too large. Use a value closer to 0, such as 10 or -10."],
  ])("explains why it rejects the priority %j", async (priority, message) => {
    const { confirm, input, onConfirm } = renderPriorityDialog();
    fireEvent.change(input, { target: { value: priority } });
    const error = await screen.findByText(message);
    expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("starts with the current priority and submits the changed one", async () => {
    const { confirm, input, onConfirm } = renderPriorityDialog();
    expect(input.value).toBe("7");
    expect(input.getAttribute("aria-describedby")).toBe(screen.getByText(/The default is 0/u).id);
    fireEvent.change(input, { target: { value: "-12" } });
    expect(screen.getByText(/Current priority:/u).textContent).toBe("Current priority: 7");
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
        action: "priority",
        jobIds: ["job-a"],
        priority: -12,
      });
    });
  });

  it("submits one priority for all selected jobs", async () => {
    const onConfirm = vi.fn<(input: RunJobActionsInput) => void>();
    render(
      <JobActionDialog
        state={{ action: "priority", scope: "bulk", jobIds: ["job-a", "job-b"], nextRunAt: "" }}
        busy={false}
        onClose={vi.fn<() => void>()}
        onConfirm={onConfirm}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Confirm priority changes" });
    const input = screen.getByRole("spinbutton", { name: "Priority" });
    expect({
      invalid: input.getAttribute("aria-invalid"),
      error: screen.queryByRole("alert"),
      disabled: confirm.hasAttribute("disabled"),
    }).toStrictEqual({ invalid: "false", error: null, disabled: true });
    fireEvent.blur(input);
    await expect(
      screen.findByText("Enter a priority, such as 0, 10, or -10."),
    ).resolves.toBeInstanceOf(HTMLElement);
    fireEvent.change(input, {
      target: { value: "-12" },
    });
    expect(screen.getByRole("dialog").textContent).toContain(
      "Set priority to -12 for 2 selected jobs.",
    );
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
        action: "priority",
        jobIds: ["job-a", "job-b"],
        priority: -12,
      });
    });
  });
});
