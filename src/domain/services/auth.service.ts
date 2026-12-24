import type { User } from "../entities/user";
import type { IUserRepository } from "../repositories/user.repository";

export interface IPasswordHasher {
  hash(password: string): Promise<string>;
  compare(password: string, hash: string): Promise<boolean>;
}

/** E-mails are stored lower-cased and trimmed, so "Jan@Example.com " and "jan@example.com" are one account. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class AuthService {
  /** Hash to compare against when the account does not exist, so the answer takes as long */
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly userRepo: IUserRepository,
    private readonly hasher: IPasswordHasher,
  ) {}

  async register(name: string, email: string, password: string): Promise<User> {
    // The lookup ignores case, so an older account stored as "Jan@Example.com" still counts
    const existing = await this.userRepo.findByEmail(email.trim());
    if (existing) {
      throw new Error("A user with this email already exists");
    }

    const hashedPassword = await this.hasher.hash(password);
    return this.userRepo.create({ name, email: normalizeEmail(email), hashedPassword });
  }

  async authenticate(email: string, password: string): Promise<User | null> {
    const user = await this.userRepo.findByEmail(email.trim());
    if (!user?.hashedPassword) {
      // Spend the same time as a real check — the response time must not reveal
      // whether the account exists
      await this.hasher.compare(password, await this.getDummyHash());
      return null;
    }

    const isValid = await this.hasher.compare(password, user.hashedPassword);
    if (!isValid) return null;

    return user;
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.hasher.hash("sweptmind-dummy-password");
    return this.dummyHash;
  }
}
