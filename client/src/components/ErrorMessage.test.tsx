import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axiosErrorWithStatus } from "@/test/axios-error";
import ErrorMessage from "./ErrorMessage";

// Three callers — `UsersPage`, `TicketsPage` and `TicketDetailPage` — and the
// difference between them is one prop, so these cases are mostly about that
// prop meaning what it says.

describe("ErrorMessage", () => {
  // The reason no caller writes `{error && …}`. Rendering nothing when handed
  // nothing is what removed that branch from both list pages, so it is a claim
  // about them as much as about this component.
  it("renders nothing when there is no error", () => {
    const { container } = render(<ErrorMessage error={null} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows the server's message when no not-found sentence is given", () => {
    render(<ErrorMessage error={new Error("Request failed")} />);

    expect(screen.getByText("Request failed")).toBeInTheDocument();
  });

  // 400 and 404 read the same to a person who mistyped a URL, which is what
  // `isMissingResource` exists to say. Both, because a 400 from a path
  // parameter is the case the ticket detail route actually produces and the one
  // a reader would not predict.
  for (const status of [400, 404]) {
    it(`shows the not-found sentence for a ${status}`, () => {
      render(
        <ErrorMessage
          error={axiosErrorWithStatus(status)}
          notFoundMessage="Ticket not found."
        />,
      );

      expect(screen.getByText("Ticket not found.")).toBeInTheDocument();
    });
  }

  // **The prop is about a missing resource, not about every failure.** A 500 is
  // the server failing and must not be reported as a typo, or a page would tell
  // somebody to check a URL that was right.
  it("shows the server's message for a 500 even when a not-found sentence is given", () => {
    const error = axiosErrorWithStatus(500);

    render(<ErrorMessage error={error} notFoundMessage="Ticket not found." />);

    expect(screen.getByText(error.message)).toBeInTheDocument();
    expect(screen.queryByText("Ticket not found.")).not.toBeInTheDocument();
  });

  // The list pages' side of the same rule: they pass no sentence, so a 404 from
  // a list — which they cannot produce today — would still read as the server
  // failing rather than as a resource that is gone.
  it("shows the server's message for a 404 when no sentence was given", () => {
    const error = axiosErrorWithStatus(404);

    render(<ErrorMessage error={error} />);

    expect(screen.getByText(error.message)).toBeInTheDocument();
  });
});
