import { z } from "zod";
import type { Env } from "./db";

// ---------------------------------------------------------------------------
// 1. Zod Validation Schemas
// ---------------------------------------------------------------------------

/**
 * Validates the Twitch OAuth 2.0 Client Credentials token response.
 */
export const TwitchAuthTokenResponseSchema = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  token_type: z.string(),
});

/**
 * Validates an individual stream object returned by Twitch Helix GET /streams.
 */
export const TwitchStreamSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  user_login: z.string(), // Channel username (e.g. "capcomfighters")
  user_name: z.string(), // Display name (e.g. "CapcomFighters")
  game_id: z.string(), // Twitch Game ID (e.g. "518605" for SF6)
  game_name: z.string(),
  type: z.literal("live").or(z.string()),
  title: z.string(),
  viewer_count: z.number(),
  started_at: z.string(),
  language: z.string(),
  thumbnail_url: z.string(), // Template URL e.g. "...-{width}x{height}.jpg"
  is_mature: z.boolean(),
});

/**
 * Validates the root array response from Twitch Helix GET /streams.
 */
export const TwitchStreamsResponseSchema = z.object({
  data: z.array(TwitchStreamSchema),
  pagination: z
    .object({
      cursor: z.string().optional(),
    })
    .optional(),
});

// Inferred TypeScript Types
export type TwitchAuthTokenResponse = z.infer<typeof TwitchAuthTokenResponseSchema>;
export type TwitchStream = z.infer<typeof TwitchStreamSchema>;
export type TwitchStreamsResponse = z.infer<typeof TwitchStreamsResponseSchema>;

// ---------------------------------------------------------------------------
// 2. Token Management with Cloudflare KV Caching
// ---------------------------------------------------------------------------

/**
 * Retrieves a valid Twitch Access Token.
 * Checks Cloudflare KV first; if expired or absent, requests a new token
 * via OAuth Client Credentials flow and caches it in KV with a safety TTL buffer.
 */
export async function getTwitchAccessToken(env: Env): Promise<string> {
  const KV_KEY = "twitch_token";

  // 1. Check hot KV cache
  const cachedToken = await env.KV.get(KV_KEY);
  if (cachedToken) {
    return cachedToken;
  }

  // 2. Cache miss: Request new token from Twitch OAuth
  const params = new URLSearchParams({
    client_id: env.TWITCH_CLIENT_ID,
    client_secret: env.TWITCH_CLIENT_SECRET,
    grant_type: "client_credentials",
  });

  const response = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to obtain Twitch access token (${response.status}): ${errorText}`);
  }

  const json = await response.json();
  const parsed = TwitchAuthTokenResponseSchema.parse(json);

  // 3. Cache token in Cloudflare KV
  // Subtract 300 seconds (5 minutes) from expires_in as a safety buffer
  const ttlInSeconds = Math.max(parsed.expires_in - 300, 60);
  await env.KV.put(KV_KEY, parsed.access_token, {
    expirationTtl: ttlInSeconds,
  });

  return parsed.access_token;
}

// ---------------------------------------------------------------------------
// 3. Twitch Helix API Client Functions
// ---------------------------------------------------------------------------

const DEFAULT_STREAMS_PER_GAME = 50;

/**
 * Fetches active live streams for a single Twitch Game ID, capped at `limit` (max 100).
 */
async function fetchLiveStreamsForSingleGame(
  clientId: string,
  token: string,
  gameId: string,
  limit: number,
): Promise<TwitchStream[]> {
  const url = new URL("https://api.twitch.tv/helix/streams");
  url.searchParams.set("game_id", gameId);
  url.searchParams.set("first", String(Math.min(Math.max(limit, 1), 100)));
  url.searchParams.set("type", "live");

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      "Client-ID": clientId,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Twitch API request failed (${response.status}): ${errorText}`);
  }

  const json = await response.json();
  const parsed = TwitchStreamsResponseSchema.parse(json);
  return parsed.data;
}

/**
 * Fetches active live streams for each provided Twitch Game ID, capped per game
 * so high-traffic directories cannot crowd out smaller games.
 *
 * @param env Worker environment bindings (KV & Secrets)
 * @param gameIds Array of Twitch Game IDs (e.g. ["55453844", "517159"])
 * @param limitPerGame Maximum streams to fetch per game (default 50, max 100)
 * @returns Deduplicated array of validated TwitchStream objects
 */
export async function fetchLiveStreamsByGame(
  env: Env,
  gameIds: string[],
  limitPerGame: number = DEFAULT_STREAMS_PER_GAME,
): Promise<TwitchStream[]> {
  const uniqueGameIds = Array.from(new Set(gameIds));
  if (uniqueGameIds.length === 0) {
    return [];
  }

  const token = await getTwitchAccessToken(env);

  const perGameResults = await Promise.all(
    uniqueGameIds.map((gameId) =>
      fetchLiveStreamsForSingleGame(env.TWITCH_CLIENT_ID, token, gameId, limitPerGame),
    ),
  );

  const byId = new Map<string, TwitchStream>();
  for (const streams of perGameResults) {
    for (const stream of streams) {
      byId.set(stream.id, stream);
    }
  }

  return Array.from(byId.values());
}
