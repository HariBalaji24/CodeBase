// SAMPLE DATA for the home-page demo. A tiny made-up repository ("sample/notes-api") with three
// pre-written questions. Nothing here comes from the backend, and every view that uses it says so.

export type SampleFile = { path: string; code: string }
export type SampleCite = { n: number; path: string; start: number; end: number }
export type SampleAnswer = { question: string; parts: (string | number)[][]; cites: SampleCite[] }

export const SAMPLE_REPO = "sample/notes-api"

export const SAMPLE_FILES: SampleFile[] = [
  {
    path: "src/server.ts",
    code: `import express from "express"
import { requireUser } from "./auth/middleware"
import { notesRouter } from "./notes/routes"
import { limiter } from "./http/rateLimit"

export const app = express()

app.use(express.json({ limit: "64kb" }))
app.use(limiter)

app.get("/health", (_req, res) => res.json({ ok: true }))
app.use("/notes", requireUser, notesRouter)

app.listen(Number(process.env.PORT ?? 3000))`,
  },
  {
    path: "src/auth/middleware.ts",
    code: `import type { Request, Response, NextFunction } from "express"
import { verifySession } from "./session"

// Every /notes route runs this first.
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? ""
  const token = header.startsWith("Bearer ") ? header.slice(7) : null
  if (!token) return res.status(401).json({ error: "missing token" })

  const session = await verifySession(token)
  if (!session) return res.status(401).json({ error: "expired session" })

  req.userId = session.userId
  next()
}`,
  },
  {
    path: "src/auth/session.ts",
    code: `import { createHmac, timingSafeEqual } from "node:crypto"
import { db } from "../db/client"

const SECRET = process.env.SESSION_SECRET!
const TTL_MS = 1000 * 60 * 60 * 24 * 7

export async function verifySession(token: string) {
  const [id, sig] = token.split(".")
  if (!id || !sig) return null

  const expected = createHmac("sha256", SECRET).update(id).digest("base64url")
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null

  const row = await db.session.findUnique({ where: { id } })
  if (!row || Date.now() - row.createdAt.getTime() > TTL_MS) return null
  return { userId: row.userId }
}`,
  },
  {
    path: "src/notes/routes.ts",
    code: `import { Router } from "express"
import { z } from "zod"
import { db } from "../db/client"

export const notesRouter = Router()

const NoteInput = z.object({ title: z.string().min(1).max(120), body: z.string().max(20_000) })

notesRouter.get("/", async (req, res) => {
  const notes = await db.note.findMany({ where: { ownerId: req.userId }, orderBy: { updatedAt: "desc" } })
  res.json(notes)
})

notesRouter.post("/", async (req, res) => {
  const input = NoteInput.safeParse(req.body)
  if (!input.success) return res.status(400).json({ error: input.error.flatten() })
  const note = await db.note.create({ data: { ...input.data, ownerId: req.userId } })
  res.status(201).json(note)
})`,
  },
  {
    path: "src/http/rateLimit.ts",
    code: `import rateLimit from "express-rate-limit"

// 120 requests per minute per IP; health checks are not counted.
export const limiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  skip: (req) => req.path === "/health",
  standardHeaders: "draft-7",
})`,
  },
  {
    path: "src/db/client.ts",
    code: `import { PrismaClient } from "@prisma/client"

export const db = new PrismaClient()`,
  },
]

export const SAMPLE_ANSWERS: SampleAnswer[] = [
  {
    question: "How are requests to /notes authenticated?",
    parts: [
      ["Every ", "`/notes`", " route is mounted behind ", "`requireUser`", ". ", 1],
      ["That middleware reads the bearer token and rejects the request with 401 when it is missing. ", 2],
      ["The token is checked by ", "`verifySession`", ": an HMAC signature compared in constant time, then a session row that must be younger than seven days. ", 3],
    ],
    cites: [
      { n: 1, path: "src/server.ts", start: 12, end: 12 },
      { n: 2, path: "src/auth/middleware.ts", start: 6, end: 8 },
      { n: 3, path: "src/auth/session.ts", start: 11, end: 16 },
    ],
  },
  {
    question: "Where is note input validated?",
    parts: [
      ["The POST handler validates the body with a zod schema: a title of 1 to 120 characters and a body up to 20,000. ", 1],
      ["Invalid input returns 400 with the flattened zod errors before anything is written. ", 2],
      ["The JSON parser also caps request bodies at 64 kB. ", 3],
    ],
    cites: [
      { n: 1, path: "src/notes/routes.ts", start: 7, end: 7 },
      { n: 2, path: "src/notes/routes.ts", start: 14, end: 16 },
      { n: 3, path: "src/server.ts", start: 8, end: 8 },
    ],
  },
  {
    question: "Is there any rate limiting?",
    parts: [
      ["Yes, one global limiter: 120 requests per minute per IP, with ", "`/health`", " excluded. ", 1],
      ["It is registered before every route, so it also covers ", "`/notes`", ". ", 2],
    ],
    cites: [
      { n: 1, path: "src/http/rateLimit.ts", start: 4, end: 9 },
      { n: 2, path: "src/server.ts", start: 9, end: 9 },
    ],
  },
]

export const fileByPath = (path: string) => SAMPLE_FILES.find((f) => f.path === path)!
