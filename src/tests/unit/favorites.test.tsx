// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { MatchedStream } from "#/server/matching";
import { FavoritesProvider } from "#/context/FavoritesContext";
import { GameFilterProvider } from "#/context/GameFilterContext";
import StreamCard from "#/components/StreamCard";
import StreamGrid from "#/components/StreamGrid";

const mockStreams: MatchedStream[] = [
  {
    id: "stream-1",
    streamName: "capcomfighters",
    displayName: "CapcomFighters",
    title: "EVO 2026 Top 8",
    gameId: "518605",
    gameName: "Street Fighter 6",
    viewerCount: 15000,
    startedAt: "2026-12-03T12:00:00Z",
    thumbnailUrl: "https://example.com/{width}x{height}.jpg",
    isMature: false,
    streamType: "tournament",
    matchedEvent: {
      eventId: "evo-2026",
      eventName: "EVO 2026",
      eventSlug: "evo-2026",
      matchSource: "start_gg_queue",
      confidence: 1.0,
    },
  },
  {
    id: "stream-2",
    streamName: "maximilian_dood",
    displayName: "Maximilian_DOOD",
    title: "Casual SF6 Sets",
    gameId: "518605",
    gameName: "Street Fighter 6",
    viewerCount: 4200,
    startedAt: "2026-12-03T13:00:00Z",
    thumbnailUrl: "https://example.com/{width}x{height}.jpg",
    isMature: false,
    streamType: "casual",
    matchedEvent: null,
  },
];

const mockTournamentStream = mockStreams[0];

vi.mock("#/hooks/useLiveStreams", () => ({
  useLiveStreams: () => ({ data: mockStreams }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#watch">{children}</a>,
  useLoaderData: () => [],
}));

describe("Stream Favorites", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("toggles a stream favorite on StreamCard and persists it in localStorage", () => {
    const onCardClick = vi.fn();

    const { unmount } = render(
      <FavoritesProvider>
        <StreamCard stream={mockTournamentStream} onClick={onCardClick} />
      </FavoritesProvider>,
    );

    const favButton = screen.getByRole("button", { name: /add capcomfighters to favorites/i });
    expect(favButton.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(favButton);

    expect(favButton.getAttribute("aria-pressed")).toBe("true");
    expect(favButton.getAttribute("aria-label")).toMatch(/remove capcomfighters from favorites/i);
    expect(onCardClick).not.toHaveBeenCalled();

    const stored = JSON.parse(localStorage.getItem("setplay_favorites") ?? "[]");
    expect(stored).toContain("capcomfighters");

    // Re-mount and verify persistence from localStorage
    unmount();
    render(
      <FavoritesProvider>
        <StreamCard stream={mockTournamentStream} />
      </FavoritesProvider>,
    );

    const persistedButton = screen.getByRole("button", {
      name: /remove capcomfighters from favorites/i,
    });
    expect(persistedButton.getAttribute("aria-pressed")).toBe("true");

    // Toggle off
    fireEvent.click(persistedButton);
    expect(persistedButton.getAttribute("aria-pressed")).toBe("false");
    expect(JSON.parse(localStorage.getItem("setplay_favorites") ?? "[]")).not.toContain(
      "capcomfighters",
    );
  });

  it("filters StreamGrid by ⭐ Favorites pill and shows empty state when none are favorited", () => {
    render(
      <GameFilterProvider>
        <FavoritesProvider>
          <StreamGrid />
        </FavoritesProvider>
      </GameFilterProvider>,
    );

    const favoritesPill = screen.getByRole("button", { name: "⭐ Favorites" });
    expect(favoritesPill.getAttribute("aria-pressed")).toBe("false");

    // Both streams are visible initially under "All"
    expect(screen.getByText("EVO 2026 Top 8")).toBeTruthy();
    expect(screen.getByText("Casual SF6 Sets")).toBeTruthy();

    // Filter to Favorites with none favorited -> empty state
    fireEvent.click(favoritesPill);
    expect(favoritesPill.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("No live streams found")).toBeTruthy();

    // Switch back to All, favorite Maximilian_DOOD, then switch to Favorites
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: /add maximilian_dood to favorites/i }));
    fireEvent.click(favoritesPill);

    expect(screen.queryByText("EVO 2026 Top 8")).toBeNull();
    expect(screen.getByText("Casual SF6 Sets")).toBeTruthy();
  });

  it("handles corrupted localStorage data gracefully", () => {
    localStorage.setItem("setplay_favorites", "{not-valid-json");

    render(
      <FavoritesProvider>
        <StreamCard stream={mockTournamentStream} />
      </FavoritesProvider>,
    );

    const favButton = screen.getByRole("button", { name: /add capcomfighters to favorites/i });
    expect(favButton.getAttribute("aria-pressed")).toBe("false");
  });
});
