import { randomUUID } from 'crypto';
import { AppError } from '../../middleware/errorHandler';
import { signJwt, type JwtRole } from '../../utils/jwt';
import { hashPassword, verifyPassword } from '../../utils/password';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: JwtRole;
  createdAt: Date;
}

export interface AuthUserDTO {
  id: string;
  name: string;
  email: string;
  role: JwtRole;
}

export interface AuthResultDTO {
  token: string;
  user: AuthUserDTO;
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
  create(input: Omit<UserRecord, 'id' | 'createdAt'>): Promise<UserRecord>;
}

/**
 * In-memory user store used in contract tests and when PostgreSQL is offline in dev.
 */
export class InMemoryUserRepository implements UserRepository {
  private readonly byEmail = new Map<string, UserRecord>();

  public async findByEmail(email: string): Promise<UserRecord | null> {
    return this.byEmail.get(email.toLowerCase()) ?? null;
  }

  public async create(input: Omit<UserRecord, 'id' | 'createdAt'>): Promise<UserRecord> {
    const normalized = input.email.toLowerCase();
    if (this.byEmail.has(normalized)) {
      throw new AppError('Email already registered', 409);
    }
    const record: UserRecord = {
      ...input,
      email: normalized,
      id: randomUUID(),
      createdAt: new Date(),
    };
    this.byEmail.set(normalized, record);
    return record;
  }
}

export class AuthService {
  private readonly users: UserRepository;
  private readonly jwtSecret: string;

  constructor(users: UserRepository, jwtSecret: string) {
    this.users = users;
    this.jwtSecret = jwtSecret;
  }

  public async signup(input: {
    name: string;
    email: string;
    password: string;
  }): Promise<AuthResultDTO> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.users.findByEmail(normalizedEmail);
    if (existing) {
      throw new AppError('An account with this email already exists', 409);
    }

    const passwordHash = await hashPassword(input.password);
    // Public signup always assigns the least-privilege USER (fan) role.
    const user = await this.users.create({
      name: input.name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: 'USER',
    });

    const token = signJwt(
      { sub: user.id, email: user.email, name: user.name, role: user.role },
      this.jwtSecret
    );

    return {
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    };
  }

  public async login(input: { email: string; password: string }): Promise<AuthResultDTO> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const user = await this.users.findByEmail(normalizedEmail);
    if (!user) {
      throw new AppError('Invalid email or password', 401);
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      throw new AppError('Invalid email or password', 401);
    }

    const token = signJwt(
      { sub: user.id, email: user.email, name: user.name, role: user.role },
      this.jwtSecret
    );

    return {
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    };
  }
}
