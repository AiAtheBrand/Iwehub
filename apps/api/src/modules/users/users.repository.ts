import { Injectable } from '@nestjs/common';
import { Prisma, User, UserRole } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  }

  async create(data: {
    email: string;
    passwordHash: string;
    displayName: string;
  }): Promise<User> {
    return this.prisma.user.create({
      data: {
        email: data.email.toLowerCase().trim(),
        passwordHash: data.passwordHash,
        displayName: data.displayName.trim(),
        role: UserRole.member,
        isActive: true,
      },
    });
  }

  async updateDisplayName(id: string, displayName: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { displayName: displayName.trim() },
    });
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { passwordHash },
    });
  }

  async markEmailVerified(id: string): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { emailVerifiedAt: new Date() },
    });
  }

  async updateStatus(id: string, isActive: boolean): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { isActive },
    });
  }

  async updateRole(id: string, role: UserRole): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { role },
    });
  }

  async countActiveAdmins(): Promise<number> {
    return this.prisma.user.count({
      where: { role: UserRole.admin, isActive: true },
    });
  }

  async countNewMembersSince(since: Date): Promise<number> {
    return this.prisma.user.count({
      where: { createdAt: { gte: since } },
    });
  }

  async listForAdmin(params: {
    q?: string;
    role?: UserRole;
    isActive?: boolean;
    limit: number;
    cursorCreatedAt?: Date;
    cursorId?: string;
  }): Promise<User[]> {
    const andConditions: Prisma.UserWhereInput[] = [];

    if (params.q) {
      andConditions.push({
        OR: [
          { email: { contains: params.q.toLowerCase(), mode: 'insensitive' } },
          { displayName: { contains: params.q, mode: 'insensitive' } },
        ],
      });
    }
    if (params.role) {
      andConditions.push({ role: params.role });
    }
    if (params.isActive !== undefined) {
      andConditions.push({ isActive: params.isActive });
    }
    if (params.cursorCreatedAt && params.cursorId) {
      andConditions.push({
        OR: [
          { createdAt: { lt: params.cursorCreatedAt } },
          { createdAt: params.cursorCreatedAt, id: { lt: params.cursorId } },
        ],
      });
    }

    return this.prisma.user.findMany({
      where: andConditions.length ? { AND: andConditions } : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: params.limit + 1,
    });
  }
}
