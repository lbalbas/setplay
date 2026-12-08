import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../../server/db";
import { fetchLiveStreamsByGame, TwitchStreamsResponseSchema } from "../../server/twitch";

describe("Twitch Module", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates Twitch streams payload with Zod", () => {
    const mockPayload = {
      data: [
        {
          id: "123456",
          user_id: "7890",
          user_login: "capcomfighters",
          user_name: "CapcomFighters",
          game_id: "518605",
          game_name: "Street Fighter 6",
          type: "live",
          title: "Capcom Pro Tour Top 8",
          viewer_count: 15200,
          started_at: "2026-09-10T12:00:00Z",
          language: "en",
          thumbnail_url:
            "https://static-cdn.jtvnw.net/previews-ttv/live_user_capcomfighters-{width}x{height}.jpg",
          is_mature: false,
        },
      ],
    };

    const parsed = TwitchStreamsResponseSchema.parse(mockPayload);
    expect(parsed.data).toHaveLength(1);
    expect(parsed.data[0].user_login).toBe("capcomfighters");
  });

  it("fetches up to 50 streams per game_id and deduplicates results", async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      requestedUrls.push(urlStr);
      const url = new URL(urlStr);
      const gameId = url.searchParams.get("game_id");

      return new Response(
        JSON.stringify({
          data: [
            {
              id: `stream_${gameId}`,
              user_id: "1",
              user_login: `player_${gameId}`,
              user_name: `Player_${gameId}`,
              game_id: gameId,
              game_name: gameId === "517159" ? "GUILTY GEAR -STRIVE-" : "Street Fighter 6",
              type: "live",
              title: "Live bracket",
              viewer_count: 100,
              started_at: "2026-12-05T12:00:00Z",
              language: "en",
              thumbnail_url: "https://example.com/{width}x{height}.jpg",
              is_mature: false,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const mockEnv = {
      TWITCH_CLIENT_ID: "test-client-id",
      TWITCH_CLIENT_SECRET: "test-secret",
      KV: {
        get: vi.fn().mockResolvedValue("cached-token"),
      },
    } as unknown as Env;

    const streams = await fetchLiveStreamsByGame(mockEnv, ["55453844", "517159", "517159"]);

    expect(requestedUrls).toHaveLength(2);
    for (const reqUrl of requestedUrls) {
      const parsed = new URL(reqUrl);
      expect(parsed.searchParams.get("first")).toBe("50");
      expect(parsed.searchParams.get("type")).toBe("live");
    }
    expect(streams.map((s) => s.game_id).sort()).toEqual(["517159", "55453844"]);
  });
});
