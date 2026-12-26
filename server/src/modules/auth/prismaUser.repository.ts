import type { PrismaClient, Role } from '@prisma/client';
import { mapPrismaError } from '../../utils/prismaErrors';
import type { UserRecord, UserRepository } from './auth.service';

/**
 * Production PostgreSQL-backed user repository using Prisma ORM.
 *
 * Security notes:
 * - Emails are normalized to lowercase before lookup and insertion.
 * - Password hashes are persisted verbatim (already scrypt-hashed by AuthService).
 * - Database errors are mapped to safe HTTP errors without leaking credentials.
 */
export class PrismaUserRepository implements UserRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public async findByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    try {
      const user = await this.prisma.user.findUnique({
        where: { email: normalized },
      });
      if (!user) return null;
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        passwordHash: user.passwordHash,
        role: user.role,
        createdAt: user.createdAt,
      };
    } catch (error) {
      throw mapPrismaError(error) ?? error;
    }
  }

  public async findById(id: string): Promise<UserRecord | null> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id },
      });
      if (!user) return null;
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        passwordHash: user.passwordHash,
        role: user.role,
        createdAt: user.createdAt,
      };
    } catch (error) {
      throw mapPrismaError(error) ?? error;
    }
  }

  public async create(input: Omit<UserRecord, 'id' | 'createdAt'>): Promise<UserRecord> {
    const normalized = input.email.trim().toLowerCase();
    try {
      const user = await this.prisma.user.create({
        data: {
          name: input.name.trim(),
          email: normalized,
          passwordHash: input.passwordHash,
          role: input.role as Role,
        },
      });
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        passwordHash: user.passwordHash,
        role: user.role,
        createdAt: user.createdAt,
      };
    } catch (error) {
      throw (
        mapPrismaError(error, {
          duplicateMessage: 'An account with this email already exists',
        }) ?? error
      );
    }
  }
}
