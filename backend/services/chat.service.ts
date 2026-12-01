import { query } from "./db.service.ts";

export type ChatRole = "user" | "assistant";

export type StoredChatMessage = {
  id: number;
  role: ChatRole;
  content: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
};

const HISTORY_LIMIT = 200;

// Saves one question and its answer in a single statement, so a turn is never stored half-way.
export const saveChatTurn = async (
  userId: string,
  owner: string,
  repo: string,
  question: string,
  answer: string,
  meta: Record<string, unknown>,
): Promise<void> => {
  await query(
    `INSERT INTO "ChatMessage" ("userId", "owner", "repo", "role", "content", "meta", "createdAt")
     VALUES ($1, $2, $3, 'user', $4, NULL, now()),
            ($1, $2, $3, 'assistant', $5, $6::jsonb, now() + interval '1 millisecond')`,
    [userId, owner, repo, question, answer, JSON.stringify(meta)],
  );
};

// Newest `limit` messages, returned oldest first so they can be rendered as they were.
export const listChatMessages = async (
  userId: string,
  owner: string,
  repo: string,
  limit = HISTORY_LIMIT,
): Promise<StoredChatMessage[]> => {
  const { rows } = await query<StoredChatMessage>(
    `SELECT * FROM (
       SELECT "id"::int AS "id", "role", "content", "meta", "createdAt"::text AS "createdAt"
       FROM "ChatMessage"
       WHERE "userId" = $1 AND "owner" = $2 AND "repo" = $3
       ORDER BY "id" DESC
       LIMIT $4
     ) recent ORDER BY "id" ASC`,
    [userId, owner, repo, Math.min(Math.max(limit, 1), 500)],
  );
  return rows;
};

export const clearChatMessages = async (userId: string, owner: string, repo: string): Promise<number> => {
  const result = await query(`DELETE FROM "ChatMessage" WHERE "userId" = $1 AND "owner" = $2 AND "repo" = $3`, [
    userId,
    owner,
    repo,
  ]);
  return result.rowCount ?? 0;
};
