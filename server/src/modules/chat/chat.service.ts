import { randomUUID } from 'crypto';
import { AppError } from '../../middleware/errorHandler';
import type { GroqClient } from '../ai/groq.client';
import {
  InMemoryChatRateLimiter,
  type ChatRateLimiter,
} from './chatRateLimiter';

export interface ChatMessageDTO {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationStatus: 'APPROVED' | 'REJECTED';
  moderationSource: 'ai' | 'rule_fallback';
  createdAt: string;
}

export interface ModerationResult {
  allowed: boolean;
  reason: string | null;
  source: 'ai' | 'rule_fallback';
}

export interface ChatRepository {
  create(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    moderationSource: 'ai' | 'rule_fallback';
  }): Promise<ChatMessageDTO>;
  listByMatch(matchId: string, limit?: number): Promise<ChatMessageDTO[]>;
}

/**
 * In-memory chat repository for unit tests.
 * Production code uses PrismaChatRepository backed by PostgreSQL.
 */
export class InMemoryChatRepository implements ChatRepository {
  private readonly messages = new Map<string, ChatMessageDTO[]>();

  public async create(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    moderationSource: 'ai' | 'rule_fallback';
  }): Promise<ChatMessageDTO> {
    const msg: ChatMessageDTO = {
      id: randomUUID(),
      matchId: input.matchId,
      userId: input.userId,
      userName: input.userName,
      text: input.text,
      moderationStatus: 'APPROVED',
      moderationSource: input.moderationSource,
      createdAt: new Date().toISOString(),
    };

    const list = this.messages.get(input.matchId) ?? [];
    list.push(msg);
    if (list.length > 200) list.shift();
    this.messages.set(input.matchId, list);

    return msg;
  }

  public async listByMatch(matchId: string, limit = 200): Promise<ChatMessageDTO[]> {
    const list = this.messages.get(matchId) ?? [];
    return list.slice(-limit);
  }
}

const ABUSIVE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(kill yourself|kys|murder you|die bitch)\b/i,
  /\b(fuck you|motherfucker|bastard|asshole|bitch|slut|cunt)\b/i,
  /\b(madarchod|behenchod|chutiya|bhosdike|harami|gaandu)\b/i,
  /\b(retard|nigger|faggot)\b/i,
];

/**
 * Deterministic rule-based fallback moderation used when Groq is unconfigured,
 * rate-limited, or errors. Ensures abusive messages are blocked safely.
 */
export function runRuleModeration(text: string): ModerationResult {
  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        reason: 'Message blocked due to abusive or harmful language',
        source: 'rule_fallback',
      };
    }
  }
  return { allowed: true, reason: null, source: 'rule_fallback' };
}

export interface ChatServiceOptions {
  repository?: ChatRepository;
  rateLimiter?: ChatRateLimiter;
  /** Cheap distributed limiter checked BEFORE invoking Groq moderation to prevent cost amplification. */
  preModerationLimiter?: ChatRateLimiter;
  groq?: GroqClient;
}

export class ChatService {
  private readonly repository: ChatRepository;
  private readonly rateLimiter: ChatRateLimiter;
  private readonly preModerationLimiter: ChatRateLimiter | undefined;
  private readonly groq: GroqClient | undefined;

  constructor(optionsOrGroq?: ChatServiceOptions | GroqClient) {
    if (optionsOrGroq && 'createChatCompletion' in optionsOrGroq) {
      this.repository = new InMemoryChatRepository();
      this.rateLimiter = new InMemoryChatRateLimiter();
      this.preModerationLimiter = undefined;
      this.groq = optionsOrGroq;
    } else {
      this.repository = optionsOrGroq?.repository ?? new InMemoryChatRepository();
      this.rateLimiter = optionsOrGroq?.rateLimiter ?? new InMemoryChatRateLimiter();
      this.preModerationLimiter = optionsOrGroq?.preModerationLimiter;
      this.groq = optionsOrGroq?.groq;
    }
  }

  public async moderateMessage(text: string): Promise<ModerationResult> {
    // Always run fast deterministic filter first.
    const ruleCheck = runRuleModeration(text);
    if (!ruleCheck.allowed) {
      return ruleCheck;
    }

    if (!this.groq || !this.groq.isConfigured()) {
      return ruleCheck;
    }

    try {
      const reply = await this.groq.createChatCompletion({
        messages: [
          {
            role: 'system',
            content:
              'You are a strict cricket fan chat moderator. Reply ONLY "ALLOW" or "BLOCK". Block hate speech, slurs, harassment, threats, or explicit abuse. Allow normal cricket banter.',
          },
          { role: 'user', content: text },
        ],
        temperature: 0,
        maxTokens: 8,
      });

      if (reply.trim().toUpperCase().startsWith('BLOCK')) {
        return {
          allowed: false,
          reason: 'Message blocked by AI moderation',
          source: 'ai',
        };
      }
      return { allowed: true, reason: null, source: 'ai' };
    } catch {
      // Documented safe fallback: deterministic rule check already passed.
      return { allowed: true, reason: null, source: 'rule_fallback' };
    }
  }

  public async postMessage(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageDTO> {
    // Cheap pre-moderation cap checked BEFORE invoking Groq to block abuse/cost amplification.
    if (this.preModerationLimiter) {
      const preMod = await this.preModerationLimiter.consume(input.userId);
      if (!preMod.allowed) {
        throw new AppError(
          'Rate limit exceeded: too many chat attempts. Please slow down.',
          429
        );
      }
    }

    // Moderate BEFORE consuming the accepted-message quota so rejected messages do not count.
    const moderation = await this.moderateMessage(input.text);
    if (!moderation.allowed) {
      throw new AppError(moderation.reason ?? 'Message rejected by moderation', 422);
    }

    const rateResult = await this.rateLimiter.consume(input.userId);
    if (!rateResult.allowed) {
      throw new AppError(
        'Rate limit exceeded: maximum 5 chat messages per 10 seconds',
        429
      );
    }

    // Only approved messages are persisted.
    return this.repository.create({
      matchId: input.matchId,
      userId: input.userId,
      userName: input.userName,
      text: input.text,
      moderationSource: moderation.source,
    });
  }

  public async listMessages(matchId: string, limit = 200): Promise<ChatMessageDTO[]> {
    return this.repository.listByMatch(matchId, limit);
  }
}
