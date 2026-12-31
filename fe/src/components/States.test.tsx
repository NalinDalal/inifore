import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Loading, ErrorState, Empty } from "./States";

describe("states", () => {
  it("renders loading", () => { render(<Loading />); expect(screen.getByRole("status")).toBeInTheDocument(); });
  it("renders error", () => { render(<ErrorState message="boom" />); expect(screen.getByRole("alert")).toHaveTextContent("boom"); });
  it("renders empty", () => { render(<Empty />); expect(screen.getByText(/No attention/)).toBeInTheDocument(); });
});
