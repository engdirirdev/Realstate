import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  checkRateLimit,
  getClientIdentifier,
  createRateLimitResponse,
  RATE_LIMIT_PRESETS,
} from "@/lib/rate-limiter";
import { processConversationalTurn } from "@/lib/ai/conversation/chat-engine";

/**
 * GET /api/ai-chat?sessionId=... OR GET /api/ai-chat?list=true
 * - With sessionId: Fetch full conversation history for a specific session.
 * - With list=true (or no sessionId): Fetch recent chat sessions for the logged-in user.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    const userId = session?.user?.id || null;
    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get("sessionId");
    const listMode = searchParams.get("list") === "true" || !sessionId;

    if (listMode) {
      if (!userId) {
        return NextResponse.json({ success: true, sessions: [] });
      }

      const sessions = await prisma.chatSession.findMany({
        where: { userId, isActive: true },
        orderBy: { updatedAt: "desc" },
        take: 30,
        include: {
          _count: { select: { messages: true } },
          messages: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { content: true, role: true, createdAt: true },
          },
        },
      });

      return NextResponse.json({
        success: true,
        sessions: sessions
          .filter((s) => s._count.messages > 0)
          .map((s) => ({
            id: s.id,
            title: s.title,
            messageCount: s._count.messages,
            lastMessage: s.messages[0]?.content || "",
            updatedAt: s.updatedAt.toISOString(),
            createdAt: s.createdAt.toISOString(),
          })),
      });
    }

    const chatSession = await prisma.chatSession.findUnique({
      where: { id: sessionId! },
      include: {
        messages: {
          orderBy: { createdAt: "asc" },
          take: 80,
        },
      },
    });

    if (!chatSession) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    // Authorization check: only authenticated session owner can read saved DB sessions
    if (!userId || !chatSession.userId || chatSession.userId !== userId) {
      return NextResponse.json({ error: "Access denied to this chat session." }, { status: 403 });
    }

    return NextResponse.json({
      success: true,
      session: {
        id: chatSession.id,
        title: chatSession.title,
        createdAt: chatSession.createdAt,
        updatedAt: chatSession.updatedAt,
        messages: chatSession.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt,
        })),
      },
    });
  } catch (error) {
    console.error("GET /api/ai-chat error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/ai-chat?sessionId=...
 * Delete a past chat session owned by the current user.
 */
export async function DELETE(request: NextRequest) {
  try {
    const session = await auth();
    const userId = session?.user?.id || null;
    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get("sessionId");

    if (!userId) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!sessionId) {
      return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
    }

    const existing = await prisma.chatSession.findUnique({
      where: { id: sessionId },
      select: { id: true, userId: true },
    });

    if (!existing) {
      return NextResponse.json({ success: true });
    }

    if (existing.userId !== userId) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    await prisma.chatSession.delete({ where: { id: sessionId } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/ai-chat error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/ai-chat
 * Secure AI Chatbot endpoint with role spoofing prevention, session persistence, and rate limiting.
 */
export async function POST(request: NextRequest) {
  try {
    // 1. Authoritative Auth.js session verification
    const session = await auth();
    const userRole = session?.user?.role || "PUBLIC";
    const userId = session?.user?.id || null;
    const userName = session?.user?.name || "Guest";

    // 2. Sliding window rate limiting
    const clientIdentifier = getClientIdentifier(request, userId);
    const rateLimitResult = checkRateLimit(clientIdentifier, RATE_LIMIT_PRESETS.AI_CHAT);
    if (!rateLimitResult.allowed) {
      return createRateLimitResponse(rateLimitResult);
    }

    // 3. Request body parsing and validation
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON in request body" }, { status: 400 });
    }

    const {
      message,
      history = [],
      sessionId: requestedSessionId,
      conversationState,
    } = body || {};

    if (!message || typeof message !== "string" || message.trim().length === 0) {
      return NextResponse.json({ error: "Message is required" }, { status: 400 });
    }

    if (message.length > 2000) {
      return NextResponse.json({ error: "Message exceeds 2,000 characters limit." }, { status: 400 });
    }

    // Helper for fast DB calls that never block chat response if DB is slow or unreachable
    const withDbTimeout = async <T>(promise: Promise<T>, ms: number = 600, fallback: T): Promise<T> => {
      let timer: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      });
      try {
        return await Promise.race([promise, timeoutPromise]);
      } catch {
        return fallback;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    // 4. Session resolution and isolation check with fast timeout
    let activeSessionId: string | null = null;
    if (requestedSessionId && typeof requestedSessionId === "string") {
      const existingSession = await withDbTimeout(
        prisma.chatSession.findUnique({
          where: { id: requestedSessionId },
        }),
        600,
        null
      );

      if (existingSession) {
        // Enforce session ownership isolation:
        // Registered user sessions can only be accessed by the owner; unowned guest sessions cannot be hijacked across callers
        if (existingSession.userId && existingSession.userId !== userId) {
          return NextResponse.json(
            { error: "Access denied to this chat session." },
            { status: 403 }
          );
        }
        if (!existingSession.userId && userId) {
          return NextResponse.json(
            { error: "Access denied to this chat session." },
            { status: 403 }
          );
        }
        activeSessionId = existingSession.id;
      }
    }

    // Create a new persistent session if none exists (fast fallback if DB is slow)
    if (!activeSessionId) {
      const fallbackId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const newSession = await withDbTimeout(
        prisma.chatSession.create({
          data: {
            userId: userId || null,
            title: message.slice(0, 45).trim() || "New Conversation",
          },
        }),
        600,
        null
      );
      activeSessionId = newSession?.id || fallbackId;
    }

    // Persist USER message asynchronously in background (non-blocking)
    if (activeSessionId) {
      await prisma.chatMessage.create({
        data: {
          sessionId: activeSessionId,
          role: "user",
          content: message.trim(),
        },
      }).catch((err) => console.warn("Background user message save skipped:", err?.message));
    }

    // 5. Fast history resolution: use client-supplied history if available, else fetch DB messages with timeout
    let historyToUse: { role: string; content: string; metadata?: string }[] = [];
    if (Array.isArray(history) && history.length > 0) {
      historyToUse = history.map((m: any) => ({
        role: m.role,
        content: m.content,
        metadata: m.metadata || undefined,
      }));
    } else if (activeSessionId) {
      const dbMessages = await withDbTimeout(
        prisma.chatMessage.findMany({
          where: { sessionId: activeSessionId },
          orderBy: { createdAt: "asc" },
          take: 20,
        }),
        600,
        []
      );
      if (dbMessages && dbMessages.length > 0) {
        historyToUse = dbMessages.map((m) => ({
          role: m.role,
          content: m.content,
          metadata: m.metadata || undefined,
        }));
      }
    }

    // 6. Process conversational turn with full context continuity, entity memory, and multilingual support
    const turnResult = await processConversationalTurn({
      sessionId: activeSessionId ?? (typeof requestedSessionId === "string" && requestedSessionId ? requestedSessionId : `guest-${Date.now()}`),
      message: message.trim(),
      history: historyToUse,
      userName,
      userRole,
      userId,
      initialState: conversationState || undefined,
    });

    const finalReply = turnResult.reply;

    // 7. Persist ASSISTANT message asynchronously in background (non-blocking for instant response)
    if (activeSessionId) {
      await prisma.chatMessage.create({
        data: {
          sessionId: activeSessionId,
          role: "assistant",
          content: finalReply,
          metadata: JSON.stringify({
            intent: turnResult.intent,
            topic: turnResult.topic,
            confidence: turnResult.confidence,
            language: turnResult.language,
            conversationLanguage: turnResult.conversationLanguage,
            languageConfidence: turnResult.languageConfidence,
            searchReadiness: turnResult.searchReadiness,
            missingSlots: turnResult.missingSlots,
            totalMatches: turnResult.totalMatches,
            conversationState: turnResult.state,
            propertyIds: turnResult.properties.map((p) => p.id),
            resolution: turnResult.resolution,
          }),
        },
      }).catch((err) => console.warn("Background assistant message save skipped:", err?.message));

      // Bump session updatedAt so it appears at the top of Recent Chats
      await prisma.chatSession
        .update({
          where: { id: activeSessionId },
          data: { updatedAt: new Date() },
        })
        .catch(() => {});
    }

    return NextResponse.json({
      sessionId: activeSessionId,
      reply: finalReply,
      properties: turnResult.shouldRenderPropertyCards ? turnResult.properties : [],
      intent: turnResult.intent,
      topic: turnResult.topic,
      confidence: turnResult.confidence,
      language: turnResult.language,
      conversationLanguage: turnResult.conversationLanguage,
      languageConfidence: turnResult.languageConfidence,
      searchReadiness: turnResult.searchReadiness,
      missingSlots: turnResult.missingSlots,
      totalMatches: turnResult.totalMatches,
      conversationState: turnResult.state,
      resolution: turnResult.resolution,
      responseType: turnResult.responseType,
      shouldRenderPropertyCards: turnResult.shouldRenderPropertyCards,
      activeSearchCriteria: turnResult.activeSearchCriteria,
      referencedPropertyIds: turnResult.referencedPropertyIds,
    });
  } catch (error: any) {
    console.error("AI chat error:", error?.message || String(error));
    return NextResponse.json(
      { error: "Internal server error", reply: "Sorry, something went wrong while processing your request. Please try again." },
      { status: 500 }
    );
  }
}
